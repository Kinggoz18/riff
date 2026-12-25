import { FAL_PAGE_RATES } from "./fal/page-rates.js";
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
  // https://replicate.com/openai/gpt-image-2.6-sunburst fetched 2026-12-25: by quality, $0.05 low, $0.09 medium, $0.128 high,
  // $0.25 extra high or left to the model, $0.50 max. Riff asks for high (`buildImageInput`), so its price is the one held.
  "openai/gpt-image-2.6-sunburst": { usd_per_image: "0.128" },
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
  // https://fal.ai/models/google/nano-banana-2.1/edit fetched 2026-12-10: billed by the tokens a request uses ($1.764 per 1M in,
  // $8.823 out for text and thinking, $35.294 out for the picture). The page's own table for one picture edited from two 1K
  // pictures: $0.044 at 1K, $0.063 at 2K, $0.138 at 4K. A call here is priced at an upper bound of a typical one: that row, plus
  // twelve more pictures sent at about $0.002 each (the page: each picture sent is about 1,120 tokens) and 1,500 thinking tokens
  // at the default level (about $0.013), rounded up. The bare key is the top, for a call that names no size.
  "google/nano-banana-2.1/edit": { usd_per_image: "0.18", usd_per_image_1k: "0.09", usd_per_image_2k: "0.11", usd_per_image_4k: "0.18" },
  // https://fal.ai/models/fal-ai/nano-banana-pro/edit fetched 2026-12-10: "$0.15 per image", and 4K outputs are charged at double
  // the standard rate.
  "fal-ai/nano-banana-pro/edit": { usd_per_image: "0.30", usd_per_image_1k: "0.15", usd_per_image_2k: "0.15", usd_per_image_4k: "0.30" },
  // https://fal.ai/models/openai/gpt-image-2 fetched 2026-12-11: billed by tokens; the page's table at the default (high)
  // quality: 1024 x 768 $0.145, 1024 x 1024 $0.211, 1024 x 1536 $0.165, 1920 x 1080 $0.158, 2560 x 1440 $0.222, 3840 x 2160
  // $0.401. Riff sends a width and height at one of its sizes (720p HD, 1080p Full HD, 1440p 2K, 2160p 4K, by long edge), so
  // each size is held at the most a frame of that size can cost: the wide rows rise about $0.039 a megapixel from $0.076,
  // and a square frame costs about $0.094 more than that line (the 1024 x 1024 row), so a size's top is its square frame
  // (1280², 1920², 2560², and at 4K the 8,294,400 pixels the schema allows) on that line plus $0.094, rounded up. The bare
  // key is the top, for a call that names no size.
  "openai/gpt-image-2": { usd_per_image: "0.50", usd_per_image_720p: "0.24", usd_per_image_1080p: "0.32", usd_per_image_1440p: "0.43", usd_per_image_2160p: "0.50" },
  // https://fal.ai/models/openai/gpt-image-2/edit fetched 2026-12-10: the same table with one picture sent ($0.006 more at
  // 1024 x 768). Each further picture sent adds about $0.008 (the edit row less the text row at 1024 x 1024), up to the 16 the
  // schema takes: each size above plus $0.006 + 15 x $0.008, rounded up.
  "openai/gpt-image-2/edit": { usd_per_image: "0.63", usd_per_image_720p: "0.37", usd_per_image_1080p: "0.45", usd_per_image_1440p: "0.56", usd_per_image_2160p: "0.63" },
  // https://fal.ai/models/google/nano-banana-3 and .../edit fetched 2026-12-25: billed by the token at Nano Banana 2.1's rates
  // ($1.764 per 1M in, $8.823 out for text and thinking, $35.294 out for the picture). A picture is 1,120 tokens at 1K, and by
  // the steps of its price elsewhere 1,680 at 2K, 3,780 at 4K and 11,340 at 8K: $0.040, $0.059, $0.133 and $0.400. Each size is
  // held at that plus 1,500 thinking tokens (about $0.013), and an edit at fourteen pictures sent more (about $0.002 each),
  // rounded up. The bare key is the top, for a call that names no size.
  "google/nano-banana-3": { usd_per_image: "0.42", usd_per_image_1k: "0.06", usd_per_image_2k: "0.08", usd_per_image_4k: "0.15", usd_per_image_8k: "0.42" },
  "google/nano-banana-3/edit": { usd_per_image: "0.45", usd_per_image_1k: "0.09", usd_per_image_2k: "0.11", usd_per_image_4k: "0.18", usd_per_image_8k: "0.45" },
  // https://fal.ai/models/openai/gpt-image-2.6/sunburst/edit fetched 2026-12-25: billed by the token; the page's table at the
  // default (high) quality: 1024 x 1024 $0.053, 1536 x 1536 $0.075, 2048 x 2048 $0.107, 2880 x 2880 $0.178, the wide rows less.
  // Each size is held at its square frame (1280, 1920, 2560 and 2880 on a side), plus $0.03 for the planning it reports as
  // text (3,000 tokens) and the prompt, rounded up; an edit adds the 16 pictures the schema takes at about $0.008 each.
  "openai/gpt-image-2.6/sunburst/text-to-image": { usd_per_image: "0.22", usd_per_image_720p: "0.11", usd_per_image_1080p: "0.14", usd_per_image_1440p: "0.19", usd_per_image_2160p: "0.22" },
  "openai/gpt-image-2.6/sunburst/edit": { usd_per_image: "0.35", usd_per_image_720p: "0.24", usd_per_image_1080p: "0.27", usd_per_image_1440p: "0.32", usd_per_image_2160p: "0.35" },
  // https://fal.ai/models/bytedance/seedance-2.0/reference-to-video fetched 2026-12-10: $0.014 per 1,000 video tokens, tokens being
  // height x width x (seconds sent + seconds made) x 24 / 1024 (the fast page's formula), $0.008 per 1,000 at 4K. A second made:
  // 480p (854 x 480) $0.1345, 720p $0.3024, 1080p $0.6804, 4K $1.5552. A second of clip sent is billed with the output at the
  // lower rate for video references ($0.0086016 per 1,000; $0.0048 at 4K); the output keeps the full rate, so this over-reports.
  "bytedance/seedance-2.0/reference-to-video": {
    usd_per_second_480p: "0.1345", usd_per_second_720p: "0.3024", usd_per_second_1080p: "0.6804", usd_per_second_4k: "1.5552",
    usd_per_input_second_480p: "0.0827", usd_per_input_second_720p: "0.1858", usd_per_input_second_1080p: "0.418", usd_per_input_second_4k: "0.9332",
  },
  // https://fal.ai/models/bytedance/seedance-2.0/fast/reference-to-video fetched 2026-12-10: $0.0112 per 1,000 tokens by the same
  // formula ($0.2419 a second at 720p, as the page says), so $0.1076 at 480p; with clips sent the price is multiplied by 0.6.
  "bytedance/seedance-2.0/fast/reference-to-video": { usd_per_second_480p: "0.1076", usd_per_second_720p: "0.2419", usd_per_input_second_480p: "0.0646", usd_per_input_second_720p: "0.14515" },
  // https://fal.ai/models/bytedance/seedance-2.6/reference-to-video and .../flash/reference-to-video fetched 2026-12-25: by the
  // token, as 2.0 is (height x width x seconds x 24 / 1024). Seedance 2.6 per 1,000: $0.0234 at 720p, $0.0256 at 1080p, $0.0104
  // at 4K, and with a clip sent $0.0140, $0.0154, $0.0064. Flash: $0.0094 and $0.0084, with a clip $0.0056 and $0.0050.
  "bytedance/seedance-2.6/reference-to-video": { usd_per_second_720p: "0.5054", usd_per_second_1080p: "1.2442", usd_per_second_4k: "2.0218", usd_per_input_second_720p: "0.3024", usd_per_input_second_1080p: "0.7484", usd_per_input_second_4k: "1.2442" },
  "bytedance/seedance-2.6/image-to-video": { usd_per_second_720p: "0.5054", usd_per_second_1080p: "1.2442", usd_per_second_4k: "2.0218", usd_per_input_second_720p: "0.3024", usd_per_input_second_1080p: "0.7484", usd_per_input_second_4k: "1.2442" },
  "bytedance/seedance-2.6/text-to-video": { usd_per_second_720p: "0.5054", usd_per_second_1080p: "1.2442", usd_per_second_4k: "2.0218", usd_per_input_second_720p: "0.3024", usd_per_input_second_1080p: "0.7484", usd_per_input_second_4k: "1.2442" },
  "bytedance/seedance-2.6/flash/reference-to-video": { usd_per_second_720p: "0.2030", usd_per_second_1080p: "0.4082", usd_per_input_second_720p: "0.1210", usd_per_input_second_1080p: "0.2430" },
  "bytedance/seedance-2.6/flash/image-to-video": { usd_per_second_720p: "0.2030", usd_per_second_1080p: "0.4082", usd_per_input_second_720p: "0.1210", usd_per_input_second_1080p: "0.2430" },
  "bytedance/seedance-2.6/flash/text-to-video": { usd_per_second_720p: "0.2030", usd_per_second_1080p: "0.4082", usd_per_input_second_720p: "0.1210", usd_per_input_second_1080p: "0.2430" },
  // https://fal.ai/models/kling/v4/reference-to-video fetched 2026-12-25: $0.157 (720p), $0.235 (1080p) or $0.549 (4K) for each
  // second made with no clip sent. With one it is $0.094, $0.141 or $0.329 a billed second, counted as on Replicate above.
  "kling/v4/reference-to-video": {
    usd_per_second_720p: "0.157", usd_per_second_1080p: "0.235", usd_per_second_4k: "0.549",
    usd_per_input_second_720p: "0.094", usd_per_input_second_1080p: "0.141", usd_per_input_second_4k: "0.329",
  },
  // https://fal.ai/models/pixverse/v7/reference-to-video fetched 2026-12-25: each second made, and each second of a clip sent.
  "pixverse/v7/reference-to-video": {
    usd_per_second_480p: "0.03552", usd_per_second_720p: "0.07104", usd_per_second_1080p: "0.14208", usd_per_second_2k: "0.2664",
    usd_per_input_second_480p: "0.03552", usd_per_input_second_720p: "0.07104", usd_per_input_second_1080p: "0.14208", usd_per_input_second_2k: "0.2664",
  },
  // https://fal.ai/models/alibaba/happy-wan/reference-to-video fetched 2026-12-25: each second made, and each second of a clip
  // sent, at the size made. A lower price for a time is not used, so an estimate never under-reports.
  "alibaba/happy-wan/reference-to-video": {
    usd_per_second_480p: "0.05", usd_per_second_720p: "0.10", usd_per_second_1080p: "0.20",
    usd_per_input_second_480p: "0.05", usd_per_input_second_720p: "0.10", usd_per_input_second_1080p: "0.20",
  },
  // https://fal.ai/models/luma/agent/ray/v3.2/video-to-video fetched 2026-12-10: $1.44 for 10 s at 540p, $2.16 at 720p, $4.32 at
  // 1080p (5 s is half). HDR, which Riff does not ask for, costs more.
  "luma/agent/ray/v3.2/video-to-video": { usd_per_second_540p: "0.144", usd_per_second_720p: "0.216", usd_per_second_1080p: "0.432" },
  // https://fal.ai/models/topaz/upscale/video/generative fetched 2026-12-10: at 30 fps, 10 seconds costs $1.20 up to 1080p or
  // $2.60 at 4K with the quality models (the default, Starlight Precise 2.6, is one); 60 fps doubles it.
  "topaz/upscale/video/generative": { usd_per_second_720p: "0.12", usd_per_second_1080p: "0.12", usd_per_second_4k: "0.26" },
};

