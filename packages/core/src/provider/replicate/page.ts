import { refuseLiveFetch } from "../live-mode.js";
import { capabilitiesFromSchema, inputProps, resolutionPixels, type OpenApiSchema } from "../schema.js";

/**
 * Reads what a public Replicate model page carries and its API does not.
 *
 * The model API (`GET /v1/models/{owner}/{name}`) has no cost field and, for some models, no schema. The model page at
 * `https://replicate.com/{owner}/{name}` embeds both as JSON inside `<script id="react-component-props-…"
 * type="application/json">` blocks: the same data the page's form and price sections draw from. Two blocks matter:
 *   - the one with `billingConfig`, `price`, `p50price` and `hardware` (what a run costs and what it runs on);
 *   - the one with `schema` (the full OpenAPI document, the form's inputs and output) and `modelStatus`.
 */

export type PageTier = {
  /** What selects this tier: resolution, audio, or a named variant. */
  criteria: { title: string; value: string }[];
  prices: { metric: string; unit: string; usd: number }[];
};

export type PageModel = {
  id: string;
  versionId: string | null;
  official: boolean;
  /** "online" runs at once; "offline" is cold and may wait to start. Null when the page does not say. */
  status: string | null;
  hardware: string | null;
  /** What the hardware bills for each second it runs, when the page lists no other price. */
  hardwareUsdPerSecond: number | null;
  /** The page's typical run ("p50"), in dollars. Null when the page lists none. */
  typicalRunUsd: number | null;
  tiers: PageTier[];
  /** The page's own words on how the model is billed, as plain text (a table of prices for a unit it does not name). */
  billingNote: string | null;
  /** The tiers as Riff's tariff keys (see `rates.ts`); empty when the page lists nothing Riff can read. */
  rates: Record<string, string>;
  schema: OpenApiSchema | null;
};

/**
 * Tariff keys the page reader writes beside the price for each second, image or run that the estimator reads.
 * - `usd_per_gpu_second`: what the hardware of a model billed by GPU time costs for each second it runs. A run's real cost is
 *   this times the prediction's `metrics.predict_time`. It is never a price for a second of output video or sound.
 * - `usd_per_million_pixels`: a price for each million pixels of output video, counted over every frame (width x height x frames).
 * - `usd_per_megapixel_second`: a price for each megapixel of output frame size, for each second of output video.
 * - `pixel_rate_fps` and `pixel_rate_height`: the output frame rate and the largest output height the model's schema lists, so a
 *   pixel price can be estimated for a request that names none. Not prices.
 * - `usd_per_second_{size}_{n}fps`: a price for each second at one size and frame rate, where a page lists one; the bare
 *   `usd_per_second_{size}` is the top of them. For working out a run's real cost, not for an estimate.
 * - `usd_per_character`: a price for each character of text read (a voice).
 */
export const GPU_SECOND_KEY = "usd_per_gpu_second";
export const PIXEL_KEY = "usd_per_million_pixels";
export const MEGAPIXEL_SECOND_KEY = "usd_per_megapixel_second";
export const PIXEL_FPS_KEY = "pixel_rate_fps";
export const PIXEL_HEIGHT_KEY = "pixel_rate_height";

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/** "$0.10" or "$3" to dollars; null for anything else. */
export function parseUsd(text: unknown): number | null {
  if (typeof text !== "string") return null;
  const m = /\$\s*([0-9]+(?:\.[0-9]+)?)/.exec(text);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function propsBlocks(html: string): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  const re = /<script id="react-component-props-[^"]*" type="application\/json">([\s\S]*?)<\/script>/g;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    try {
      const row = rec(JSON.parse(m[1]!));
      if (row) out.push(row);
    } catch {
      /* A block that is not JSON is not one of ours. */
    }
  }
  return out;
}

/** A criterion's value as text: a range of numbers (`[null, 30]`) becomes "low,high", with an open end left empty. */
function criterionValue(value: unknown): string {
  if (Array.isArray(value)) return value.map((v) => (v === null || v === undefined ? "" : String(v))).join(",");
  return String(value);
}

