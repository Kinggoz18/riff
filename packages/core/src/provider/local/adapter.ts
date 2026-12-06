import { invalidInput, RiffError } from "../../errors.js";
import type { CatalogModel, Prediction, ProviderKind } from "../models.js";
import type { PresetRow } from "../presets.js";
import type { ModelRole } from "../roles.js";
import { capabilitiesFromSchema, type JsonSchema, type OpenApiSchema } from "../schema.js";
import type { ProviderClient } from "../types.js";

/**
 * Local models: a provider with no code of its own. Its extension lists models served at an address on this computer or
 * network, and this module speaks to them over the HTTP shapes most local model servers offer: chat completions for words
 * and for looking at pictures, image generations for pictures, and a video job for clips. Nothing here is paid for, so every
 * model lists a price of zero.
 */
export const LOCAL_MODULE = "builtin:local";
/** Saved as the key when the server needs none, so the provider counts as connected. It is never sent. */
export const LOCAL_NO_KEY = "none";
export const LOCAL_VERSION = "local";

export type LocalModelKind = "text" | "vision" | "image" | "video";
export const LOCAL_MODEL_KINDS: readonly LocalModelKind[] = ["text", "vision", "image", "video"];

export type LocalModel = {
  /** The model's name on the server. */
  id: string;
  name: string;
  does: LocalModelKind;
  /** The longest prompt it takes, in characters. */
  promptChars?: number;
  /** Shapes it makes, as width:height. */
  shapes?: string[];
  /** video: clip lengths it makes, in seconds. */
  seconds?: number[];
  /** video: sizes it makes, such as 480p or 720p. */
  sizes?: string[];
  /** video: it takes a picture to start from. */
  startPicture?: boolean;
};

export type LocalConfig = { address: string; models: LocalModel[] };

const DEFAULT_SHAPES = ["16:9", "9:16", "1:1"];
const DEFAULT_SECONDS = [4];
const SHAPE = /^\d{1,2}:\d{1,2}$/;
const MODEL_ID = /^[\w.:/@-]{1,120}$/;
/** A local model can take minutes on a laptop. */
const CALL_TIMEOUT_MS = 15 * 60_000;
const PICTURE_MAX_BYTES = 20 * 1024 * 1024;

