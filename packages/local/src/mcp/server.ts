import { createHmac, timingSafeEqual } from "node:crypto";
import { EDIT_RESULT, PART_MIN_SEC, PART_OPS, editPartSec, LOCAL, RECAST_MODELS, RECAST_TRIM_IN_EDITOR_HINT, recastLengthIssue, assertEditPayload, creditsToMicroUsd, microUsdToCredits, notFound, usdToMicros, type Deployment, type EditOp, type HashFactory, type JobQueue, type MicroUsd, type ReferenceUse, type Repository, type Storage, type UsageMeter } from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { GateStore } from "../ledger/gates.js";
import type { Ledger } from "../ledger/reservations.js";
import type { AgentLog } from "../ledger/agent-log.js";
import { enqueueEditJob, readEditChoices } from "../jobs/edit-api.js";
import { stampStart } from "../jobs/start-scope.js";
import { enqueueImageJob } from "../jobs/image-api.js";
import { recastSourceLimits } from "../jobs/recast-length.js";
import { enqueueCutoutJob } from "../jobs/cutout-api.js";
import { enqueueImproveTake } from "../jobs/improve-api.js";
import { enqueueRecastJob, type EnqueueRecastBody } from "../jobs/recast-api.js";
import { withToolWork } from "../jobs/tool-work.js";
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
      description: `The listed price of a job before it runs: one take, and the most it can cost. For an edit, give op (${MCP_EDIT_OPS.join(", ")}) and the clip's length; for a recast, the source clip's length.`,
      inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["video", "image", "hd", "reshoot", "edit", "recast"] }, op: { type: "string", enum: [...MCP_EDIT_OPS] }, durationSec: { type: "number" }, count: { type: "number" } }, required: ["kind"] },
      async run(args, deps) {
        const kind = str(args.kind);
        if (kind !== "video" && kind !== "image" && kind !== "hd" && kind !== "reshoot" && kind !== "edit" && kind !== "recast") throw bad("kind must be video, image, hd, reshoot, edit or recast.");
        const op = str(args.op);
        if (kind === "edit" && !MCP_EDIT_OPS.some((o) => o === op)) throw bad(`op must be one of ${MCP_EDIT_OPS.join(", ")}.`);
        const durationSec = typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 4;
        const count = typeof args.count === "number" && args.count >= 1 ? Math.min(8, Math.floor(args.count)) : 1;
        const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind, durationSec, shots: 1, count: kind === "edit" || kind === "recast" ? 1 : count, packs: 1, motionGuide: "fast", upscale: false, missing: false, ...(kind === "edit" ? { op } : {}), ...(kind === "recast" ? { hasReferences: true, hasGuide: true } : {}) } });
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

/**
 * The generative edits an AI app may start: the Editor's own, less a voiceover and a lip sync, which need the person's own
 * word that the voice or face is theirs or used with permission. An app cannot give that word for them.
 */
export const MCP_EDIT_OPS = ["fix", "extend", "bridge", "reframe", "upscale", "sfx", "music"] as const satisfies readonly EditOp[];
type McpEditOp = (typeof MCP_EDIT_OPS)[number];
/** The edits that may work on a part of a clip (`PART_OPS`): only that part is sent to the model and priced. */
export const MCP_PART_OPS: readonly McpEditOp[] = MCP_EDIT_OPS.filter((op) => PART_OPS.includes(op));

/** The longest part each edit's model takes now, read as the Editor's sheet reads it; null where it states none. */
async function partLimits(deps: McpDeps): Promise<Partial<Record<McpEditOp, { minSec: number | null; maxSec: number | null }>>> {
  if (!deps.spend) return {};
  try {
    const read = readEditChoices({ settings: deps.settings, secrets: deps.spend.secrets });
    const choices = await Promise.race([read, new Promise<null>((done) => setTimeout(() => done(null), 3000))]);
    const out: Partial<Record<McpEditOp, { minSec: number | null; maxSec: number | null }>> = {};
    for (const op of MCP_PART_OPS) { const clip = choices?.clips[op]; if (clip) out[op] = { minSec: clip.minSec, maxSec: clip.maxSec }; }
    return out;
  } catch { return {}; }
}

