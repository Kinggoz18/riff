import type { RpcRequest, RpcResponse } from "./server.js";

/**
 * MCP's streamable HTTP transport over one stateless endpoint, for both eras of the protocol:
 * - Modern clients (2026-07-28 and later) carry the version, their capabilities and the method on every request, in `_meta`
 *   and in the `MCP-Protocol-Version`, `Mcp-Method` and `Mcp-Name` headers, and open with `server/discover` if at all.
 * - Legacy clients (2025-11-25 and earlier) open with `initialize`. They are answered without a session id, which their
 *   revision allows, so any process can serve any request.
 * Every request is one JSON-RPC message in a POST; the answer is one JSON body. There is no GET stream, so GET and DELETE
 * answer 405. A browser page from another origin is refused, so a page cannot drive the endpoint with a visitor's token.
 */

export const MODERN_VERSIONS = ["2026-07-28"] as const;
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26"] as const;
export const MCP_HTTP_VERSIONS: readonly string[] = [...MODERN_VERSIONS, ...LEGACY_VERSIONS];

const META_VERSION = "io.modelcontextprotocol/protocolVersion";
const META_CAPABILITIES = "io.modelcontextprotocol/clientCapabilities";
const META_SERVER = "io.modelcontextprotocol/serverInfo";
/** The largest request body read, so one request cannot hold the web process's memory. */
export const MCP_HTTP_MAX_BYTES = 1_000_000;

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type McpEra = { version: string; modern: boolean };

export type McpHttpOptions = {
  /** Origins a browser page may call from. A request with any other Origin header is refused with 403. */
  allowedOrigins: readonly string[];
  serverInfo: { name: string; version: string };
  /** One JSON-RPC request in, one response out (null for a notification). It answers `initialize` for legacy clients. */
  handle: (msg: RpcRequest, era: McpEra) => Promise<RpcResponse | null>;
};

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...headers } });
const rpcError = (status: number, id: RpcRequest["id"] | null, code: number, message: string, data?: Json) =>
  json(status, { jsonrpc: "2.0", id: id ?? null, error: { code, message, ...(data === undefined ? {} : { data }) } });

/** Reads the body, refusing one that says or turns out to be larger than the limit. */
async function readBody(req: Request): Promise<string | null> {
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > MCP_HTTP_MAX_BYTES) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MCP_HTTP_MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

function metaOf(msg: RpcRequest): Record<string, unknown> {
  const meta = msg.params?._meta;
  return meta && typeof meta === "object" ? (meta as Record<string, unknown>) : {};
}

/** Serves one HTTP request on the MCP endpoint. Authentication happens before this, in the route that calls it. */
export async function serveMcpHttp(req: Request, opts: McpHttpOptions): Promise<Response> {
  if (req.method !== "POST") return new Response(null, { status: 405, headers: { allow: "POST" } });
  const origin = req.headers.get("origin");
  if (origin && !opts.allowedOrigins.includes(origin)) return rpcError(403, null, -32600, "This origin may not call the MCP endpoint.");

  const raw = await readBody(req);
  if (raw === null) return rpcError(413, null, -32600, "The request is too large.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return rpcError(400, null, -32700, "Parse error");
  }
  if (Array.isArray(parsed)) return rpcError(400, null, -32600, "Send one JSON-RPC message per request; batches are not supported.");
  if (!parsed || typeof parsed !== "object" || (parsed as RpcRequest).jsonrpc !== "2.0" || typeof (parsed as RpcRequest).method !== "string") {
    // A JSON-RPC response sent to the server (a client answering a request) is not part of this transport.
    return rpcError(400, null, -32600, "Invalid request.");
  }
  const msg = parsed as RpcRequest;
  const header = req.headers.get("mcp-protocol-version")?.trim() ?? "";
  const metaVersion = metaOf(msg)[META_VERSION];
  const modern = msg.method !== "initialize" && (typeof metaVersion === "string" || (MODERN_VERSIONS as readonly string[]).includes(header));

  if (!modern) return legacy(msg, header, opts);

  const version = typeof metaVersion === "string" ? metaVersion : header;
  if (!(MODERN_VERSIONS as readonly string[]).includes(version)) {
    return rpcError(400, msg.id, -32022, "Unsupported protocol version.", { supported: [...MCP_HTTP_VERSIONS], requested: version });
  }
  if (header !== version) return rpcError(400, msg.id, -32020, "The MCP-Protocol-Version header does not match the request's _meta.");
  if (req.headers.get("mcp-method") !== msg.method) return rpcError(400, msg.id, -32020, "The Mcp-Method header does not match the request's method.");
  if (msg.method === "tools/call" && req.headers.get("mcp-name") !== msg.params?.name) {
    return rpcError(400, msg.id, -32020, "The Mcp-Name header does not match the tool's name.");
  }
  if (msg.id !== undefined && !(META_CAPABILITIES in metaOf(msg))) return rpcError(400, msg.id, -32602, `The request's _meta needs ${META_CAPABILITIES}.`);
  if (msg.id === undefined) {
    await opts.handle(msg, { version, modern: true });
    return new Response(null, { status: 202 });
  }

  if (msg.method === "server/discover") {
    return json(200, {
      jsonrpc: "2.0",
      id: msg.id,
      result: { resultType: "complete", supportedVersions: [...MCP_HTTP_VERSIONS], capabilities: { tools: {} }, ttlMs: 3_600_000, cacheScope: "public", _meta: { [META_SERVER]: opts.serverInfo } },
    });
  }
  const res = await opts.handle(msg, { version, modern: true });
  if (!res) return new Response(null, { status: 202 });
  if (res.error) return json(res.error.code === -32601 ? 404 : 200, res);
  const result = res.result && typeof res.result === "object" && !Array.isArray(res.result) ? res.result : {};
  return json(200, { ...res, result: { resultType: "complete", ...result, _meta: { [META_SERVER]: opts.serverInfo } } });
}

/** A legacy client: `initialize` agrees a version; later requests may carry it in the header. No session is kept. */
async function legacy(msg: RpcRequest, header: string, opts: McpHttpOptions): Promise<Response> {
  if (header && !(LEGACY_VERSIONS as readonly string[]).includes(header)) {
    return rpcError(400, msg.id, -32600, `Unsupported protocol version ${header}.`, { supported: [...MCP_HTTP_VERSIONS], requested: header });
  }
  if (msg.method === "initialize") {
    const asked = typeof msg.params?.protocolVersion === "string" ? (msg.params.protocolVersion as string) : "";
    const version = (LEGACY_VERSIONS as readonly string[]).includes(asked) ? asked : LEGACY_VERSIONS[0];
    return json(200, { jsonrpc: "2.0", id: msg.id ?? null, result: { protocolVersion: version, capabilities: { tools: {} }, serverInfo: opts.serverInfo } });
  }
  const res = await opts.handle(msg, { version: header || "2025-03-26", modern: false });
  if (!res) return new Response(null, { status: 202 });
  return json(200, res);
}
