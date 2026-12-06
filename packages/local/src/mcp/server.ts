import { notFound, usdToMicros, type HashFactory, type JobQueue, type Repository, type Storage } from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { GateStore } from "../ledger/gates.js";
import type { Ledger } from "../ledger/reservations.js";
import type { AgentLog } from "../ledger/agent-log.js";
import { enqueueImageJob } from "../jobs/image-api.js";
import { enqueueVideoJob } from "../jobs/video-api.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { estimateFromQuery } from "../usage/estimate-job.js";

export const MCP_PROTOCOL = "2025-06-18";

type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type RpcRequest = { jsonrpc: "2.0"; id?: number | string; method: string; params?: Record<string, unknown> };
export type RpcResponse = { jsonrpc: "2.0"; id: number | string | null; result?: Json; error?: { code: number; message: string } };

export type McpDeps = {
  ownerId: string;
  dataDir: string;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  version?: string;
  /** Needed only by the tools that start work. */
  spend?: { secrets: SecretBox; gates: GateStore; ledger: Ledger; storage: Storage; log: AgentLog; hash: HashFactory };
};

type Tool = { name: string; description: string; inputSchema: Json; run: (args: Record<string, unknown>, deps: McpDeps) => Promise<Json> };

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const bad = (message: string) => Object.assign(new Error(message), { rpcCode: -32602 });

/** Read-only tools. No stage names appear in any output. */
const TOOLS: Tool[] = [
  {
    name: "list_assets",
    description: "List pictures, clips and sounds in the library, newest first.",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["image", "video", "audio"] }, cursor: { type: "string" }, limit: { type: "number" } } },
    async run(args, deps) {
      const kind = str(args.kind);
      if (kind && kind !== "image" && kind !== "video" && kind !== "audio") throw bad("kind must be image, video or audio.");
      const limit = typeof args.limit === "number" && args.limit >= 1 ? Math.min(100, Math.floor(args.limit)) : 25;
      const page = await deps.repository.listAssets(deps.ownerId, kind ? { kind: kind as "image" | "video" | "audio" } : {}, { limit, ...(str(args.cursor) ? { cursor: str(args.cursor)! } : {}) });
      return { items: page.items.map((row) => ({ id: row.id, kind: row.kind, name: row.name ?? null, durationSec: row.durationSec, width: row.width, height: row.height, createdAt: row.createdAt })), nextCursor: page.nextCursor };
    },
  },
  {
    name: "get_asset",
    description: "One library item by id.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    async run(args, deps) {
      const id = str(args.id);
      if (!id) throw bad("id is required.");
      const row = await deps.repository.getAsset(id);
      if (!row || row.ownerId !== deps.ownerId) throw notFound("The asset");
      return { id: row.id, kind: row.kind, name: row.name ?? null, contentType: row.contentType, bytes: row.bytes, durationSec: row.durationSec, width: row.width, height: row.height, createdAt: row.createdAt };
    },
  },
  {
    name: "estimate",
    description: "The listed price of a job before it runs: one take, and the most it can cost.",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["video", "image", "hd", "reshoot"] }, durationSec: { type: "number" }, count: { type: "number" } }, required: ["kind"] },
    async run(args, deps) {
      const kind = str(args.kind);
      if (kind !== "video" && kind !== "image" && kind !== "hd" && kind !== "reshoot") throw bad("kind must be video, image, hd or reshoot.");
      const durationSec = typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 4;
      const count = typeof args.count === "number" && args.count >= 1 ? Math.min(8, Math.floor(args.count)) : 1;
      const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind, durationSec, shots: 1, count, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
      return JSON.parse(JSON.stringify({ oneTake: quote.oneTake, upTo: quote.upTo, lines: quote.lines })) as Json;
    },
  },
  {
    name: "job_status",
    description: "Where a job stands: queued, running, succeeded, failed or cancelled, with a progress line and its result.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    async run(args, deps) {
      const id = str(args.id);
      if (!id) throw bad("id is required.");
      const job = await deps.queue.get(id);
      if (!job || job.ownerId !== deps.ownerId) throw notFound("The job");
      return JSON.parse(JSON.stringify({ id: job.id, kind: job.kind, status: job.status, progress: job.progress, result: job.result, error: job.error })) as Json;
    },
  },
];

const OFF = "Paid tools are off. Turn on Let other apps start paid jobs in Settings, Advanced.";