function tiersOf(billing: unknown): PageTier[] {
  const raw = rec(billing)?.current_tiers;
  if (!Array.isArray(raw)) return [];
  const tiers: PageTier[] = [];
  for (const item of raw) {
    const row = rec(item);
    if (!row) continue;
    const criteria = (Array.isArray(row.criteria) ? row.criteria : []).flatMap((c) => {
      const r = rec(c);
      return r && typeof r.title === "string" ? [{ title: r.title, value: criterionValue(r.value) }] : [];
    });
    const prices = (Array.isArray(row.prices) ? row.prices : []).flatMap((p) => {
      const r = rec(p);
      const usd = parseUsd(r?.price);
      return r && typeof r.metric === "string" && usd !== null ? [{ metric: r.metric, unit: String(r.title ?? ""), usd }] : [];
    });
    if (prices.length) tiers.push({ criteria, prices });
  }
  return tiers;
}

/** The billing description a page shows beside its tiers, as plain text. Null when it has none. */
function noteOf(billing: unknown): string | null {
  const html = rec(billing)?.current_description;
  if (typeof html !== "string" || !html.trim()) return null;
  const text = html
    .replace(/<\/(?:td|th)>/gi, " | ")
    .replace(/<\/(?:tr|p|li)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&gt;/g, ">").replace(/&lt;/g, "<").replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"')
    .split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
  return text || null;
}

const RESOLUTION = /^(?:[0-9]{3,4}p|[1-8]k)$/i;

function tierSelectors(tier: PageTier): { resolution: string | null; audio: boolean | null } {
  let resolution: string | null = null;
  let audio: boolean | null = null;
  for (const c of tier.criteria) {
    const value = c.value.toLowerCase();
    // A size can sit under any title ("model variant: 4k"). "fallback" is the price when no listed size applies.
    if (RESOLUTION.test(value)) resolution = value;
    else if (/audio/i.test(c.title)) audio = value === "true";
    else if (/^without[_ ]?audio$|^no[_ ]?audio$/.test(value)) audio = false;
    else if (/^with[_ ]?audio$/.test(value)) audio = true;
  }
  return { resolution, audio };
}

function money(n: number): string {
  return String(Number(n.toPrecision(10)));
}

/**
 * How many of a metric one listed price is for: "per thousand seconds" is for 1,000, "per million input tokens" for a million.
 * A unit that names neither is for one.
 */
export function unitsPerPrice(unit: string): number {
  if (/\bbillion\b/i.test(unit)) return 1e9;
  if (/\bmillion\b/i.test(unit)) return 1e6;
  if (/\bthousand\b/i.test(unit)) return 1e3;
  return 1;
}

/** The output frame rate a schema states: the default of its frame-rate field. Null when it states none. */
function schemaFps(schema: OpenApiSchema | null | undefined): number | null {
  const props = inputProps(schema);
  for (const name of ["fps", "frame_rate", "frames_per_second", "target_fps", "output_fps"]) {
    const value = props[name]?.default;
    if (typeof value === "number" && value > 0) return value;
  }
  return null;
}

/** The largest output height a schema lists (its resolution choices), in pixels. Null when it lists none. */
function schemaTopHeight(schema: OpenApiSchema | null | undefined): number | null {
  if (!schema) return null;
  const heights = capabilitiesFromSchema(schema).resolutions.map(resolutionPixels).filter((n) => n > 0);
  return heights.length ? Math.max(...heights) : null;
}

/**
 * Prices a page states only in its billing description, for a unit its tiers do not name ("per unit"):
 * - a table of sizes and frame rates, each "$0.093 per 5 seconds" (Topaz's video upscaler counts credits by output size and
 *   frame rate): a price for each second at each size, the top across frame rates, plus each frame rate's own;
 * - "billed at $0.01 per second of output audio": a price for each second.
 */