/** The address without a trailing slash. Only http and https are accepted. */
export function localAddress(raw: unknown): string {
  const text = typeof raw === "string" ? raw.trim() : "";
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    throw invalidInput("That address is not valid.", "Use the address your model server shows, such as http://127.0.0.1:8080/v1.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw invalidInput("That address is not valid.", "Start it with http:// or https://.");
  if (url.username || url.password) throw invalidInput("That address holds a password.", "Put the key in the key field instead.");
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** The host a local provider reaches, for its manifest's permissions. */
export function localHost(address: string): string {
  return new URL(address).hostname.toLowerCase();
}

function numbers(raw: unknown, max: number): number[] {
  return Array.isArray(raw) ? [...new Set(raw.filter((n): n is number => typeof n === "number" && Number.isFinite(n) && n > 0 && n <= max))].sort((a, b) => a - b).slice(0, 12) : [];
}

/** Reads `contributes.local`. Anything it cannot read is refused with the reason, never guessed. */
export function parseLocalConfig(raw: unknown): LocalConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The local models are not listed.", "Add an address and at least one model.");
  const row = raw as Record<string, unknown>;
  const address = localAddress(row.address);
  const models: LocalModel[] = [];
  const seen = new Set<string>();
  for (const item of Array.isArray(row.models) ? row.models : []) {
    const m = (item ?? {}) as Record<string, unknown>;
    const id = typeof m.id === "string" ? m.id.trim() : "";
    if (!MODEL_ID.test(id)) throw invalidInput("A local model has no usable name.", "Use the model's name on your server: letters, numbers, dots, dashes, colons and slashes.");
    if (seen.has(id)) throw invalidInput(`The model ${id} is listed twice.`, "List each model once.");
    seen.add(id);
    const does = LOCAL_MODEL_KINDS.find((kind) => kind === m.does);
    if (!does) throw invalidInput(`The model ${id} does not say what it does.`, "Use text, vision, image or video.");
    const shapes = Array.isArray(m.shapes) ? m.shapes.filter((s): s is string => typeof s === "string" && SHAPE.test(s)).slice(0, 12) : [];
    const sizes = Array.isArray(m.sizes) ? m.sizes.filter((s): s is string => typeof s === "string" && /^\d{3,4}p$/.test(s)).slice(0, 6) : [];
    const seconds = numbers(m.seconds, 120);
    const promptChars = typeof m.promptChars === "number" && Number.isFinite(m.promptChars) && m.promptChars >= 100 ? Math.floor(m.promptChars) : undefined;
    models.push({
      id,
      name: typeof m.name === "string" && m.name.trim() ? m.name.trim().slice(0, 60) : id,
      does,
      ...(promptChars ? { promptChars } : {}),
      ...(shapes.length ? { shapes } : {}),
      ...(does === "video" && seconds.length ? { seconds } : {}),
      ...(does === "video" && sizes.length ? { sizes } : {}),
      ...(does === "video" && m.startPicture === true ? { startPicture: true } : {}),
    });
  }
  if (!models.length) throw invalidInput("The local models are not listed.", "Add at least one model.");
  if (models.length > 40) throw invalidInput("That is too many local models.", "List 40 or fewer.");
  return { address, models };
}

/** The roles a kind of local model can fill. A model that looks at pictures can also plan. */
export function localRoles(does: LocalModelKind): ModelRole[] {
  if (does === "text") return ["planner"];
  if (does === "vision") return ["planner", "qaVision", "describe"];
  if (does === "image") return ["image"];
  return ["videoPreview", "videoFinal"];
}

/** One row for each role a local model fills, so it shows in the model lists on Settings, Models. */
export function localPresets(config: LocalConfig): Array<Omit<PresetRow, "provider" | "default">> {
  return config.models.flatMap((model) => localRoles(model.does).map((role) => ({ role, tier: "medium" as const, id: model.id, version: LOCAL_VERSION, name: model.name })));
}

/**
 * The inputs of a local model, written with the field names Riff reads from every provider, so the same readers work out
 * what it can take: prompt length, shapes, lengths, sizes and pictures.
 */
export function localSchema(model: LocalModel): OpenApiSchema {
  const prompt: JsonSchema = { type: "string", ...(model.promptChars ? { maxLength: model.promptChars } : {}) };
  const shapes = model.shapes?.length ? model.shapes : DEFAULT_SHAPES;
  const uri: JsonSchema = { type: "string", format: "uri" };
  if (model.does === "text" || model.does === "vision") {
    const properties: Record<string, JsonSchema> = { prompt, system_prompt: { type: "string" }, max_tokens: { type: "integer", minimum: 1 } };
    if (model.does === "vision") properties.image_input = { type: "array", items: uri };
    return { components: { schemas: { Input: { type: "object", properties, required: ["prompt"] }, Output: { type: "string" } } } };
  }
  if (model.does === "image") {
    return { components: { schemas: { Input: { type: "object", properties: { prompt, aspect_ratio: { type: "string", enum: shapes, default: shapes[0] } }, required: ["prompt"] }, Output: uri } } };
  }
  const seconds = model.seconds?.length ? model.seconds : DEFAULT_SECONDS;
  const properties: Record<string, JsonSchema> = {
    prompt,
    duration: { type: "integer", enum: seconds, default: seconds[0] },
    aspect_ratio: { type: "string", enum: shapes, default: shapes[0] },
  };
  if (model.sizes?.length) properties.resolution = { type: "string", enum: model.sizes, default: model.sizes[0] };
  if (model.startPicture) properties.start_image = uri;
  return { components: { schemas: { Input: { type: "object", properties, required: ["prompt"] }, Output: uri } } };
}

const FREE: Record<LocalModelKind, Record<string, string>> = {
  text: { usd_per_run: "0" },
  vision: { usd_per_run: "0" },
  image: { usd_per_image: "0" },
  video: { usd_per_second: "0" },
};

function catalogModel(kind: ProviderKind, model: LocalModel): CatalogModel {
  const schema = localSchema(model);
  const what = model.does === "text" ? "Writes text" : model.does === "vision" ? "Reads pictures and writes text" : model.does === "image" ? "Makes pictures" : "Makes clips";
  return { id: model.id, name: model.name, description: `${what} on this computer.`, versionId: LOCAL_VERSION, schema, caps: capabilitiesFromSchema(schema, model.id), rates: FREE[model.does], provider: kind };
}

/** A picture size for a shape, on a 1024 base, in multiples of 64. */
export function sizeForShape(shape: string): string {
  const [w, h] = shape.split(":").map(Number);
  if (!w || !h) return "1024x1024";
  const area = 1024 * 1024;
  const width = Math.max(256, Math.round(Math.sqrt((area * w) / h) / 64) * 64);
  const height = Math.max(256, Math.round(Math.sqrt((area * h) / w) / 64) * 64);
  return `${width}x${height}`;
}

type Job = { status: Prediction["status"]; output: unknown; error: string | null; abort: AbortController };

// A client is built for each call, and the server keeps each route in its own bundle, so the calls in flight live on
// globalThis like the provider list does: the client that polls finds what another client started.
const JOBS = Symbol.for("riff.localModelJobs");
const sharedJobs = globalThis as typeof globalThis & { [JOBS]?: Map<string, Job> };
const jobs: Map<string, Job> = (sharedJobs[JOBS] ??= new Map());
const KEPT_JOBS = 200;

function unreachable(address: string, cause: unknown): RiffError {
  return new RiffError("provider_unavailable", "Your local model server did not answer.", `Check that it is running at ${address}.`, { cause, retryable: false });
}

/** The server's own words for a refusal, where it gave any. */
async function refusal(res: Response): Promise<string> {
  const text = (await res.text().catch(() => "")).slice(0, 2000);
  try {
    const body = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
    const said = typeof body.error === "string" ? body.error : typeof body.error?.message === "string" ? body.error.message : typeof body.message === "string" ? body.message : "";
    if (said) return said.slice(0, 300);
  } catch { /* not JSON */ }
  return text.replace(/\s+/g, " ").trim().slice(0, 300);
}

/** The models a local server lists at `<address>/models`, by name. */
export async function listLocalServerModels(address: string, key: string | null, fetchFn: typeof fetch = fetch, signal?: AbortSignal): Promise<string[]> {
  const base = localAddress(address);
  let res: Response;
  try {
    res = await fetchFn(`${base}/models`, { headers: authHeaders(key), signal: signal ?? AbortSignal.timeout(8000) });
  } catch (e) {
    throw unreachable(base, e);
  }
  if (res.status === 401 || res.status === 403) throw new RiffError("provider_auth", "Your local model server refused the key.", "Check the key and try again.");
  if (!res.ok) throw new RiffError("provider_unavailable", `Your local model server answered ${res.status}.`, "Check the address. It usually ends in /v1.", { retryable: false });
  const body = (await res.json().catch(() => null)) as { data?: unknown; models?: unknown } | unknown[] | null;
  const list = Array.isArray(body) ? body : Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : [];
  const names = list.map((row) => (typeof row === "string" ? row : typeof (row as { id?: unknown })?.id === "string" ? (row as { id: string }).id : typeof (row as { name?: unknown })?.name === "string" ? (row as { name: string }).name : "")).filter((name) => MODEL_ID.test(name));
  return [...new Set(names)].slice(0, 200);
}

function authHeaders(key: string | null | undefined): Record<string, string> {
  return key && key !== LOCAL_NO_KEY ? { authorization: `Bearer ${key}` } : {};
}

function bytesToDataUrl(bytes: Uint8Array, type: string): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${type};base64,${btoa(binary)}`;
}

function dataUrlBytes(url: string): { contentType: string; bytes: Uint8Array } {
  const comma = url.indexOf(",");
  const head = url.slice(5, comma);
  const contentType = head.split(";")[0] || "application/octet-stream";
  const body = url.slice(comma + 1);
  const binary = head.includes(";base64") ? atob(body) : decodeURIComponent(body);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { contentType, bytes };
}

/**
 * The `ProviderClient` contract over a local model server. A call is started and then polled like any provider's, so a slow
 * model does not hold a request open; what is running is kept only while the app runs, and a call cut short by a restart
 * fails with a line that says to run it again.
 */
export function createLocalAdapter(ctx: { key: string; fetch: typeof fetch }, kind: ProviderKind, config: LocalConfig): ProviderClient {
  const models = config.models.map((model) => catalogModel(kind, model));
  const find = (id: string): LocalModel => {
    const bare = id.split("@")[0]!;
    const found = config.models.find((model) => model.id === bare);
    if (!found) throw invalidInput(`The local model ${bare} is not listed.`, "Add it to the local models in Settings, Extensions.");
    return found;
  };
  const headers = () => ({ "content-type": "application/json", ...authHeaders(ctx.key) });

  async function post(path: string, body: unknown, signal: AbortSignal): Promise<unknown> {
    let res: Response;
    try {
      res = await ctx.fetch(`${config.address}${path}`, { method: "POST", headers: headers(), body: JSON.stringify(body), signal });
    } catch (e) {
      if (signal.aborted) throw e;
      throw unreachable(config.address, e);
    }
    if (res.status === 401 || res.status === 403) throw new RiffError("provider_auth", "Your local model server refused the key.", "Check the key in Settings, Keys.");
    if (!res.ok) throw new RiffError("provider_rejected", `Your local model refused the request: ${(await refusal(res)) || `status ${res.status}`}`, "Check the model's name and what it takes.", { retryable: false });
    return res.json().catch(() => null);
  }

  /** A picture as inline data, which every local server takes; a link it cannot load is passed on as it is. */
  async function inline(url: string, signal: AbortSignal): Promise<string> {
    if (url.startsWith("data:")) return url;
    try {
      const res = await ctx.fetch(url, { signal });
      if (!res.ok) return url;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > PICTURE_MAX_BYTES) return url;
      return bytesToDataUrl(bytes, res.headers.get("content-type")?.split(";")[0] || "image/png");
    } catch {
      return url;
    }
  }

  async function chat(model: LocalModel, input: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const prompt = typeof input.prompt === "string" ? input.prompt : "";
    const pictures = Array.isArray(input.image_input) ? input.image_input.filter((u): u is string => typeof u === "string" && u.length > 0) : [];
    const content = pictures.length
      ? [{ type: "text", text: prompt }, ...(await Promise.all(pictures.map(async (url) => ({ type: "image_url", image_url: { url: await inline(url, signal) } }))))]
      : prompt;
    const messages = [...(typeof input.system_prompt === "string" && input.system_prompt ? [{ role: "system", content: input.system_prompt }] : []), { role: "user", content }];
    const body = (await post("/chat/completions", { model: model.id, messages, stream: false, ...(typeof input.max_tokens === "number" ? { max_tokens: input.max_tokens } : {}) }, signal)) as { choices?: Array<{ message?: { content?: unknown } }> } | null;
    const said = body?.choices?.[0]?.message?.content;
    const text = typeof said === "string" ? said : Array.isArray(said) ? said.map((part) => (typeof (part as { text?: unknown })?.text === "string" ? (part as { text: string }).text : "")).join("") : "";
    if (!text.trim()) throw new RiffError("provider_rejected", "Your local model sent back no words.", "Try again, or pick another model.", { retryable: false });
    return text;
  }

  /** A finished file from a `{ data: [{ url | b64_json }] }` answer, or from `{ url | b64_json }` itself. */
  function fileOf(body: unknown, type: string): string | null {
    const row = (body ?? {}) as { data?: Array<{ url?: unknown; b64_json?: unknown }>; url?: unknown; b64_json?: unknown };
    const first = Array.isArray(row.data) ? row.data[0] : row;
    if (typeof first?.url === "string" && first.url) return first.url;
    if (typeof first?.b64_json === "string" && first.b64_json) return `data:${type};base64,${first.b64_json}`;
    return null;
  }

  async function picture(model: LocalModel, input: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const shape = typeof input.aspect_ratio === "string" ? input.aspect_ratio : (model.shapes?.[0] ?? DEFAULT_SHAPES[0]!);
    const body = await post("/images/generations", { model: model.id, prompt: String(input.prompt ?? ""), n: 1, size: sizeForShape(shape), response_format: "b64_json" }, signal);
    const file = fileOf(body, "image/png");
    if (!file) throw new RiffError("provider_rejected", "Your local model sent back no picture.", "Try again, or pick another model.", { retryable: false });
    return file;
  }

  async function clip(model: LocalModel, input: Record<string, unknown>, signal: AbortSignal): Promise<string> {
    const start = typeof input.start_image === "string" && input.start_image ? await inline(input.start_image, signal) : null;
    const request = {
      model: model.id,
      prompt: String(input.prompt ?? ""),
      seconds: typeof input.duration === "number" ? input.duration : (model.seconds?.[0] ?? DEFAULT_SECONDS[0]!),
      aspect_ratio: typeof input.aspect_ratio === "string" ? input.aspect_ratio : (model.shapes?.[0] ?? DEFAULT_SHAPES[0]!),
      ...(typeof input.resolution === "string" ? { resolution: input.resolution } : {}),
      ...(start ? { image: start } : {}),
    };
    let body = (await post("/videos", request, signal)) as { id?: unknown; status?: unknown; error?: { message?: unknown } | string } | null;
    const done = () => fileOf(body, "video/mp4");
    // A server may answer with the finished clip, or with a job to poll at /videos/<id>.
    while (!done()) {
      const status = typeof body?.status === "string" ? body.status : "";
      const id = typeof body?.id === "string" ? body.id : "";
      if (status === "failed" || status === "error" || status === "canceled" || status === "cancelled") {
        const said = typeof body?.error === "string" ? body.error : typeof body?.error?.message === "string" ? body.error.message : "";
        throw new RiffError("provider_rejected", `Your local model could not make the clip${said ? `: ${said.slice(0, 300)}` : "."}`, "Try again, or change the request.", { retryable: false });
      }
      if (!id) throw new RiffError("provider_rejected", "Your local model sent back no clip.", "It must answer with a url, b64_json, or an id to poll.", { retryable: false });
      if (status === "completed" || status === "succeeded") return `${config.address}/videos/${encodeURIComponent(id)}/content`;
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, 2000);
        signal.addEventListener("abort", () => { clearTimeout(timer); reject(new Error("aborted")); }, { once: true });
      });
      let res: Response;
      try {
        res = await ctx.fetch(`${config.address}/videos/${encodeURIComponent(id)}`, { headers: authHeaders(ctx.key), signal });
      } catch (e) {
        if (signal.aborted) throw e;
        throw unreachable(config.address, e);
      }
      if (!res.ok) throw new RiffError("provider_rejected", `Your local model refused the request: ${(await refusal(res)) || `status ${res.status}`}`, "Try again.", { retryable: false });
      body = (await res.json().catch(() => null)) as typeof body;
    }
    return done()!;
  }

  const snapshot = (id: string, job: Job): Prediction => ({ id, status: job.status, output: job.output, error: job.error, costUsd: job.status === "succeeded" ? 0 : null, urls: { get: null, cancel: null } });

  return {
    kind,
    countModels: async () => models.length,
    listModels: async () => models,
    searchModels: async (query) => {
      const q = query.trim().toLowerCase();
      return q ? models.filter((model) => `${model.id} ${model.name} ${model.description}`.toLowerCase().includes(q)) : models;
    },
    getModel: async (id) => catalogModel(kind, find(id)),
    listPrices: async (ids) => Object.fromEntries(config.models.filter((model) => ids.includes(model.id)).map((model) => [model.id, FREE[model.does]])),
    getVersion: async (id) => ({ id: LOCAL_VERSION, schema: localSchema(find(id)) }),
    submit: async (body) => {
      const model = find(body.model ?? "");
      const id = `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
      const job: Job = { status: "processing", output: null, error: null, abort: new AbortController() };
      jobs.set(id, job);
      // Finished calls are dropped oldest first, so a long session does not hold every result.
      for (const old of jobs.keys()) { if (jobs.size <= KEPT_JOBS) break; if (jobs.get(old)!.status !== "processing") jobs.delete(old); }
      const timer = setTimeout(() => job.abort.abort(), CALL_TIMEOUT_MS);
      const run = model.does === "image" ? picture(model, body.input, job.abort.signal) : model.does === "video" ? clip(model, body.input, job.abort.signal) : chat(model, body.input, job.abort.signal);
      void run.then(
        (output) => { if (job.status === "processing") { job.status = "succeeded"; job.output = output; } },
        (e: unknown) => { if (job.status === "processing") { job.status = "failed"; job.error = job.abort.signal.aborted ? "Your local model took too long." : e instanceof Error ? e.message : "Your local model failed."; } },
      ).finally(() => clearTimeout(timer));
      return snapshot(id, job);
    },
    getPrediction: async (predictionId) => {
      const job = jobs.get(predictionId);
      if (!job) return { id: predictionId, status: "failed", output: null, error: "This local model call was interrupted. Run it again.", costUsd: null, urls: { get: null, cancel: null } };
      return snapshot(predictionId, job);
    },
    cancelPrediction: async (predictionId) => {
      const job = jobs.get(predictionId);
      if (!job || job.status !== "processing") return;
      job.status = "canceled";
      job.abort.abort();
    },
    streamUrl: async (url, signal) => {
      if (url.startsWith("data:")) {
        const { contentType, bytes } = dataUrlBytes(url);
        return { contentType, body: (async function* () { yield bytes; })() };
      }
      // Results are loaded only from the server the person listed.
      if (new URL(url).host !== new URL(config.address).host) throw new RiffError("provider_rejected", "That result is not on your local model server.", "Results must come from the address you listed.");
      const res = await ctx.fetch(url, { headers: authHeaders(ctx.key), signal });
      if (!res.ok || !res.body) throw new RiffError("provider_unavailable", "The result could not be loaded from your local model server.", "Try again.");
      const reader = res.body.getReader();
      return {
        contentType: res.headers.get("content-type") ?? "application/octet-stream",
        body: (async function* () { for (;;) { const { done, value } = await reader.read(); if (done) return; yield value; } })(),
      };
    },
  };
}