/** Tools that can spend. They exist only while the Settings switch is on, and each call must name the most it may cost. */
const SPENDING_TOOLS: Tool[] = [
  {
    name: "create_job",
    description: "Start a video or image job. Give maxUsd, the most this one job may cost including its tagging and scoring calls (a later HD is its own job), and an idempotencyKey; a repeat with the same key returns the same job. If the listed price is above maxUsd, or there is no listed price, nothing starts and the price is returned.",
    inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["video", "image"] }, prompt: { type: "string" }, durationSec: { type: "number" }, aspectRatio: { type: "string" }, maxUsd: { type: "number" }, idempotencyKey: { type: "string" } }, required: ["kind", "prompt", "maxUsd", "idempotencyKey"] },
    async run(args, deps) {
      if (!deps.settings.getMcpSpend() || !deps.spend) throw Object.assign(new Error(OFF), { tool: true });
      const kind = str(args.kind);
      if (kind !== "video" && kind !== "image") throw bad("kind must be video or image.");
      const prompt = str(args.prompt);
      const key = str(args.idempotencyKey);
      if (!prompt) throw bad("prompt is required.");
      if (!key || key.length > 80) throw bad("idempotencyKey is required (up to 80 characters).");
      if (typeof args.maxUsd !== "number" || !Number.isFinite(args.maxUsd) || args.maxUsd <= 0) throw bad("maxUsd must be a number above zero.");
      const durationSec = typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 4;
      const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind, durationSec, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
      const estimate = JSON.parse(JSON.stringify({ oneTake: quote.oneTake, upTo: quote.upTo, lines: quote.lines })) as Json;
      // The job and the checks that run inside it (tags, scoring) count against maxUsd. A later HD is a separate job with its own price.
      const own = quote.lines.filter((line) => line.label !== "HD" && line.label !== "Upscale");
      // The main call must be priced; a check with no listed rate is left out of the sum and stays visible in the returned lines.
      const main = own.find((line) => line.label === (kind === "image" ? "Still" : "Draft"));
      const price = main && main.microUsd !== null ? own.reduce((sum, line) => sum + (line.microUsd ?? 0), 0) : null;
      if (price === null) return { refused: "No price listed for this job, so it was not started.", estimate } as Json;
      if (price > usdToMicros(args.maxUsd)) return { refused: "The listed price is above maxUsd, so it was not started.", estimate } as Json;
      const common = { ownerId: deps.ownerId, queue: deps.queue, settings: deps.settings, secrets: deps.spend.secrets, repository: deps.repository, hash: deps.spend.hash };
      const body = { prompt, groupId: "mcp", idempotencyKey: `mcp:${key}`, chainKey: `mcp:${key}`, ...(typeof args.aspectRatio === "string" ? { aspectRatio: args.aspectRatio } : {}), ...(kind === "video" ? { durationSec } : {}) };
      const job = kind === "video"
        ? await enqueueVideoJob({ ...common, body, storage: deps.spend.storage, dataDir: deps.dataDir, gates: deps.spend.gates, ledger: deps.spend.ledger, log: deps.spend.log })
        : await enqueueImageJob({ ...common, body });
      return { job: { id: job.id, kind: job.kind, status: job.status }, estimate } as Json;
    },
  },
  {
    name: "cancel_job",
    description: "Cancel a queued job you started. A job already running is left to finish.",
    inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    async run(args, deps) {
      if (!deps.settings.getMcpSpend() || !deps.spend) throw Object.assign(new Error(OFF), { tool: true });
      const id = str(args.id);
      if (!id) throw bad("id is required.");
      const job = await deps.queue.get(id);
      if (!job || job.ownerId !== deps.ownerId) throw notFound("The job");
      const cancelled = await deps.queue.cancel(id);
      return { ok: Boolean(cancelled), status: (cancelled ?? job).status };
    },
  },
];

export function toolNames(): string[] {
  return TOOLS.map((t) => t.name);
}

/** The JSON-RPC side of an MCP server: one request in, one response out (null for a notification). */
export function createMcpHandler(deps: McpDeps, extraTools: Tool[] = []) {
  const all = (): Tool[] => [...TOOLS, ...(deps.settings.getMcpSpend() ? SPENDING_TOOLS : []), ...extraTools];
  return async function handle(msg: RpcRequest): Promise<RpcResponse | null> {
    const id = msg.id ?? null;
    const ok = (result: Json): RpcResponse => ({ jsonrpc: "2.0", id, result });
    const fail = (code: number, message: string): RpcResponse => ({ jsonrpc: "2.0", id, error: { code, message } });
    if (msg.id === undefined) return null;
    switch (msg.method) {
      case "initialize":
        return ok({ protocolVersion: MCP_PROTOCOL, capabilities: { tools: {} }, serverInfo: { name: "riff", version: deps.version ?? "0.0.0" } });
      case "ping":
        return ok({});
      case "tools/list":
        return ok({ tools: all().map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) });
      case "tools/call": {
        const name = str(msg.params?.name);
        const tool = [...all(), ...SPENDING_TOOLS].find((t) => t.name === name);
        if (!tool) return fail(-32602, `Unknown tool ${name ?? ""}.`);
        const args = msg.params?.arguments && typeof msg.params.arguments === "object" ? (msg.params.arguments as Record<string, unknown>) : {};
        try {
          return ok({ content: [{ type: "text", text: JSON.stringify(await tool.run(args, deps)) }] });
        } catch (e) {
          if ((e as { rpcCode?: number }).rpcCode) return fail((e as { rpcCode: number }).rpcCode, (e as Error).message);
          const message = e instanceof Error && e.message ? e.message : "The tool could not run.";
          return ok({ content: [{ type: "text", text: message }], isError: true });
        }
      }
      default:
        return fail(-32601, `Method not found: ${msg.method}`);
    }
  };
}

/** Newline-delimited JSON-RPC over a pair of streams, as MCP's stdio transport defines it. */
export function serveStdio(handle: ReturnType<typeof createMcpHandler>, input: AsyncIterable<string | Buffer>, write: (line: string) => void): Promise<void> {
  return (async () => {
    let buffer = "";
    const pending: Promise<void>[] = [];
    const dispatch = (line: string) => {
      let msg: RpcRequest;
      try {
        msg = JSON.parse(line) as RpcRequest;
      } catch {
        write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }));
        return;
      }
      pending.push(handle(msg).then((res) => { if (res) write(JSON.stringify(res)); }));
    };
    for await (const chunk of input) {
      buffer += chunk.toString();
      let at = buffer.indexOf("\n");
      while (at >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        if (line) dispatch(line);
        at = buffer.indexOf("\n");
      }
    }
    if (buffer.trim()) dispatch(buffer.trim());
    await Promise.all(pending);
  })();
}
