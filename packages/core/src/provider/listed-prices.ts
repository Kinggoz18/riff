import { REPLICATE_PAGE_RATES, REPLICATE_PAGE_TIERS } from "./replicate/page-rates.js";
import type { PageTierRow } from "./replicate/page.js";

/**
 * Replicate lists no cost field on its model or prediction objects, so its listed prices are kept here.
 * What a model's public page lists is read into `replicate/page-rates.ts` by scripts/replicate-model-pages.mjs and needs no
 * entry here. An entry here is only for a judgement the page cannot make (a typical look for a model billed by the token, a
 * price for a mode the page names differently), and wins for any key it gives. Where a page lists a range, the top of the
 * range is used so an estimate never under-reports. Keys follow the tariff names `listedRateFromRaw` already reads.
 */
export const REPLICATE_LISTED_RATES: Record<string, Record<string, string>> = {
  "alibaba/qwen-image-3": { usd_per_image: "0.03" },
  "bytedance/seedream-4.5": { usd_per_image: "0.04" },
  "bytedance/seedance-2.0-fast": { usd_per_second_480p: "0.08", usd_per_second_720p: "0.17" },
  "bytedance/seedance-2.0": { usd_per_second_480p: "0.10", usd_per_second_720p: "0.22", usd_per_second_1080p: "0.55", usd_per_second_4k: "1.25" },
  // https://replicate.com/kwaivgi/kling-v3-omni-video fetched 2026-11-11: standard is 720p, pro (the default mode) 1080p, each
  // dearer with sound. With no resolution named, the default mode's price is used so an estimate never under-reports.
  "kwaivgi/kling-v3-omni-video": { usd_per_second: "0.224", usd_per_second_audio: "0.28", usd_per_second_720p: "0.168", usd_per_second_720p_audio: "0.224", usd_per_second_1080p: "0.224", usd_per_second_1080p_audio: "0.28", usd_per_second_4k: "0.42" },
  // https://replicate.com/kwaivgi/kling-v4.0 and its readme, fetched 2026-12-10: $0.157 (720p) or $0.235 (1080p) for each second
  // made with no clip sent. With a clip sent (an edit, or reference clips) it is $0.094 or $0.141 a second, and the seconds billed
  // are the output's plus the longer of the clips sent and the output. The clips sent are priced again at the clip rate, which
  // covers that whenever they are at least a third as long as the output, as an edit's clip always is.
  "kwaivgi/kling-v4.0": { usd_per_second_720p: "0.157", usd_per_second_1080p: "0.235", usd_per_input_second_720p: "0.094", usd_per_input_second_1080p: "0.141" },
  "google/veo-3.1": { usd_per_second: "0.20", usd_per_second_audio: "0.40" },
  // https://replicate.com/google/gemini-3-pro fetched 2026-12-10: $2 per million input tokens and $12 per million output tokens
  // up to 200,000 input tokens, $4 and $18 above. A plan or a check sends far fewer than 200,000, so its price is the lower
  // tier's; the page reader would keep the higher one.
  "google/gemini-3-pro": { usd_per_million_input_tokens: "2", usd_per_million_output_tokens: "12" },
  // https://replicate.com/kwaivgi/kling-v4-flash and its readme, fetched 2026-12-10: $0.094 for each second made with no clip
  // sent, $0.063 with one, at 720p, the only size it makes, so the price holds whatever size a request names. It bills clips as
  // Kling 4.0 does, so the clips sent are priced again at the clip rate.
  "kwaivgi/kling-v4-flash": { usd_per_second: "0.094", usd_per_input_second: "0.063" },
  // https://replicate.com/bytedance/video-upscaler fetched 2026-12-10: by processing type, size and frame rate. Riff sends no
  // processing type or frame rate, so the model's defaults apply: standard, 60 frames a second (the band above 30).
  "bytedance/video-upscaler": { usd_per_second_720p: "0.006887", usd_per_second_1080p: "0.013773", usd_per_second_2k: "0.027548", usd_per_second_4k: "0.055097" },
};

