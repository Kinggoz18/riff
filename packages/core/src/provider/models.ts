import { replicateListedRates } from "./listed-prices.js";
import { capabilitiesFromSchema, type ModelCapabilities, type OpenApiSchema } from "./schema.js";
import type { BilledCost } from "../types.js";

/**
 * A provider's id. Replicate and Fal are the first, default provider extensions; any other provider an extension adds
 * has its own id. Ids are lowercase letters, numbers and dashes.
 */
export type ProviderKind = string;

/** The providers that ship with Riff, as extensions. Their ids stay stable: role picks and saved keys use them, and a person may remove them. */
export const BUILT_IN_PROVIDER_IDS = ["replicate", "fal"] as const;

/**
 * Live views of the registered providers: extensions add to these when they are enabled. Read them when you need the
 * current list rather than copying them at import time.
 */
// The server builds each route as its own bundle, so module variables are not shared between routes. The provider list lives on
// globalThis, the way the app's other process-wide state does, so a provider turned on by one route is seen by every other.
type ProviderState = { kinds: ProviderKind[]; labels: Record<ProviderKind, string> };
const PROVIDER_STATE = Symbol.for("riff.providers");
const shared = globalThis as typeof globalThis & { [PROVIDER_STATE]?: ProviderState };
const state: ProviderState = (shared[PROVIDER_STATE] ??= { kinds: [...BUILT_IN_PROVIDER_IDS], labels: { replicate: "Replicate", fal: "Fal" } });

export const PROVIDER_KINDS: ProviderKind[] = state.kinds;

export const PROVIDER_LABELS: Record<ProviderKind, string> = state.labels;

const PROVIDER_ID = /^[a-z][a-z0-9-]{1,30}$/;
/** Names the app uses for other things. */
const RESERVED_IDS = new Set(["s3", "local", "default", "settings", "fake"]);

/** Make a provider id known. Idempotent. Returns false for an id that cannot be used. */
export function registerProviderId(id: string, label: string): boolean {
  if (!PROVIDER_ID.test(id) || RESERVED_IDS.has(id)) return false;
  if (!PROVIDER_KINDS.includes(id)) PROVIDER_KINDS.push(id);
  PROVIDER_LABELS[id] = label.trim().slice(0, 40) || id;
  return true;
}

/** Forget a provider. Any of them can go, Replicate and Fal included; they can be restored. */
export function unregisterProviderId(id: string): void {
  const at = PROVIDER_KINDS.indexOf(id);
  if (at >= 0) PROVIDER_KINDS.splice(at, 1);
  delete PROVIDER_LABELS[id];
}

export function providerLabel(id: ProviderKind): string {
  return PROVIDER_LABELS[id] ?? id;
}

export function isProviderKind(value: string): value is ProviderKind {
  return PROVIDER_KINDS.includes(value);
}

export type RoleOption = {
  id: string;
  name: string;
  price: string | null;
  provider: ProviderKind;
  faceCapable?: boolean;
};

export function encodeRolePick(provider: ProviderKind, id: string): string {
  return `${provider}:${id}`;
}

/**
 * Role picks are `{provider}:{model}` or `{provider}:{model}:{version}`.
 * Bare `owner/name` or `owner/name:version` reads as Replicate.
 */
export function parseRolePick(raw: string): { provider: ProviderKind; id: string } | null {
  const value = raw.trim();
  if (!value) return null;
  for (const kind of PROVIDER_KINDS) {
    const prefix = `${kind}:`;
    if (value.length > prefix.length && value.slice(0, prefix.length).toLowerCase() === prefix) {
      const id = value.slice(prefix.length).trim();
      return id ? { provider: kind, id } : null;
    }
  }
  if (value.includes("/")) return { provider: "replicate", id: value };
  return null;
}

/** Split `owner/name:version` (version is the segment after the last colon). */
export function splitModelRef(ref: string): { id: string; version: string | null } {
  const value = ref.trim();
  if (!value) return { id: "", version: null };
  const colon = value.lastIndexOf(":");
  if (colon <= 0) return { id: value, version: null };
  const id = value.slice(0, colon);
  const version = value.slice(colon + 1);
  if (!version || !id.includes("/")) return { id: value, version: null };
  return { id, version };
}