export function ratesFromNote(note: string | null | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  if (!note) return out;
  const put = (key: string, usd: number) => { if (!(key in out) || usd > out[key]!) out[key] = usd; };
  const row = /([0-9]{3,4}p|[1-8]k)\s*\/\s*([0-9]{2,3})\s*fps\s*\|?\s*\$\s*([0-9]+(?:\.[0-9]+)?)\s*per\s*([0-9]+(?:\.[0-9]+)?)?\s*seconds?\b/gi;
  for (let m = row.exec(note); m; m = row.exec(note)) {
    const size = m[1]!.toLowerCase();
    const perSecond = Number(m[3]) / Number(m[4] ?? 1);
    if (!Number.isFinite(perSecond) || perSecond <= 0) continue;
    put(`usd_per_second_${size}`, perSecond);
    put(`usd_per_second_${size}_${Number(m[2])}fps`, perSecond);
  }
  if (!Object.keys(out).length) {
    const flat = /\$\s*([0-9]+(?:\.[0-9]+)?)\s*per\s*second\s+of\s+(?:output\s+)?(?:audio|video|sound)/i.exec(note);
    if (flat) put("usd_per_second", Number(flat[1]));
  }
  return out;
}

/**
 * Turn the page's tiers into tariff keys. Where several tiers land on one key (a standard and a pro variant, input
 * video or not) the top price is kept, so an estimate never under-reports. A price per second keeps its resolution and
 * audio in the key, and a bare key only where a tier names no resolution. A price per image or per video also gets a
 * bare key at the top of its range, written first, because a call with no size named takes the first key.
 * `more` carries what the rest of the page says: its billing description (for a unit the tiers do not name), the hardware's
 * price for each second (a model billed by GPU time) and the schema (the frame rate and sizes a pixel price is estimated at).
 */
export function ratesFromTiers(
  tiers: PageTier[],
  typicalRunUsd: number | null,
  hardwareBilled: boolean,
  more: { note?: string | null; hardwareUsdPerSecond?: number | null; schema?: OpenApiSchema | null } = {},
): Record<string, string> {
  const best = new Map<string, number>();
  const put = (key: string, usd: number) => { if (!best.has(key) || usd > best.get(key)!) best.set(key, usd); };
  const per = (unit: string, usd: number) => usd / unitsPerPrice(unit);
  let pixels = false;
  for (const tier of tiers) {
    const { resolution, audio } = tierSelectors(tier);
    const size = resolution ? `_${resolution}` : "";
    for (const price of tier.prices) {
      switch (price.metric) {
        case "video_output_duration_seconds":
        case "audio_output_duration_seconds":
          put(`usd_per_second${size}${audio ? "_audio" : ""}`, per(price.unit, price.usd));
          break;
        case "image_output_count":
          put("usd_per_image", per(price.unit, price.usd));
          if (resolution) put(`usd_per_image${size}`, per(price.unit, price.usd));
          break;
        case "video_output_count":
          put("usd_per_video", price.usd);
          break;
        case "audio_output_count":
          put("usd_per_run", price.usd);
          break;
        case "token_input_count":
          put("usd_per_million_input_tokens", per(price.unit, price.usd) * 1e6);
          break;
        case "token_output_count":
          put("usd_per_million_output_tokens", per(price.unit, price.usd) * 1e6);
          break;
        case "character_input_count":
          put("usd_per_character", per(price.unit, price.usd));
          break;
        case "video_output_total_pixel_count":
          put(PIXEL_KEY, per(price.unit, price.usd) * 1e6);
          pixels = true;
          break;
        case "video_output_megapixel_seconds":
          put(MEGAPIXEL_SECOND_KEY, per(price.unit, price.usd));
          pixels = true;
          break;
        case "unspecified_billing_metric":
          for (const [key, usd] of Object.entries(ratesFromNote(more.note))) put(key, usd);
          break;
        default:
          break;
      }
    }
  }
  if (pixels) {
    const fps = schemaFps(more.schema);
    const height = schemaTopHeight(more.schema);
    if (fps !== null) best.set(PIXEL_FPS_KEY, fps);
    if (height !== null) best.set(PIXEL_HEIGHT_KEY, height);
  }
  // Seconds of GPU time are not a rate for the output, so the page's typical run stands for one run of such a model, and the
  // hardware's own price for each second is kept under its own name for working out what a run really cost.
  if (hardwareBilled && !best.size && typicalRunUsd !== null) put("usd_per_run", typicalRunUsd);
  if (hardwareBilled && typeof more.hardwareUsdPerSecond === "number" && more.hardwareUsdPerSecond > 0) put(GPU_SECOND_KEY, more.hardwareUsdPerSecond);
  const bare = [...best].filter(([k]) => k === "usd_per_image" || k === "usd_per_video");
  const rest = [...best].filter(([k]) => k !== "usd_per_image" && k !== "usd_per_video");
  return Object.fromEntries([...bare, ...rest].map(([k, v]) => [k, money(v)]));
}

