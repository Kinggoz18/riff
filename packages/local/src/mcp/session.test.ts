import { afterEach, describe, expect, it } from "vitest";
import { callMcpToolFull } from "./client.js";
import { closePooled, McpSession, pooledSession } from "./session.js";

/** A server that reports progress, asks one question, counts its calls and returns a page and a clip as resources. */
const FAKE = `
let buf = ""; let calls = 0;
const out = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
process.stdin.on("data", (c) => { buf += c; let at; while ((at = buf.indexOf("\\n")) >= 0) { const line = buf.slice(0, at); buf = buf.slice(at + 1); if (!line.trim()) continue; const m = JSON.parse(line);
  if (m.method === "initialize") out({ jsonrpc: "2.0", id: m.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "fake" } } });
  else if (m.method === "tools/call") { calls++; const token = m.params._meta.progressToken;
    if (m.params.name === "ask") { out({ jsonrpc: "2.0", method: "notifications/progress", params: { progressToken: token, progress: 1, total: 2, message: "Thinking" } }); out({ jsonrpc: "2.0", id: 900, method: "elicitation/create", params: { message: "Which one?", requestedSchema: { type: "object", properties: { pick: { type: "string" } } } } }); pendingAsk = { id: m.id }; }
    else out({ jsonrpc: "2.0", id: m.id, result: { content: [{ type: "text", text: "call " + calls }, { type: "resource", resource: { uri: "u", mimeType: "text/html", text: "<p>hi</p>" } }] } }); }
  else if (m.id === 900) { out({ jsonrpc: "2.0", id: pendingAsk.id, result: { content: [{ type: "text", text: "answer:" + m.result.action + ":" + (m.result.content ? m.result.content.pick : "") }] } }); } } });
let pendingAsk = null;
`;
const server = { command: process.execPath, args: ["-e", FAKE] };

afterEach(() => closePooled("t"));

describe("MCP session", () => {
  it("reports progress and carries a question to the caller and the answer back", async () => {
    const seen: string[] = [];
    const out = await callMcpToolFull(server, "ask", {}, {
      onProgress: (p) => seen.push(`${p.progress}/${p.total}:${p.message}`),
      onQuestion: async (q) => { seen.push(`Q:${q.message}`); return { action: "accept", content: { pick: "b" } }; },
    });
    expect(out.text).toBe("answer:accept:b");
    expect(seen).toEqual(["1/2:Thinking", "Q:Which one?"]);
  }, 20_000);

  it("declines a question nobody can answer", async () => {
    expect((await callMcpToolFull(server, "ask", {})).text).toBe("answer:decline:");
  }, 20_000);

  it("reads a page returned as an embedded resource", async () => {
    const out = await callMcpToolFull(server, "plain", {});
    expect(out.blocks).toEqual([{ type: "html", mimeType: "text/html", data: "<p>hi</p>" }]);
  }, 20_000);

  it("keeps one server running across calls and starts another when it dies", async () => {
    const a = await pooledSession("t", server);
    expect((await a.call("plain", {})).text).toBe("call 1");
    const b = await pooledSession("t", server);
    expect(b).toBe(a);
    expect((await b.call("plain", {})).text).toBe("call 2");
    a.close();
    const c = await pooledSession("t", server);
    expect(c).not.toBe(a);
    expect((await c.call("plain", {})).text).toBe("call 1");
    expect(c instanceof McpSession).toBe(true);
  }, 30_000);
});