/** One line for edit_clip's description: the longest part each edit takes now, so an app chooses a part before it asks. */
async function partLimitsLine(deps: McpDeps): Promise<string> {
  const limits = await partLimits(deps);
  const said = MCP_PART_OPS.flatMap((op) => (limits[op]?.maxSec ? [`${op} up to ${limits[op]!.maxSec} s`] : []));
  return said.length ? `The longest part each takes at a time: ${said.join(", ")}.` : "";
}

/** What one spending call would start: its quote, the line that must be priced, whether it makes video, and how to start it. */
type SpendPlan = {
  quote: Quote;
  /** The quote's own line for the main call. Without a listed price there, nothing starts. */
  main: string;
  /** Video results above a set price wait for the person's confirmation; sounds and pictures do not. */
  video: boolean;
  /** The request a confirmation stands for. The price is added to it. */
  binds: string[];
  start: () => Promise<{ id: string; kind: string; status: string }>;
};

function maySpend(deps: McpDeps): boolean {
  return (deps.canSpend ?? (() => deps.settings.getMcpSpend()))();
}

/**
 * Every spending tool runs through here, in the same order: may this caller spend, the most it may cost, the listed price
 * (the call and the checks inside it; a later HD is its own job), the person's confirmation for a large video, the
 * caller's own daily limit, and only then the job. Room claimed under the limit is given back when the job does not start.
 */
async function startGuarded(tool: string, args: Record<string, unknown>, deps: McpDeps, prepare: () => Promise<SpendPlan>): Promise<Json> {
  if (!maySpend(deps) || !deps.spend) throw toolError(offMessage(deps));
  const credits = prepaid(deps);
  const limit = credits ? "maxCredits" : "maxUsd";
  const key = str(args.idempotencyKey);
  if (!key || key.length > 80) throw bad("idempotencyKey is required (up to 80 characters).");
  const max = args[limit];
  if (typeof max !== "number" || !Number.isFinite(max) || max <= 0) throw bad(`${limit} must be a number above zero.`);
  const maxMicro = credits ? creditsToMicroUsd(max) : usdToMicros(max);
  const plan = await prepare();
  const estimate = quoteOut(deps, plan.quote);
  const own = plan.quote.lines.filter((line) => line.label !== "HD" && line.label !== "Upscale");
  // The main call must be priced; a check with no listed rate is left out of the sum and stays visible in the returned lines.
  const main = own.find((line) => line.label === plan.main);
  const price = main && main.microUsd !== null ? own.reduce((sum, line) => sum + (line.microUsd ?? 0), 0) : null;
  if (price === null) return { refused: "No price listed for this job, so it was not started.", estimate } as Json;
  if (price > maxMicro) return { refused: `The listed price is above ${limit}, so it was not started.`, estimate } as Json;

  if (deps.confirm && plan.video && price > deps.confirm.aboveMicroUsd) {
    const fields = [...plan.binds, String(price)];
    const token = str(args.confirmToken);
    if (!token) {
      const expiresAt = deps.confirm.now() + CONFIRM_TTL_MS;
      return { needsConfirmation: { confirmToken: confirmation(deps, fields, expiresAt), price: priceOut(deps, price), expiresInSec: CONFIRM_TTL_MS / 1000, say: `Show the person this price. If they agree, call ${tool} again with the same arguments and this confirmToken.` }, estimate } as Json;
    }
    if (!confirmationValid(deps, fields, token)) throw toolError(`That confirmation is not for this request or has expired. Call ${tool} again without confirmToken to get a new one.`);
  }

  if (deps.cap) {
    const room = await deps.cap.claim(key, price);
    if (!room.ok) return { refused: "This key or app has reached its daily limit, so the job was not started.", spentToday: priceOut(deps, room.spentMicroUsd), dailyLimit: priceOut(deps, deps.cap.dailyCapMicroUsd), estimate } as Json;
  }
  try {
    const job = await plan.start();
    return { job: { id: job.id, kind: job.kind, status: job.status }, estimate } as Json;
  } catch (e) {
    await deps.cap?.release(key);
    throw e;
  }
}

