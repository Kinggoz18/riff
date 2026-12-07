import { createHmac, timingSafeEqual } from "node:crypto";
import { LOCAL, creditsToMicroUsd, microUsdToCredits, notFound, usdToMicros, type Deployment, type HashFactory, type JobQueue, type MicroUsd, type Repository, type Storage, type UsageMeter } from "@riff/core";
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

/** A daily cap of the caller's own (an API key's or a signed-in app's), claimed before a job is queued. */
export type McpCallerCap = {
  /** Room for one job under the cap, keyed by the job's idempotency key, so a replay is not counted twice. */
  claim(key: string, upToMicroUsd: MicroUsd): Promise<{ ok: true } | { ok: false; spentMicroUsd: MicroUsd }>;
  /** Gives the room back when the job did not start. */
  release(key: string): Promise<void>;
  dailyCapMicroUsd: MicroUsd | null;
};

export type McpDeps = {
  ownerId: string;
  dataDir: string;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  version?: string;
  /** Needed only by the tools that start work. */
  spend?: { secrets: SecretBox; gates: GateStore; ledger: Ledger; storage: Storage; log: AgentLog; hash: HashFactory };
  /** The build's record: whether prices are in credits, and whether answers may name a model or its provider. The free app when unset. */
  deployment?: Deployment;
  /** Whether the spending tools are offered and run. The free app: its Settings switch. The online service: the caller's grant. */
  canSpend?: () => boolean;
  /** What a job has cost so far, for `job_status`. */
  usage?: Pick<UsageMeter, "total">;
  cap?: McpCallerCap;
  /** Clips above `aboveMicroUsd` wait for a confirmation signed with `secret` that the app sends back after showing the price. */
  confirm?: { secret: Uint8Array; aboveMicroUsd: MicroUsd; now: () => number };
};

type Tool = { name: string; description: string; inputSchema: Json; run: (args: Record<string, unknown>, deps: McpDeps) => Promise<Json> };

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const bad = (message: string) => Object.assign(new Error(message), { rpcCode: -32602 });
const toolError = (message: string) => Object.assign(new Error(message), { tool: true });
const deploymentOf = (deps: McpDeps): Deployment => deps.deployment ?? LOCAL;
const prepaid = (deps: McpDeps) => deploymentOf(deps).credits === "prepaid";
/** How long a confirmation for a large clip stays good. */
export const CONFIRM_TTL_MS = 10 * 60 * 1000;

/** A price in the deployment's unit: credits where people pay from a balance, micro-dollars where they bring their own keys. */
function priceOut(deps: McpDeps, micro: MicroUsd | null): Json {
  if (micro === null) return null;
  return prepaid(deps) ? { credits: microUsdToCredits(micro) } : { microUsd: micro };
}

type Quote = Awaited<ReturnType<typeof estimateFromQuery>>;

/**
 * A quote as an answer. The free app keeps its shape, model ids included, since there people choose models by id. Where
 * prices are in credits, every amount is in credits; where providers are not named, no model is named either.
 */
function quoteOut(deps: McpDeps, quote: Quote): Json {
  const names = deploymentOf(deps).providerNames === "shown";
  if (!prepaid(deps)) return JSON.parse(JSON.stringify({ oneTake: quote.oneTake, upTo: quote.upTo, lines: names ? quote.lines : quote.lines.map(({ model: _model, ...line }) => line) })) as Json;
  return {
    oneTake: priceOut(deps, quote.oneTake),
    upTo: priceOut(deps, quote.upTo),
    lines: quote.lines.map((line) => ({ label: line.label, price: priceOut(deps, line.microUsd), ...(names ? { model: line.model } : {}), ...("later" in line && line.later ? { later: true } : {}) })),
  } as Json;
}