/**
 * The same model's endpoint for the other task, where a provider splits one model by what it starts from:
 * `…/text-to-video` and `…/image-to-video` are one model. Null for an id that names neither.
 */
export function taskTwin(id: string): string | null {
  const key = splitModelRef(id).id || id;
  if (/\/text-to-video$/.test(key)) return key.replace(/text-to-video$/, "image-to-video");
  if (/\/image-to-video$/.test(key)) return key.replace(/image-to-video$/, "text-to-video");
  return null;
}

export type CatalogModel = {
  id: string;
  name: string;
  description: string;
  official?: boolean;
  versionId: string | null;
  schema: OpenApiSchema | null;
  caps: ModelCapabilities;
  rates: Record<string, string>;
  provider?: ProviderKind;
};

/**
 * Where a prediction stands. `aborted`: the provider gave up before the run started (a deadline passed), so nothing ran
 * and nothing is billed. `unknown`: a status the adapter does not know; a paid call ends one that stays unknown
 * (`runPaid`), rather than waiting until the job's time runs out.
 */
export type PredictionStatus = "starting" | "processing" | "succeeded" | "failed" | "canceled" | "aborted" | "unknown";

export type PredictionUrls = { get: string | null; cancel: string | null; result?: string | null };

/**
 * What a provider measured on one run, where it says (Replicate's `metrics`). `counts` keeps every number by the
 * provider's own name, the units it bills by among them (`image_output_count`, `video_output_duration_seconds`,
 * `token_input_count`); `labels` keeps the words beside them (`resolution_target`, `model_variant`).
 */
export type PredictionMetrics = {
  /** Seconds the model itself ran: what a model billed by GPU time is billed for. */
  predictTimeSec: number | null;
  totalTimeSec: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  counts: Record<string, number>;
  labels: Record<string, string>;
};

/**
 * How a provider that sends no bill charges a run, so Riff can work the cost out itself (`computedCharge`): `output`
 * for each thing made (seconds, pictures, characters, tokens), `gpu-time` for each second the model runs. Absent where
 * the provider's own bill says what a run cost (`billedCosts`).
 */
export type CostBasis = "output" | "gpu-time";

export type Prediction = {
  id: string;
  status: PredictionStatus;
  output: unknown;
  error: string | null;
  costUsd: number | null;
  urls: PredictionUrls;
  /** The provider that made it. Every client `createProviderClient` builds says. */
  provider?: ProviderKind;
  /** The provider's own status word, kept when Riff does not know it (`unknown`). */
  rawStatus?: string;
  /** What the provider measured on the run, where it says. */
  metrics?: PredictionMetrics | null;
  /** How a provider that sends no bill charges this run (see `CostBasis`). */
  basis?: CostBasis;
  /**
   * What the run cost by the provider's own figures, where its adapter can work that out with no file to measure: a
   * GPU-time run's seconds × its hardware's price. Set for a run that finished or was cancelled while running.
   */
  billed?: BilledCost | null;
  /**
   * Whether the provider's own counts price the run in full (its page tiers match what `metrics` reported), so nothing it
   * made needs measuring. Absent where the adapter cannot say.
   */
  metered?: boolean;
  /**
   * The run succeeded but its files are already gone at the provider (Replicate deletes them an hour after the run), so
   * the result cannot be kept. The provider billed it all the same.
   */
  outputGone?: boolean;
};

/**
 * How long a signed link to an input file stays valid when it is sent to each provider. A model that starts cold can take
 * longer than ten minutes to read its inputs, so Replicate's links last half an hour.
 */
export const INPUT_LINK_SEC: Readonly<Record<string, number>> = { fal: 600, replicate: 1800 };
/** The lifetime for a provider not listed in `INPUT_LINK_SEC`, or a link made before the provider is known. */
export const DEFAULT_INPUT_LINK_SEC = 600;