/** A library item of this person's, of the kind a tool needs, or the error that says which argument is wrong. */
async function ownAsset(deps: McpDeps, id: unknown, kind: "image" | "video" | "audio", arg: string) {
  const assetId = str(id);
  if (!assetId) throw bad(`${arg} is required.`);
  const row = await deps.repository.getAsset(assetId);
  if (!row || row.ownerId !== deps.ownerId) throw notFound(`The ${kind === "image" ? "picture" : kind === "video" ? "clip" : "sound"} in ${arg}`);
  if (row.kind !== kind) throw bad(`${arg} must be ${kind === "image" ? "a picture" : kind === "video" ? "a clip" : "a sound"} from the library.`);
  return row;
}

const limitProps = (deps: McpDeps): Record<string, Json> => ({
  [prepaid(deps) ? "maxCredits" : "maxUsd"]: { type: "number" },
  idempotencyKey: { type: "string" },
  ...(deps.confirm ? { confirmToken: { type: "string" } } : {}),
});

/** The lines every spending tool's description shares: the limit, the replay key, the confirmation and the daily limit. */
function guardWords(deps: McpDeps, tool: string): string[] {
  const credits = prepaid(deps);
  const limit = credits ? "maxCredits" : "maxUsd";
  const unit = credits ? "credits" : "US dollars";
  return [
    `Give ${limit}, the most this one job may cost in ${unit} including the checks that run inside it (a later HD is its own job), and an idempotencyKey; a repeat with the same key returns the same job.`,
    `If the listed price is above ${limit}, or there is no listed price, nothing starts and the price is returned.`,
    deps.confirm ? `A clip above a set price returns needsConfirmation instead of starting: show the person the price, then call ${tool} again with confirmToken.` : "",
    (deps.cap?.dailyCapMicroUsd ?? null) !== null ? "Jobs started with this key or app count against its own daily limit." : "",
  ].filter(Boolean);
}