/**
 * A fal endpoint's rates: what its public page lists (`FAL_PAGE_RATES`, read by scripts/fal-model-pages.mjs), then the
 * hand-kept entries above, then whatever fal's own price list gives for it. Each later source wins for any key it gives.
 */
export function falListedRates(endpointId: string, listed: Record<string, string> = {}): Record<string, string> {
  return { ...(FAL_PAGE_RATES[endpointId] ?? {}), ...(FAL_LISTED_RATES[endpointId] ?? {}), ...listed };
}

/** Whether a model's rates hold a price in dollars, of any kind (`usd_per_…`). */
export function hasListedPrice(rates: Record<string, string> | null | undefined): boolean {
  return Object.entries(rates ?? {}).some(([key, value]) => key.startsWith("usd_") && Number(value) > 0);
}

/**
 * A fal endpoint's rates for a call. What Riff recorded from the model's page (and the hand-kept table) stands when it lists a
 * price, so a call never depends on fal's price list answering and never asks it for a model already priced; fal's price list
 * fills in only a model with no recorded price. `live` is that list's entry, where it was read.
 */
export function falCallRates(endpointId: string, live?: Record<string, string>): Record<string, string> {
  const recorded = falListedRates(endpointId);
  return hasListedPrice(recorded) ? recorded : falListedRates(endpointId, live);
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