/** Parse a model page's HTML. Null when the page carries none of the data (not a model page, or the layout changed). */
export function parseModelPage(html: string, id: string): PageModel | null {
  const blocks = propsBlocks(html);
  const cost = blocks.find((b) => "billingConfig" in b && "model" in b);
  const form = blocks.find((b) => "schema" in b);
  if (!cost && !form) return null;
  const version = rec(cost?.version) ?? rec(form?.version);
  const model = rec(cost?.model) ?? rec(rec(version?._extras)?.model);
  const tiers = tiersOf(cost?.billingConfig);
  const billingNote = noteOf(cost?.billingConfig);
  const priceText = typeof cost?.price === "string" ? cost.price : "";
  const hardwareUsdPerSecond = /per second/i.test(priceText) ? parseUsd(priceText) : null;
  const typicalRunUsd = parseUsd(cost?.p50price);
  const schema = rec(form?.schema) as OpenApiSchema | null;
  const hardwareBilled = tiers.length === 0;
  return {
    id,
    versionId: typeof version?.id === "string" ? version.id : null,
    official: rec(model?._extras)?.is_official === true,
    status: typeof form?.modelStatus === "string" ? form.modelStatus : null,
    hardware: typeof cost?.hardware === "string" ? cost.hardware : null,
    hardwareUsdPerSecond,
    typicalRunUsd,
    tiers,
    billingNote,
    rates: ratesFromTiers(tiers, typicalRunUsd, hardwareBilled, { note: billingNote, hardwareUsdPerSecond, schema }),
    schema,
  };
}

/**
 * One page tier as Riff keeps it for working out what a prediction cost: what selects it (criterion title to value, a range of
 * numbers written "low,high" with an open end left empty) and its prices, each in dollars for ONE unit of the metric Replicate
 * counts (one second, one image, one token, one pixel, one unit).
 */
export type PageTierRow = { when: Record<string, string>; prices: Array<{ metric: string; usd: number }> };

/** The page's tiers in the shape `costFromMetrics` reads. */
export function tierRows(tiers: PageTier[]): PageTierRow[] {
  return tiers.map((tier) => ({
    when: Object.fromEntries(tier.criteria.map((c) => [c.title, c.value])),
    prices: tier.prices.map((p) => ({ metric: p.metric, usd: Number((p.usd / unitsPerPrice(p.unit)).toPrecision(10)) })),
  }));
}

/** The `metrics` field of a prediction that names what a tier's criterion selects on, where it is not the title itself. */
const CRITERION_METRIC: Record<string, string> = {
  "target resolution": "resolution_target",
  "model variant": "model_variant",
  "input token": "token_input_count",
  "with audio": "with_audio",
  "target frames per second": "fps_target",
};

function metricFor(title: string, metrics: Record<string, unknown>): unknown {
  const named = CRITERION_METRIC[title.toLowerCase()];
  if (named && named in metrics) return metrics[named];
  const snake = title.toLowerCase().replace(/[^a-z0-9]+/g, "_");
  return snake in metrics ? metrics[snake] : undefined;
}

/** Whether a criterion's value holds for what a prediction reported: true, false, or null when it reported nothing for it. */
function criterionHolds(value: string, reported: unknown): boolean | null {
  if (reported === undefined || reported === null) return null;
  const range = /^(-?[0-9.]*),(-?[0-9.]*)$/.exec(value);
  if (range && (range[1] || range[2])) {
    const n = Number(reported);
    if (!Number.isFinite(n)) return null;
    return (range[1] === "" || n >= Number(range[1])) && (range[2] === "" || n < Number(range[2]));
  }
  return String(reported).toLowerCase() === value.toLowerCase();
}