/** Tools that can spend. They exist only while the caller may spend, and each call must name the most it may cost. */
function spendingTools(deps: McpDeps): Tool[] {
  const limit = prepaid(deps) ? "maxCredits" : "maxUsd";
  return [
    {
      name: "create_job",
      description: ["Start a video or image job.", ...guardWords(deps, "create_job")].join(" "),
      inputSchema: { type: "object", properties: { kind: { type: "string", enum: ["video", "image"] }, prompt: { type: "string" }, durationSec: { type: "number" }, aspectRatio: { type: "string" }, ...limitProps(deps) }, required: ["kind", "prompt", limit, "idempotencyKey"] },
      async run(args, deps) {
        return startGuarded("create_job", args, deps, async () => {
          const kind = str(args.kind);
          if (kind !== "video" && kind !== "image") throw bad("kind must be video or image.");
          const prompt = str(args.prompt);
          if (!prompt) throw bad("prompt is required.");
          const key = str(args.idempotencyKey)!;
          const durationSec = typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 4;
          const aspectRatio = typeof args.aspectRatio === "string" ? args.aspectRatio : "";
          const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind, durationSec, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
          const spend = deps.spend!;
          const common = { ownerId: deps.ownerId, queue: deps.queue, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, hash: spend.hash };
          const body = { prompt, groupId: "mcp", idempotencyKey: `mcp:${key}`, chainKey: `mcp:${key}`, ...(aspectRatio ? { aspectRatio } : {}), ...(kind === "video" ? { durationSec } : {}) };
          return {
            quote, main: kind === "image" ? "Still" : "Draft", video: kind === "video",
            binds: [key, kind, prompt, String(durationSec), aspectRatio],
            start: () => kind === "video"
              ? enqueueVideoJob({ ...common, body, storage: spend.storage, dataDir: deps.dataDir, gates: spend.gates, ledger: spend.ledger, log: spend.log })
              : enqueueImageJob({ ...common, body }),
          };
        });
      },
    },
    {
      name: "edit_clip",
      description: [
        "Change a clip in the library with one of the Editor's edits; the result is a new library item and the clip stays as it was.",
        "op: fix changes how a marked area looks (prompt, region as fractions of the frame); extend adds seconds (1 or more) to the end; bridge makes a clip from assetId to secondAssetId; reframe changes the shape (aspectRatio); upscale makes it sharper; sfx makes sound effects for it (prompt); music makes an instrumental bed from prompt and durationSec, with no clip.",
        `startMs and endMs, in the clip's own time, choose the part to edit for ${MCP_PART_OPS.join(", ")}: only that part is sent and priced (at least ${PART_MIN_SEC} s). Fix puts the change back into the whole clip, and a sound lands under its part; reframe and upscale make the part a new clip.`,
        ...guardWords(deps, "edit_clip"),
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          op: { type: "string", enum: [...MCP_EDIT_OPS] }, assetId: { type: "string" }, secondAssetId: { type: "string" }, prompt: { type: "string" },
          seconds: { type: "number" }, aspectRatio: { type: "string" },
          region: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } } },
          startMs: { type: "number" }, endMs: { type: "number" }, durationSec: { type: "number" },
          ...limitProps(deps),
        },
        required: ["op", limit, "idempotencyKey"],
      },
      async run(args, deps) {
        return startGuarded("edit_clip", args, deps, async () => {
          const op = MCP_EDIT_OPS.find((o) => o === str(args.op)) as McpEditOp | undefined;
          if (!op) throw bad(`op must be one of ${MCP_EDIT_OPS.join(", ")}.`);
          const source = op === "music" ? null : await ownAsset(deps, args.assetId, "video", "assetId");
          if (op === "bridge") await ownAsset(deps, args.secondAssetId, "video", "secondAssetId");
          const clipSec = source ? source.durationSec ?? 4 : typeof args.durationSec === "number" && args.durationSec > 0 ? args.durationSec : 30;
          const part = { op, startMs: typeof args.startMs === "number" ? args.startMs : null, endMs: typeof args.endMs === "number" ? args.endMs : null };
          // A part goes in place of the whole: it is what is priced, and what must fit the model.
          const durationSec = source ? editPartSec(part, clipSec) : clipSec;
          const limit = source && MCP_PART_OPS.includes(op) ? (await partLimits(deps))[op] : undefined;
          if (limit?.maxSec && durationSec > limit.maxSec + 0.05) throw toolError(`This edit takes up to ${limit.maxSec} s at a time, and ${part.startMs === null ? "the clip" : "this part"} is ${Math.round(durationSec * 10) / 10} s. Give startMs and endMs for a part of at most ${limit.maxSec} s.`);
          if (limit?.minSec && durationSec < limit.minSec) throw toolError(`This edit needs at least ${limit.minSec} s. Give startMs and endMs for a longer part.`);
          const body: Record<string, unknown> = {
            op, assetId: source?.id ?? null, secondAssetId: op === "bridge" ? str(args.secondAssetId) : null, prompt: str(args.prompt) ?? "",
            seconds: args.seconds, aspectRatio: args.aspectRatio, region: args.region, startMs: args.startMs, endMs: args.endMs, durationSec: clipSec,
          };
          // The edit's own rules (a prompt for a fix, a shape for reframe, and so on) are checked before it is priced.
          assertEditPayload({ ...body, provider: "check", modelId: "check" });
          const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind: "edit", op, durationSec, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
          const spend = deps.spend!;
          return {
            quote, main: "Edit", video: EDIT_RESULT[op] === "video",
            binds: ["edit_clip", str(args.idempotencyKey)!, JSON.stringify(body)],
            start: () => enqueueEditJob({ ownerId: deps.ownerId, body, groupId: "mcp", queue: deps.queue, repository: deps.repository, settings: deps.settings, secrets: spend.secrets, hash: spend.hash }),
          };
        });
      },
    },
    {
      name: "recast_video",
      description: [
        "Recast a clip from the library: the people in it become the people in the pictures, one picture each, and the motion, camera and sound stay.",
        "Say who becomes whom in prompt; people are also matched by where they stand, left to right. The source clip must be as long as the one-step model takes (its own shortest and longest clip); a clip it does not take is refused before anything is spent, and can be trimmed in the Editor. The draft it makes is a new library item.",
        ...guardWords(deps, "recast_video"),
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          sourceAssetId: { type: "string" },
          people: { type: "array", items: { type: "object", properties: { assetId: { type: "string" }, name: { type: "string" } }, required: ["assetId"] } },
          prompt: { type: "string" },
          ...limitProps(deps),
        },
        required: ["sourceAssetId", "people", limit, "idempotencyKey"],
      },
      async run(args, deps) {
        return startGuarded("recast_video", args, deps, async () => {
          // An AI app gives one picture for each person and a sentence; that is the one-step route. Riff's own guided route
          // needs choices made on its screen, so it is not offered here.
          const model = RECAST_MODELS.find((row) => row.key === deps.settings.getRecast().videoModel);
          if (!model?.direct) throw toolError("Recast from an AI app runs on the one-step Recast model. Choose it in Settings, or recast this clip in the app.");
          const source = await ownAsset(deps, args.sourceAssetId, "video", "sourceAssetId");
          // The clip's known length against the one-step model's own limits; nothing is read from the clip itself.
          const issue = recastLengthIssue(source.durationSec ?? 0, await recastSourceLimits({ settings: deps.settings, secrets: deps.spend?.secrets, pick: { provider: model.provider, id: model.draft } }));
          if (issue) throw toolError(`${issue.message} ${issue.kind === "short" ? issue.hint : RECAST_TRIM_IN_EDITOR_HINT}`);
          if (!Array.isArray(args.people) || args.people.length === 0) throw bad("people needs one picture for each person.");
          const references: ReferenceUse[] = [];
          for (const [i, raw] of args.people.entries()) {
            const person = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
            const picture = await ownAsset(deps, person.assetId, "image", `people[${i}].assetId`);
            const name = str(person.name);
            references.push({ source: { type: "asset", id: picture.id }, role: "identity", strength: 1, ...(name ? { character: name.slice(0, 60) } : {}) });
          }
          const prompt = str(args.prompt) ?? "";
          const body: EnqueueRecastBody = { mode: model.modes?.[0] ?? "transfer", motionGuide: "fast", sourceAssetId: source.id, references, prompt, replaceRole: null, quality: "draft", durationSec: source.durationSec ?? undefined, groupId: "mcp" };
          const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind: "recast", durationSec: source.durationSec ?? 4, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, hasReferences: true, hasGuide: true } });
          const spend = deps.spend!;
          return {
            quote, main: "Draft", video: true,
            binds: ["recast_video", str(args.idempotencyKey)!, source.id, JSON.stringify(references), prompt],
            start: () => withToolWork(deps.queue, deps.ownerId, "recast", () => enqueueRecastJob({ ownerId: deps.ownerId, body, queue: deps.queue, hash: spend.hash, gates: spend.gates, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, storage: spend.storage, dataDir: deps.dataDir })),
          };
        });
      },
    },
    {
      name: "remove_background",
      description: [
        "Take the background out of a picture or a clip in the library; the result is a new library item and the original stays as it was.",
        ...guardWords(deps, "remove_background"),
      ].join(" "),
      inputSchema: { type: "object", properties: { assetId: { type: "string" }, ...limitProps(deps) }, required: ["assetId", limit, "idempotencyKey"] },
      async run(args, deps) {
        return startGuarded("remove_background", args, deps, async () => {
          const id = str(args.assetId);
          if (!id) throw bad("assetId is required.");
          const row = await deps.repository.getAsset(id);
          if (!row || row.ownerId !== deps.ownerId) throw notFound("The picture or clip in assetId");
          if (row.kind !== "image" && row.kind !== "video") throw bad("assetId must be a picture or a clip from the library.");
          const media = row.kind;
          const durationSec = row.durationSec ?? 4;
          const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind: media === "video" ? "matte" : "cutout", durationSec, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } });
          const spend = deps.spend!;
          return {
            quote, main: media === "video" ? "Background removal" : "Still", video: media === "video",
            binds: ["remove_background", str(args.idempotencyKey)!, row.id],
            start: () => enqueueCutoutJob({ ownerId: deps.ownerId, assetId: row.id, name: row.name, groupId: "mcp", media, queue: deps.queue, repository: deps.repository, settings: deps.settings, secrets: spend.secrets, hash: spend.hash }),
          };
        });
      },
    },
    {
      name: "improve_take",
      description: [
        "Improve a finished take (its jobId from create_job, or a picture's assetId) with one change, as the app's Improve does; the result is a new take and the original stays.",
        "kind, for a clip: look changes how something looks and keeps the motion (change, optional region as fractions of the frame, optional startSec and endSec); motion makes the marked seconds again on the take's own model (change, startSec and endSec); cut ends the clip at startSec and hold freezes the frame at startSec to the end, both free. A picture takes change, an optional region, and optional aspectRatio and resolution; with no aspectRatio it keeps the picture's own shape.",
        ...guardWords(deps, "improve_take"),
      ].join(" "),
      inputSchema: {
        type: "object",
        properties: {
          jobId: { type: "string" }, assetId: { type: "string" }, kind: { type: "string", enum: ["look", "motion", "cut", "hold"] }, change: { type: "string" },
          region: { type: "object", properties: { x: { type: "number" }, y: { type: "number" }, w: { type: "number" }, h: { type: "number" } } },
          startSec: { type: "number" }, endSec: { type: "number" }, aspectRatio: { type: "string" }, resolution: { type: "string" },
          ...limitProps(deps),
        },
        required: [limit, "idempotencyKey"],
      },
      async run(args, deps) {
        return startGuarded("improve_take", args, deps, async () => {
          const jobId = str(args.jobId);
          const assetId = str(args.assetId);
          if (!jobId && !assetId) throw bad("Give jobId or assetId.");
          const kind = str(args.kind) ?? "look";
          if (!["look", "motion", "cut", "hold"].includes(kind)) throw bad("kind must be look, motion, cut or hold.");
          const job = jobId ? await deps.queue.get(jobId) : null;
          if (jobId && (!job || job.ownerId !== deps.ownerId)) throw notFound("The take in jobId");
          const result = job?.result as { assetId?: string; assetIds?: string[] } | null;
          const made = job ? (job.kind === "image" ? result?.assetIds?.[0] : result?.assetId) : assetId;
          const row = made ? await deps.repository.getAsset(made) : null;
          if (!row || row.ownerId !== deps.ownerId) throw notFound(job ? "The finished take in jobId" : "The picture in assetId");
          if (row.kind !== "image" && row.kind !== "video") throw bad("Improve works on a picture or a clip.");
          if (!job && row.kind === "video") throw bad("For a clip, give the jobId of the take that made it.");
          const clip = row.kind === "video";
          const start = typeof args.startSec === "number" ? args.startSec : null;
          const end = typeof args.endSec === "number" ? args.endSec : null;
          const spanSec = clip ? (start !== null && end !== null ? Math.max(0, end - start) : row.durationSec ?? 4) : 0;
          const free = clip && (kind === "cut" || kind === "hold");
          const priced = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: clip ? { kind: "edit", op: "fix", durationSec: Math.max(1, Math.round(spanSec)), shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false } : { kind: "image-edit", durationSec: 0, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, ...(str(args.resolution) ? { resolution: str(args.resolution) } : {}) } });
          // A cut or a hold is made on this computer or server with no model: it is free.
          const quote: Quote = free ? { ...priced, oneTake: 0 as MicroUsd, upTo: 0 as MicroUsd, lines: [{ label: "Edit", model: "riff-local", microUsd: 0 as MicroUsd }] } : priced;
          const spend = deps.spend!;
          const key = str(args.idempotencyKey)!;
          return {
            quote, main: clip ? "Edit" : priced.lines[0]?.label ?? "Still", video: clip && !free,
            binds: ["improve_take", key, row.id, kind, str(args.change) ?? "", String(start), String(end), JSON.stringify(args.region ?? null), ...(clip ? [] : [str(args.aspectRatio) ?? "", str(args.resolution) ?? ""])],
            start: () => enqueueImproveTake({
              ownerId: deps.ownerId, groupId: "mcp", jobId: job?.id ?? "", assetId: job ? undefined : row.id, kind, change: args.change, region: args.region, startSec: args.startSec, endSec: args.endSec,
              ...(clip ? {} : { aspectRatio: args.aspectRatio, resolution: args.resolution }),
              replayKey: `mcp:${key}`, queue: deps.queue, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, hash: spend.hash,
            }),
          };
        });
      },
    },
    {
      name: "reshoot",
      description: [
        "Make a take again from the same words and pictures (a jobId from create_job, a picture or a clip); the new take sits beside the first, which stays.",
        ...guardWords(deps, "reshoot"),
      ].join(" "),
      inputSchema: { type: "object", properties: { jobId: { type: "string" }, ...limitProps(deps) }, required: ["jobId", limit, "idempotencyKey"] },
      async run(args, deps) {
        return startGuarded("reshoot", args, deps, async () => {
          const id = str(args.jobId);
          if (!id) throw bad("jobId is required.");
          const job = await deps.queue.get(id);
          if (!job || job.ownerId !== deps.ownerId) throw notFound("The take in jobId");
          if (job.kind !== "video" && job.kind !== "image") throw bad("Reshoot makes a picture or a clip again: give the jobId of one.");
          const p = (job.payload ?? {}) as Record<string, unknown>;
          if (typeof p.prompt !== "string" || !p.prompt) throw bad("That take has no words to make again from.");
          const key = str(args.idempotencyKey)!;
          const spend = deps.spend!;
          const common = { ownerId: deps.ownerId, queue: deps.queue, settings: deps.settings, secrets: spend.secrets, repository: deps.repository, hash: spend.hash };
          if (job.kind === "image") {
            const count = typeof p.n === "number" && p.n > 0 ? p.n : 1;
            const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind: "image", durationSec: 0, shots: 1, count, packs: 1, motionGuide: "fast", upscale: false, missing: false, hasReferences: Array.isArray(p.references) && p.references.length > 0 } });
            const body = { retry: true, reshoot: job.id, groupId: "mcp", idempotencyKey: `mcp:${key}`, output: "still", mode: "text", prompt: p.prompt, resolution: p.resolution, n: p.n, viewAngleId: p.viewAngleId, useAs: p.useAs ?? "keyframe", aspectRatio: p.aspectRatio ?? "16:9", stylePresetId: p.stylePresetId ?? null, stylePackId: p.stylePackId ?? null, references: p.references ?? [] };
            return { quote, main: "Still", video: false, binds: ["reshoot", key, job.id], start: () => enqueueImageJob({ ...common, body: body as never }) };
          }
          const durationSec = typeof p.durationSec === "number" ? p.durationSec : 4;
          const quote = await estimateFromQuery({ dataDir: deps.dataDir, settings: deps.settings, query: { kind: "reshoot", jobId: job.id, durationSec, aspectRatio: typeof p.aspectRatio === "string" ? p.aspectRatio : undefined, shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, hasAudio: p.generateAudio === true } as never });
          const body = {
            retry: true, reshoot: job.id, groupId: "mcp", chainKey: `mcp:reshoot:${key}`, prompt: p.prompt, mode: p.mode === "image" || p.mode === "style" ? p.mode : "text", resolution: p.resolution, durationSec, aspectRatio: p.aspectRatio ?? "16:9",
            startImageAssetId: p.startImageAssetId ?? null, lastImageAssetId: p.lastImageAssetId ?? null, cameraPresetId: p.cameraPresetId ?? null, stylePresetId: p.stylePresetId ?? null,
            generateAudio: p.generateAudio === true, motionGuide: p.motionGuide ?? null, references: p.references ?? [],
          };
          return { quote, main: "Draft", video: true, binds: ["reshoot", key, job.id], start: () => enqueueVideoJob({ ...common, body: body as never, storage: spend.storage, dataDir: deps.dataDir, gates: spend.gates, ledger: spend.ledger, log: spend.log }) };
        });
      },
    },
    {
      name: "cancel_job",
      description: "Cancel a queued job you started. A job already running is left to finish.",
      inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
      async run(args, deps) {
        if (!maySpend(deps) || !deps.spend) throw toolError(offMessage(deps));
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
export function createMcpHandler(given: McpDeps, extraTools: Tool[] = []) {
  const deps: McpDeps = { ...given, queue: stampStart(given.queue, () => "ai-app") };
  const spending = spendingTools(deps);
  const all = (): Tool[] => [...readTools(), ...(maySpend(deps) ? spending : []), ...extraTools];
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
      {
        const limits = all().some((t) => t.name === "edit_clip") ? await partLimitsLine(deps) : "";
        return ok({ tools: all().map((t) => ({ name: t.name, description: t.name === "edit_clip" && limits ? `${t.description} ${limits}` : t.description, inputSchema: t.inputSchema })) });
      }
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