/** Read-only tools. No stage names appear in any output. */
function readTools(): Tool[] {
  return [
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
        return quoteOut(deps, quote);
      },
    },
    {
      name: "job_status",
      description: "Where a job stands: queued, running, succeeded, failed or cancelled, with its progress, the library items it made and what it has cost so far.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      async run(args, deps) {
        const id = str(args.id);
        if (!id) throw bad("id is required.");
        const job = await deps.queue.get(id);
        if (!job || job.ownerId !== deps.ownerId) throw notFound("The job");
        const result = (job.result ?? {}) as { assetId?: unknown; assetIds?: unknown };
        const assetIds = Array.isArray(result.assetIds) ? result.assetIds.filter((v): v is string => typeof v === "string") : typeof result.assetId === "string" ? [result.assetId] : [];
        const progress = job.progress as { label?: unknown; fraction?: unknown; etaSec?: unknown } | null;
        const spent = deps.usage ? await deps.usage.total(deps.ownerId, { jobId: job.id }) : null;
        return JSON.parse(JSON.stringify({
          id: job.id,
          kind: job.kind,
          status: job.status,
          progress: progress ? { label: typeof progress.label === "string" ? progress.label : null, fraction: typeof progress.fraction === "number" ? progress.fraction : null, etaSec: typeof progress.etaSec === "number" ? progress.etaSec : null } : null,
          assetIds,
          error: job.error ? { message: job.error.message, hint: job.error.hint } : null,
          ...(spent === null ? {} : { spent: priceOut(deps, spent) }),
        })) as Json;
      },
    },
  ];
}

function offMessage(deps: McpDeps): string {
  return deploymentOf(deps).mcpHttp === "on"
    ? "This key or app may only read. Allow it to start jobs in Settings, Connect apps."
    : "Paid tools are off. Turn on Let other apps start paid jobs in Settings, Advanced.";
}

/** Signs what a confirmation stands for: this person, this request and its price, until `expiresAt`. */
function confirmation(deps: McpDeps, fields: string[], expiresAt: number): string {
  const body = Buffer.from(String(expiresAt)).toString("base64url");
  const mac = createHmac("sha256", deps.confirm!.secret).update([deps.ownerId, ...fields, String(expiresAt)].join("\u0000")).digest("base64url");
  return `${body}.${mac}`;
}