/**
 * What a prediction cost by its page's tiers and the units Replicate reported in its `metrics` (official models report the
 * units they bill: `image_output_count`, `video_output_duration_seconds`, `token_input_count`, with `resolution_target` and
 * `model_variant` naming the tier). The tier is the one every reported criterion matches; a criterion the metrics do not report
 * matches any tier, and where that leaves more than one, each metric takes its top price and the cost is marked not exact. A
 * tier whose size is "fallback" applies only when no tier names the reported size. Null when no tier matches, or a priced
 * metric is not reported (then the units must be measured, as on the stored file).
 */
export function costFromMetrics(rows: PageTierRow[], metrics: Record<string, unknown> | null | undefined): { usd: number; exact: boolean; lines: Array<{ metric: string; units: number; usdPerUnit: number }> } | null {
  if (!rows.length || !metrics) return null;
  const sized = new Set(rows.flatMap((row) => Object.entries(row.when).filter(([, v]) => v.toLowerCase() !== "fallback").map(([title, v]) => `${title.toLowerCase()}=${v.toLowerCase()}`)));
  const scored = rows.map((row) => {
    let unknown = 0;
    for (const [title, value] of Object.entries(row.when)) {
      const reported = metricFor(title, metrics);
      if (value.toLowerCase() === "fallback") {
        if (reported === undefined || reported === null) { unknown += 1; continue; }
        if (sized.has(`${title.toLowerCase()}=${String(reported).toLowerCase()}`)) return null;
        continue;
      }
      const holds = criterionHolds(value, reported);
      if (holds === false) return null;
      if (holds === null) unknown += 1;
    }
    return { row, unknown };
  }).filter((hit): hit is { row: PageTierRow; unknown: number } => hit !== null);
  if (!scored.length) return null;
  const fewest = Math.min(...scored.map((hit) => hit.unknown));
  const chosen = scored.filter((hit) => hit.unknown === fewest).map((hit) => hit.row);
  const top = new Map<string, number>();
  for (const row of chosen) for (const price of row.prices) top.set(price.metric, Math.max(top.get(price.metric) ?? 0, price.usd));
  const lines: Array<{ metric: string; units: number; usdPerUnit: number }> = [];
  for (const [metric, usdPerUnit] of top) {
    const units = Number(metrics[metric]);
    if (!Number.isFinite(units) || units < 0) return null;
    lines.push({ metric, units, usdPerUnit });
  }
  const distinct = new Set(chosen.map((row) => JSON.stringify(row.prices)));
  return { usd: Number(lines.reduce((sum, line) => sum + line.units * line.usdPerUnit, 0).toPrecision(10)), exact: distinct.size === 1, lines };
}

/** What a run of a model billed by GPU time cost: the seconds it ran (`metrics.predict_time`) times its hardware's price. */
export function costFromGpuTime(rates: Record<string, string>, metrics: Record<string, unknown> | null | undefined): number | null {
  const perSecond = Number(rates[GPU_SECOND_KEY]);
  const seconds = Number(metrics?.predict_time);
  if (!Number.isFinite(perSecond) || perSecond <= 0 || !Number.isFinite(seconds) || seconds < 0) return null;
  return Number((perSecond * seconds).toPrecision(10));
}

export const MODEL_PAGE_BASE = "https://replicate.com";

/** One GET of the public page. No key is sent. Null on any failure: a page is a fallback, never a reason to stop. */
export async function readModelPage(id: string, opts: { fetch: typeof fetch; timeoutMs: number; signal?: AbortSignal }): Promise<PageModel | null> {
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(id)) return null;
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  try {
    refuseLiveFetch(opts.fetch, `${MODEL_PAGE_BASE}/${id}`);
    const res = await opts.fetch(`${MODEL_PAGE_BASE}/${id}`, { method: "GET", headers: { Accept: "text/html" }, signal });
    if (!res.ok) return null;
    return parseModelPage(await res.text(), id);
  } catch {
    return null;
  }
}