/**
 * A Replicate model's rates: what its public page lists (`REPLICATE_PAGE_RATES`, read by
 * scripts/replicate-model-pages.mjs), then the hand-kept entries above, which win for any key they give.
 */
export function replicateListedRates(id: string): Record<string, string> {
  return { ...(REPLICATE_PAGE_RATES[id] ?? {}), ...(REPLICATE_LISTED_RATES[id] ?? {}) };
}

/**
 * A Replicate model's page tiers, each price for one unit of what Replicate counts, for `costFromMetrics`: what a finished
 * prediction cost from the units its `metrics` report. Empty for a model billed by GPU time (its cost is `costFromGpuTime`).
 */
export function replicatePageTiers(id: string): PageTierRow[] {
  return REPLICATE_PAGE_TIERS[id] ?? [];
}

/**
 * Fal endpoints whose price list entry Riff cannot turn into a rate (a unit it does not read, a fee for each request,
 * a minimum length), from each endpoint's own public page. Fal's price list still wins for any key it gives.
 */
export const FAL_LISTED_RATES: Record<string, Record<string, string>> = {
  // https://fal.ai/models/fal-ai/kling-video/o3/standard/reference-to-video fetched 2026-11-12.
  "fal-ai/kling-video/o3/standard/reference-to-video": { usd_per_second: "0.084", usd_per_second_audio: "0.112" },
  // https://fal.ai/models/fal-ai/kling-video/o3/pro/reference-to-video fetched 2026-11-12.
  "fal-ai/kling-video/o3/pro/reference-to-video": { usd_per_second: "0.112", usd_per_second_audio: "0.14" },
  // https://fal.ai/models/minimax/h3-max/3d-to-video fetched 2026-11-12: by resolution, plus $0.50 for each request, and
  // at least 5 seconds billed.
  "minimax/h3-max/3d-to-video": { usd_per_second_480p: "0.05", usd_per_second_768p: "0.08", usd_per_second_1080p: "0.16", usd_per_request: "0.50", min_billed_seconds: "5" },
  // https://fal.ai/models/fal-ai/stable-audio-25/text-to-audio fetched 2026-11-12: $0.20 for each piece, whatever its length.
  "fal-ai/stable-audio-25/text-to-audio": { usd_per_run: "0.20" },
  // https://fal.ai/models/fal-ai/elevenlabs/music fetched 2026-11-12: $0.60 for each minute of output, in whole minutes.
  "fal-ai/elevenlabs/music": { usd_per_second: "0.01", billed_step_seconds: "60" },
  // https://fal.ai/models/mirelo-ai/sfx2.0/video-to-audio fetched 2026-12-07: $0.015 for each second of sound, for each sample
  // (the page also shows a lower introductory price for a time). Riff asks for one sample. The listed price is kept, so an
  // estimate never under-reports.
  "mirelo-ai/sfx2.0/video-to-audio": { usd_per_second: "0.015" },
  // https://fal.ai/models/fal-ai/elevenlabs/tts/turbo-v2.5 fetched 2026-12-08: $0.05 for each 1,000 characters.
  "fal-ai/elevenlabs/tts/turbo-v2.5": { usd_per_character: "0.00005" },
  // https://fal.ai/models/fal-ai/sync-lipsync/v2 fetched 2026-11-12: $3 for each minute of video.
  "fal-ai/sync-lipsync/v2": { usd_per_second: "0.05" },
  // https://fal.ai/models/fal-ai/sam-3/video fetched 2026-11-16: $0.005 for each 16 frames of the clip sent. The estimate does
  // not know a clip's frame rate, so this is the rate at 30 frames a second: an upper bound for the usual 24 to 30.
  "fal-ai/sam-3/video": { usd_per_second: "0.0094" },
  // https://fal.ai/models/fal-ai/sam-3/video-rle fetched 2026-11-18: "$0.005 per 16 frames of video". The same bound.
  "fal-ai/sam-3/video-rle": { usd_per_second: "0.0094" },
  // https://fal.ai/models/fal-ai/sam-3-1/video fetched 2026-11-18: "$0.01 per 16 frames of video input". At 30 frames a
  // second: 30 / 16 x $0.01 = $0.01875 for each second of the clip sent.
  "fal-ai/sam-3-1/video": { usd_per_second: "0.01875" },
  // https://fal.ai/models/fal-ai/sam-audio/separate fetched 2026-11-16: $0.05 for each 30 seconds of sound returned, in whole
  // blocks. An extra reranking candidate costs more; Riff asks for none.
  // https://fal.ai/models/fal-ai/kling-video/o3/standard/video-to-video/edit fetched 2026-11-17: "$0.126" for every second of
  // video generated. .../o3/pro/video-to-video/edit, the same day: "$0.168". Neither page names a price with or without sound.
  "fal-ai/kling-video/o3/standard/video-to-video/edit": { usd_per_second: "0.126" },
  "fal-ai/kling-video/o3/pro/video-to-video/edit": { usd_per_second: "0.168" },
  // https://fal.ai/models/minimax/h3-max/recast fetched 2026-11-18: "$0.085 per second of output video at 768p or $0.17 per
  // second at 1080p (5 s minimum), plus $0.022 per 1,000 input video tokens after the first 4,096 free. One second of input
  // video is about 6,750 tokens": 6,750 x $0.022 / 1,000 = $0.1485 for each second sent. The free tokens (about 9 cents) are
  // not taken off, so the figure is slightly high. "Each recast shot counts as at least 2.5 s" is not modelled.
  "minimax/h3-max/recast": { usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17", min_billed_seconds: "5", usd_per_input_second: "0.1485" },
  "fal-ai/sam-audio/separate": { usd_per_second: "0.001667", billed_step_seconds: "30" },
};

/** A fal endpoint's rates: the named source's, then whatever fal's own price list gives for it. */
export function falListedRates(endpointId: string, listed: Record<string, string> = {}): Record<string, string> {
  return { ...(FAL_LISTED_RATES[endpointId] ?? {}), ...listed };
}

export type FalPrice = { endpointId: string; unitPrice: number; unit: string; currency: string };

/** Fal price list (`FAL_PRICES`): `{ prices: [{ endpoint_id, unit_price, unit, currency }], next_cursor }`. */
export function parseFalPriceList(body: unknown): { prices: FalPrice[]; next: string | null } {
  const row = body && typeof body === "object" ? (body as Record<string, unknown>) : null;
  const raw = row && Array.isArray(row.prices) ? row.prices : [];
  const prices: FalPrice[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    if (typeof p.endpoint_id !== "string" || typeof p.unit !== "string") continue;
    if (typeof p.unit_price !== "number" || !Number.isFinite(p.unit_price) || p.unit_price < 0) continue;
    prices.push({ endpointId: p.endpoint_id, unitPrice: p.unit_price, unit: p.unit, currency: typeof p.currency === "string" ? p.currency : "USD" });
  }
  return { prices, next: row && typeof row.next_cursor === "string" && row.next_cursor ? row.next_cursor : null };
}

/** Turn a Fal price into a tariff key; units that cannot become seconds, images or runs stay unpriced. */
export function falTariff(price: FalPrice): Record<string, string> {
  if (price.currency.toUpperCase() !== "USD") return {};
  const unit = price.unit.toLowerCase();
  // A price for a number of characters ("1000 characters", "1k characters") is a price for one character.
  const characters = /^(?:(\d[\d,]*)\s*(k)?\s*)?characters?$/.exec(unit.trim());
  if (characters) return { usd_per_character: String(price.unitPrice / ((characters[1] ? Number(characters[1].replace(/,/g, "")) : 1) * (characters[2] ? 1000 : 1))) };
  if (/pixel|token|character|gpu|hour|step/.test(unit)) return {};
  if (/minute/.test(unit)) return { usd_per_second: String(price.unitPrice / 60) };
  if (/second/.test(unit)) return { usd_per_second: String(price.unitPrice) };
  if (/image/.test(unit)) return { usd_per_image: String(price.unitPrice) };
  if (/video|run|request|generation|call/.test(unit)) return { usd_per_run: String(price.unitPrice) };
  return {};
}
