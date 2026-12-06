import { refuseLiveFetch } from "../live-mode.js";
import type { OpenApiSchema } from "../schema.js";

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
  /** The tiers as Riff's tariff keys (see `rates.ts`); empty when the page lists nothing Riff can read. */
  rates: Record<string, string>;
  schema: OpenApiSchema | null;
};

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

function tiersOf(billing: unknown): PageTier[] {
  const raw = rec(billing)?.current_tiers;
  if (!Array.isArray(raw)) return [];
  const tiers: PageTier[] = [];
  for (const item of raw) {
    const row = rec(item);
    if (!row) continue;
    const criteria = (Array.isArray(row.criteria) ? row.criteria : []).flatMap((c) => {
      const r = rec(c);
      return r && typeof r.title === "string" ? [{ title: r.title, value: String(r.value) }] : [];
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
 * Turn the page's tiers into tariff keys. Where several tiers land on one key (a standard and a pro variant, input
 * video or not) the top price is kept, so an estimate never under-reports. A price per second keeps its resolution and
 * audio in the key, and a bare key only where a tier names no resolution. A price per image or per video also gets a
 * bare key at the top of its range, written first, because a call with no size named takes the first key.
 */
export function ratesFromTiers(tiers: PageTier[], typicalRunUsd: number | null, hardwareBilled: boolean): Record<string, string> {
  const best = new Map<string, number>();
  const put = (key: string, usd: number) => { if (!best.has(key) || usd > best.get(key)!) best.set(key, usd); };
  const perThousand = (unit: string, usd: number) => (/thousand/i.test(unit) ? usd / 1000 : usd);
  for (const tier of tiers) {
    const { resolution, audio } = tierSelectors(tier);
    const size = resolution ? `_${resolution}` : "";
    for (const price of tier.prices) {
      switch (price.metric) {
        case "video_output_duration_seconds":
        case "audio_output_duration_seconds":
          put(`usd_per_second${size}${audio ? "_audio" : ""}`, perThousand(price.unit, price.usd));
          break;
        case "image_output_count":
          put("usd_per_image", perThousand(price.unit, price.usd));
          if (resolution) put(`usd_per_image${size}`, perThousand(price.unit, price.usd));
          break;
        case "video_output_count":
          put("usd_per_video", price.usd);
          break;
        case "audio_output_count":
          put("usd_per_run", price.usd);
          break;
        case "token_input_count":
          put("usd_per_million_input_tokens", /thousand/i.test(price.unit) ? price.usd * 1000 : price.usd);
          break;
        case "token_output_count":
          put("usd_per_million_output_tokens", /thousand/i.test(price.unit) ? price.usd * 1000 : price.usd);
          break;
        default:
          break;
      }
    }
  }
  // Seconds of GPU time are not a rate for the output, so the page's typical run stands for one run of such a model.
  if (hardwareBilled && !best.size && typicalRunUsd !== null) put("usd_per_run", typicalRunUsd);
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
    rates: ratesFromTiers(tiers, typicalRunUsd, hardwareBilled),
    schema,
  };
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
