import { describe, expect, it } from "vitest";
import { MCP_HTTP_MAX_BYTES, serveMcpHttp, type McpEra } from "./http.js";
import type { RpcRequest, RpcResponse } from "./server.js";

const URL_ = "https://mcp.example.test/mcp";
const seen: Array<{ method: string; era: McpEra }> = [];
const opts = {
  allowedOrigins: ["https://app.example.test"],
  serverInfo: { name: "riff", version: "1.0.0" },
  async handle(msg: RpcRequest, era: McpEra): Promise<RpcResponse | null> {
    seen.push({ method: msg.method, era });
    if (msg.id === undefined) return null;
    if (msg.method === "tools/list") return { jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "estimate" }] } };
    if (msg.method === "tools/call") return { jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "{}" }] } };
    return { jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: `Method not found: ${msg.method}` } };
  },
};
type Body = { result: Record<string, unknown>; error: { code: number; data?: Record<string, unknown> } };
const read = async (res: Response | Promise<Response>) => (await (await res).json()) as Body;
const post = (body: unknown, headers: Record<string, string> = {}) =>
  serveMcpHttp(new Request(URL_, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers }, body: typeof body === "string" ? body : JSON.stringify(body) }), opts);
const modern = (method: string, extra: Record<string, unknown> = {}) => ({
  jsonrpc: "2.0", id: 1, method,
  params: { ...extra, _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientCapabilities": {} } },
});
const modernHeaders = (method: string, name?: string) => ({ "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(name ? { "mcp-name": name } : {}) });

describe("MCP over streamable HTTP", () => {
  it("answers a legacy client's initialize without a session, then serves its later requests", async () => {
    const init = await post({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "c", version: "1" } } });
    expect(init.status).toBe(200);
    expect(init.headers.get("mcp-session-id")).toBeNull();
    expect(await read(init)).toMatchObject({ id: 1, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "riff" } } });
    const newer = await read(post({ jsonrpc: "2.0", id: 2, method: "initialize", params: { protocolVersion: "2099-01-01" } }));
    expect(newer.result.protocolVersion).toBe("2025-11-25");
    const note = await post({ jsonrpc: "2.0", method: "notifications/initialized" }, { "mcp-protocol-version": "2025-06-18" });
    expect(note.status).toBe(202);
    const list = await post({ jsonrpc: "2.0", id: 3, method: "tools/list" }, { "mcp-protocol-version": "2025-06-18" });
    expect(await read(list)).toMatchObject({ id: 3, result: { tools: [{ name: "estimate" }] } });
    expect(seen.at(-1)).toEqual({ method: "tools/list", era: { version: "2025-06-18", modern: false } });
  });

  it("serves a modern client statelessly: discover, results marked complete, headers checked against the body", async () => {
    const discover = await read(post(modern("server/discover"), modernHeaders("server/discover")));
    expect(discover.result).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining(["2026-07-28", "2025-11-25"]), capabilities: { tools: {} } });
    expect((discover.result._meta as Record<string, unknown>)["io.modelcontextprotocol/serverInfo"]).toEqual({ name: "riff", version: "1.0.0" });
    const call = await read(post(modern("tools/call", { name: "estimate", arguments: {} }), modernHeaders("tools/call", "estimate")));
    expect(call.result).toMatchObject({ resultType: "complete", content: [{ type: "text" }] });
    expect(seen.at(-1)).toEqual({ method: "tools/call", era: { version: "2026-07-28", modern: true } });

    const mismatched = await post(modern("tools/list"), { ...modernHeaders("tools/list"), "mcp-protocol-version": "2025-11-25" });
    expect(mismatched.status).toBe(400);
    expect((await read(mismatched)).error.code).toBe(-32020);
    expect((await post(modern("tools/list"), modernHeaders("tools/call"))).status).toBe(400);
    expect((await post(modern("tools/call", { name: "estimate" }), modernHeaders("tools/call", "other"))).status).toBe(400);
    const noCaps = { jsonrpc: "2.0", id: 9, method: "tools/list", params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2026-07-28" } } };
    expect((await read(post(noCaps, modernHeaders("tools/list")))).error.code).toBe(-32602);
    const unknown = await post(modern("nope/nope"), modernHeaders("nope/nope"));
    expect(unknown.status).toBe(404);
    const future = await post({ ...modern("tools/list"), params: { _meta: { "io.modelcontextprotocol/protocolVersion": "2099-01-01", "io.modelcontextprotocol/clientCapabilities": {} } } }, { ...modernHeaders("tools/list"), "mcp-protocol-version": "2099-01-01" });
    expect(future.status).toBe(400);
    expect((await read(future)).error).toMatchObject({ code: -32022, data: { requested: "2099-01-01" } });
    const { id: _id, ...notification } = modern("notifications/cancelled");
    expect((await post(notification, modernHeaders("notifications/cancelled"))).status).toBe(202);
  });

  it("refuses other methods, other origins, batches, bad JSON and bodies that are too large", async () => {
    for (const method of ["GET", "DELETE"]) {
      const res = await serveMcpHttp(new Request(URL_, { method }), opts);
      expect(res.status).toBe(405);
      expect(res.headers.get("allow")).toBe("POST");
    }
    expect((await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { origin: "https://evil.example" })).status).toBe(403);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { origin: "https://app.example.test" })).status).toBe(200);
    expect((await post([{ jsonrpc: "2.0", id: 1, method: "tools/list" }])).status).toBe(400);
    expect((await read(post("{not json"))).error.code).toBe(-32700);
    expect((await post({ jsonrpc: "2.0", id: 1, result: {} })).status).toBe(400);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "tools/list", pad: "x".repeat(MCP_HTTP_MAX_BYTES) })).status).toBe(413);
    expect((await post({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { "mcp-protocol-version": "1999-01-01" })).status).toBe(400);
  });
});