/** How long a signed input link sent to this provider lasts (`INPUT_LINK_SEC`). */
export function inputLinkSec(provider?: ProviderKind | null): number {
  return (provider ? INPUT_LINK_SEC[provider] : undefined) ?? DEFAULT_INPUT_LINK_SEC;
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

export function parseModelId(id: string): { owner: string; name: string } | null {
  const i = id.indexOf("/");
  if (i <= 0 || i === id.length - 1) return null;
  const owner = id.slice(0, i);
  const name = id.slice(i + 1);
  if (!owner || !name || name.startsWith("/") || name.endsWith("/")) return null;
  return { owner, name };
}

/** Replicate ids are owner/name with no extra slash. */
export function parseReplicateModelId(id: string): { owner: string; name: string } | null {
  const parsed = parseModelId(id);
  if (!parsed || parsed.name.includes("/")) return null;
  return parsed;
}

export function catalogId(owner: string, name: string): string {
  return `${owner}/${name}`;
}

function ratesFrom(row: Record<string, unknown>): Record<string, string> {
  const src = rec(row.pricing) ?? rec(row.rates);
  if (!src) return {};
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(src)) {
    if (typeof v === "string" || typeof v === "number") out[k] = String(v);
  }
  return out;
}

export function parseCatalogModel(body: unknown): CatalogModel | null {
  const row = rec(body);
  if (!row) return null;
  const nested = rec(row.model);
  const src = nested ?? row;
  const owner = str(src.owner);
  const name = str(src.name);
  const id = owner && name ? catalogId(owner, name) : str(src.id);
  if (!parseModelId(id)) return null;
  const latest = rec(src.latest_version);
  const versionId = str(latest?.id) || null;
  // Some official models have no `latest_version`; their published schema rides on the example prediction.
  const published = rec(rec(rec(src.default_example)?.ran_on)?.dereferenced_openapi_schema) ?? rec(rec(src.default_example)?.openapi_schema);
  const rawSchema = latest?.openapi_schema && typeof latest.openapi_schema === "object" ? latest.openapi_schema : published;
  const schema = (rawSchema && typeof rawSchema === "object" ? rawSchema : null) as OpenApiSchema | null;
  return {
    id,
    official: src.is_official === true,
    name: str(src.name, id),
    description: str(src.description),
    versionId,
    schema,
    caps: capabilitiesFromSchema(schema, id),
    rates: Object.keys(ratesFrom(src)).length ? ratesFrom(src) : replicateListedRates(id),
  };
}

export function parseModelList(body: unknown): { items: CatalogModel[]; next: string | null } {
  const row = rec(body);
  const raw = row && Array.isArray(row.results) ? row.results : Array.isArray(body) ? body : [];
  const items: CatalogModel[] = [];
  for (const item of raw) {
    const m = parseCatalogModel(item);
    if (m) items.push(m);
  }
  const next = row && typeof row.next === "string" && row.next.length > 0 ? row.next : null;
  return { items, next };
}

export function parseSearchModels(body: unknown): CatalogModel[] {
  const row = rec(body);
  const raw = row && Array.isArray(row.models) ? row.models : row && Array.isArray(row.results) ? row.results : [];
  const items: CatalogModel[] = [];
  for (const item of raw) {
    const m = parseCatalogModel(item);
    if (m) items.push(m);
  }
  return items;
}

const KNOWN_STATUSES = new Set<string>(["starting", "processing", "succeeded", "failed", "canceled", "aborted"]);

function count(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
}

/** A provider's `metrics` as Riff keeps them; null when it sent none. */
export function parseMetrics(raw: unknown): PredictionMetrics | null {
  const row = rec(raw);
  if (!row) return null;
  const counts: Record<string, number> = {};
  const labels: Record<string, string> = {};
  for (const [key, value] of Object.entries(row)) {
    const n = count(value);
    if (n !== null) counts[key] = n;
    else if (typeof value === "string" && value.length <= 100) labels[key] = value;
  }
  // Replicate's language models that count tokens report `token_input_count` and `token_output_count`.
  return {
    predictTimeSec: counts.predict_time ?? null,
    totalTimeSec: counts.total_time ?? null,
    inputTokens: counts.token_input_count ?? counts.input_token_count ?? null,
    outputTokens: counts.token_output_count ?? counts.output_token_count ?? null,
    counts,
    labels,
  };
}

/**
 * A Replicate prediction. It never says what the run cost: Riff works that out from `metrics` and what the run made
 * (`computedCharge`). A status Riff does not know reads `unknown`, with the provider's word kept. A run whose files are
 * already deleted (`data_removed`, or no output after success) is marked `outputGone`.
 */