function confirmationValid(deps: McpDeps, fields: string[], token: string): boolean {
  const [body, mac] = token.split(".");
  if (!body || !mac) return false;
  const expiresAt = Number(Buffer.from(body, "base64url").toString());
  if (!Number.isFinite(expiresAt) || expiresAt < deps.confirm!.now()) return false;
  const want = Buffer.from(confirmation(deps, fields, expiresAt).split(".")[1]!);
  const got = Buffer.from(mac);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** Tools that can spend. They exist only while the caller may spend, and each call must name the most it may cost. */
function spendingTools(deps: McpDeps): Tool[] {
  const credits = prepaid(deps);
  const limit = credits ? "maxCredits" : "maxUsd";
  const unit = credits ? "credits" : "US dollars";
  return [
    {
      name: "create_job",
      description: [
        `Start a video or image job. Give ${limit}, the most this one job may cost in ${unit} including its tagging and scoring calls (a later HD is its own job), and an idempotencyKey; a repeat with the same key returns the same job.`,
        `If the listed price is above ${limit}, or there is no listed price, nothing starts and the price is returned.`,
        deps.confirm ? "A clip above a set price returns needsConfirmation instead of starting: show the person the price, then call again with confirmToken." : "",
        (deps.cap?.dailyCapMicroUsd ?? null) !== null ? "Jobs started with this key or app count against its own daily limit." : "",
      ].filter(Boolean).join(" "),
      inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["video", "image"] }, prompt: { type: "string" }, durationSec: { type: "number" }, aspectRatio: { type: "string" }, [limit]: { type: "number" }, idempotencyKey: { type: "string" }, ...(deps.confirm ? { confirmToken: { type: "string" } } : {}) }, required: ["kind", "prompt", limit, "idempotencyKey"] },
      async run(args, deps) {
        if (!(deps.canSpend ?? (() => deps.settings.getMcpSpend()))() || !deps.spend) throw toolError(offMessage(deps));
        const kind = str(args.kind);
        if (kind !== "video" && kind !== "image") throw bad("kind must be video or image.");
        const prompt = str(args.prompt);
        const key = str(args.idempotencyKey);
        if (!prompt) throw bad("prompt is required.");
        if (!key || key.length > 80) throw bad("idempotencyKey is required (up to 80 characters).");
        const max = args[limit];
        if (typeof max !== "number" || !Number.isFinite(max) || max <= 0) throw bad(`${limit} must be a number above zero.`);
        const maxMicro = credits ? creditsToMicroUsd(max) : usdToMicros(max);
        const durationSec = typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 4;
        const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind, durationSec, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
        const estimate = quoteOut(deps, quote);
        // The job and the checks that run inside it (tags, scoring) count against the limit. A later HD is a separate job with its own price.
        const own = quote.lines.filter((line) => line.label !== "HD" && line.label !== "Upscale");
        // The main call must be priced; a check with no listed rate is left out of the sum and stays visible in the returned lines.
        const main = own.find((line) => line.label === (kind === "image" ? "Still" : "Draft"));
        const price = main && main.microUsd !== null ? own.reduce((sum, line) => sum + (line.microUsd ?? 0), 0) : null;
        if (price === null) return { refused: "No price listed for this job, so it was not started.", estimate } as Json;
        if (price > maxMicro) return { refused: `The listed price is above ${limit}, so it was not started.`, estimate } as Json;

        const aspectRatio = typeof args.aspectRatio === "string" ? args.aspectRatio : "";
        if (deps.confirm && kind === "video" && price > deps.confirm.aboveMicroUsd) {
          const fields = [key, kind, prompt, String(durationSec), aspectRatio, String(price)];
          const token = str(args.confirmToken);
          if (!token) {
            const expiresAt = deps.confirm.now() + CONFIRM_TTL_MS;
            return { needsConfirmation: { confirmToken: confirmation(deps, fields, expiresAt), price: priceOut(deps, price), expiresInSec: CONFIRM_TTL_MS / 1000, say: "Show the person this price. If they agree, call create_job again with the same arguments and this confirmToken." }, estimate } as Json;
          }
          if (!confirmationValid(deps, fields, token)) throw toolError("That confirmation is not for this request or has expired. Call create_job again without confirmToken to get a new one.");
        }

        if (deps.cap) {
          const room = await deps.cap.claim(key, price);
          if (!room.ok) return { refused: "This key or app has reached its daily limit, so the job was not started.", spentToday: priceOut(deps, room.spentMicroUsd), dailyLimit: priceOut(deps, deps.cap.dailyCapMicroUsd), estimate } as Json;
        }
        const common = { ownerId: deps.ownerId, queue: deps.queue, settings: deps.settings, secrets: deps.spend.secrets, repository: deps.repository, hash: deps.spend.hash };
        const body = { prompt, groupId: "mcp", idempotencyKey: `mcp:${key}`, chainKey: `mcp:${key}`, ...(aspectRatio ? { aspectRatio } : {}), ...(kind === "video" ? { durationSec } : {}) };
        try {
          const job = kind === "video"
            ? await enqueueVideoJob({ ...common, body, storage: deps.spend.storage, dataDir: deps.dataDir, gates: deps.spend.gates, ledger: deps.spend.ledger, log: deps.spend.log })
            : await enqueueImageJob({ ...common, body });
          return { job: { id: job.id, kind: job.kind, status: job.status }, estimate } as Json;
        } catch (e) {
          await deps.cap?.release(key);
          throw e;
        }
      },
    },
    {
      name: "cancel_job",
      description: "Cancel a queued job you started. A job already running is left to finish.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      async run(args, deps) {
        if (!(deps.canSpend ?? (() => deps.settings.getMcpSpend()))() || !deps.spend) throw toolError(offMessage(deps));
        const id = str(args.id);
        if (!id) throw bad("id is required.");
        const job = await deps.queue.get(id);
        if (!job || job.ownerId !== deps.ownerId) throw notFound("The job");
        const cancelled = await deps.queue.cancel(id);
        return { ok: Boolean(cancelled), status: (cancelled ?? job).status };
      },
    },
  ];
}

export function toolNames(): string[] {
  return readTools().map((t) => t.name);
}

/** The JSON-RPC side of an MCP server: one request in, one response out (null for a notification). */
export function createMcpHandler(deps: McpDeps, extraTools: Tool[] = []) {
  const spending = spendingTools(deps);
  const mayspend = deps.canSpend ?? (() => deps.settings.getMcpSpend());
  const all = (): Tool[] => [...readTools(), ...(mayspend() ? spending : []), ...extraTools];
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
        const tool = [...all(), ...spending].find((t) => t.name === name);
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