export function parsePrediction(body: unknown): Prediction | null {
  const row = rec(body);
  if (!row) return null;
  const id = str(row.id);
  if (!id) return null;
  const statusRaw = str(row.status).toLowerCase();
  const status: PredictionStatus = KNOWN_STATUSES.has(statusRaw)
    ? (statusRaw as PredictionStatus)
    : statusRaw === "cancelled"
      ? "canceled"
      : statusRaw
        ? "unknown"
        : "processing";
  const urls = rec(row.urls);
  const error = typeof row.error === "string" && row.error.length > 0 ? row.error : null;
  const output = row.output ?? null;
  return {
    id,
    status,
    output,
    error,
    costUsd: null,
    urls: { get: str(urls?.get) || null, cancel: str(urls?.cancel) || null, result: str(urls?.result) || null },
    ...(status === "unknown" ? { rawStatus: statusRaw.slice(0, 40) } : {}),
    metrics: parseMetrics(row.metrics),
    ...(row.data_removed === true || (status === "succeeded" && output === null) ? { outputGone: true } : {}),
  };
}

const TEXT_KEYS = ["output", "text", "content", "message", "response"] as const;
const MEDIA_KEYS = new Set([
  "video",
  "video_url",
  "images",
  "image",
  "image_url",
  "image_urls",
  "vocals",
  "target",
  "audio",
  "audio_url",
]);
const DEFERRED_MEDIA = new Set([
  "residual",
  "raw_depths",
  "boundingbox_frames_zip",
  "drums",
  "bass",
  "other",
  "guitar",
  "piano",
]);

function afterThink(text: string): string {
  const close = text.lastIndexOf("</think>");
  return close >= 0 ? text.slice(close + "</think>".length) : text;
}

/** Join live text iterators (Gemini/DeepSeek/Claude Output is string[]) before JSON parse. */
export function predictionText(output: unknown): string {
  if (typeof output === "string") return afterThink(output);
  if (Array.isArray(output)) {
    const parts: string[] = [];
    for (const item of output) {
      if (typeof item === "string") parts.push(item);
      else {
        const inner = predictionText(item);
        if (inner) parts.push(inner);
      }
    }
    return afterThink(parts.join(""));
  }
  const row = rec(output);
  if (row) {
    if ("identity" in row || "shots" in row || "tags" in row) return JSON.stringify(output);
    for (const key of TEXT_KEYS) {
      if (!(key in row)) continue;
      const inner = predictionText(row[key]);
      if (inner) return inner;
    }
  }
  if (output === null || output === undefined) return "";
  return JSON.stringify(output);
}

export function outputUrls(output: unknown): string[] {
  const preferred: string[] = [];
  const rest: string[] = [];
  const seen = new Set<string>();
  const add = (value: unknown, slot: "preferred" | "rest") => {
    if (typeof value !== "string" || !/^https?:\/\//i.test(value) || seen.has(value)) return;
    seen.add(value);
    (slot === "preferred" ? preferred : rest).push(value);
  };
  const walk = (value: unknown, key: string | null) => {
    if (value === null || value === undefined) return;
    const prefer = key !== null && MEDIA_KEYS.has(key);
    const defer = key !== null && DEFERRED_MEDIA.has(key);
    if (typeof value === "string") {
      add(value, prefer && !defer ? "preferred" : "rest");
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, key);
      return;
    }
    const row = rec(value);
    if (!row) return;
    if (typeof row.url === "string") add(row.url, prefer && !defer ? "preferred" : "rest");
    else if (typeof row.href === "string") add(row.href, prefer && !defer ? "preferred" : "rest");
    for (const [child, inner] of Object.entries(row)) {
      if (child === "url" || child === "href") continue;
      walk(inner, child);
    }
  };
  walk(output, null);
  return preferred.length > 0 ? preferred.concat(rest) : rest;
}

export function pathFromAbsolute(url: string, base: string): string | null {
  if (url.startsWith(base)) return url.slice(base.length) || "/";
  try {
    const u = new URL(url);
    const b = new URL(base);
    if (u.origin === b.origin && u.pathname.startsWith(b.pathname.replace(/\/$/, ""))) {
      return `${u.pathname.replace(b.pathname.replace(/\/$/, ""), "")}${u.search}`;
    }
  } catch {
    return null;
  }
  return null;
}
