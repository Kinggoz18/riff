import { usdToMicros } from "../money.js";
import type { MicroUsd } from "../types.js";
import type { CatalogModel } from "./models.js";
import { type ModelCapabilities } from "./schema.js";

export type VideoEstimateInput = {
  durationSec: number;
  resolution: string;
  mode: "text" | "image" | "reference" | "continuation";
  generateAudio: boolean;
  referenceImages: number;
};

function rateUsd(key: string, raw: string): number | null {
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return key.startsWith("cents_") ? n / 100 : n;
}

/** A fee charged once for each request, on top of the seconds. */
export const PER_REQUEST_KEY = "usd_per_request";
/** The fewest seconds a request is billed for, however short the clip. */
export const MIN_BILLED_KEY = "min_billed_seconds";

/** Seconds are billed in whole steps of this many (a model billed by the minute, rounded up). */
export const BILLED_STEP_KEY = "billed_step_seconds";

/** What a request costs beyond its seconds: a fee for each request, and the fewest seconds billed. Zero when not listed. */
export function requestExtras(rates: Record<string, string>): { perRequestUsd: number; minSeconds: number; stepSeconds: number } {
  const n = (key: string) => { const value = Number(rates[key]); return Number.isFinite(value) && value > 0 ? value : 0; };
  return { perRequestUsd: n(PER_REQUEST_KEY), minSeconds: n(MIN_BILLED_KEY), stepSeconds: n(BILLED_STEP_KEY) };
}

/** USD-per-second times duration when the catalog row actually has rate keys. Otherwise null. */
export function estimateVideo(model: { rates: Record<string, string>; caps?: ModelCapabilities }, input: VideoEstimateInput): MicroUsd | null {
  const usable: Array<{ key: string; usd: number; score: number }> = [];
  const res = input.resolution.toLowerCase();
  for (const [key, raw] of Object.entries(model.rates)) {
    const k = key.toLowerCase();
    if (k.includes("token") || k === PER_REQUEST_KEY || k === MIN_BILLED_KEY || k === BILLED_STEP_KEY || /(?:^|_)input(?:_|$)|reference_video|source_video/.test(k)) continue;
    const usd = rateUsd(key, raw);
    if (usd === null) continue;
    if (/cents_per_image_input|reference_images|reference_input_images/.test(k) && !/second|duration/.test(k)) continue;
    let score = 0;
    if (res && k.includes(res)) score += 4;
    if (k.includes("duration") || k.includes("second")) score += 1;
    const audioKey = k.includes("audio");
    if (input.generateAudio) {
      if (audioKey) score += 8;
    } else if (audioKey) {
      score -= 100;
    }
    const otherRes = ["360p", "480p", "720p", "768p", "1080p", "1k", "2k", "4k"].filter((r) => r !== res);
    if (otherRes.some((r) => k.includes(r))) score -= 100;
    if (score < 1) continue;
    usable.push({ key, usd, score });
  }
  usable.sort((a, b) => b.score - a.score || b.key.length - a.key.length);
  const best = usable[0];
  if (best) return usdToMicros(best.usd * input.durationSec);
  // Priced only by resolution, asked with none (a clip edit, whose size the model picks): the highest listed rate, so the
  // estimate is an upper bound and never "unknown" or nothing.
  if (res && res !== "model default") return null;
  const byRes = Object.entries(model.rates).flatMap(([key, raw]) => {
    const k = key.toLowerCase();
    if (!/second|duration/.test(k) || /token|input|reference_video|source_video/.test(k) || (!input.generateAudio && k.includes("audio"))) return [];
    if (!["360p", "480p", "540p", "720p", "768p", "1080p", "1k", "2k", "4k"].some((r) => k.includes(r))) return [];
    const usd = rateUsd(key, raw);
    return usd === null ? [] : [usd];
  });
  return byRes.length ? usdToMicros(Math.max(...byRes) * input.durationSec) : null;
}

export function estimateForModel(model: CatalogModel): MicroUsd | null {
  const duration = model.caps.output.min ?? model.caps.output.durations[0];
  const resolution = model.caps.resolutions[0] ?? "model default";
  if (duration === undefined || duration === null) return null;
  return estimateVideo(model, { durationSec: duration, resolution, mode: "text", generateAudio: false, referenceImages: 0 });
}

/** Price output and explicitly billed input seconds, retaining an unknown listed rate. */
export function estimateVideoCall(model: { rates: Record<string, string> }, input: VideoEstimateInput & { inputDurationSec?: number; billsInput?: boolean }): MicroUsd | null {
  // A request is billed for at least the model's minimum seconds, plus its fee for each request, where it lists them.
  const extras = requestExtras(model.rates);
  const least = Math.max(input.durationSec, extras.minSeconds);
  const billed = estimateVideo(model, { ...input, durationSec: extras.stepSeconds ? Math.ceil(least / extras.stepSeconds) * extras.stepSeconds : least });
  if (billed === null) return null;
  const output = billed + usdToMicros(extras.perRequestUsd);
  const seconds = input.inputDurationSec ?? 0;
  if (!seconds) return output;
  const separate = Object.fromEntries(Object.entries(model.rates).filter(([key]) => /(?:^|_)input(?:_|$)|reference_video|source_video/i.test(key) && /second|duration/i.test(key)).map(([key, value]) => [key.replace(/input|reference_video|source_video/gi, ""), value]));
  if (Object.keys(separate).length) {
    const extra = estimateVideo({ rates: separate }, { ...input, durationSec: seconds });
    return extra === null ? null : output + extra;
  }
  if (!input.billsInput) return output;
  const extra = estimateVideo(model, { ...input, durationSec: seconds });
  return extra === null ? null : output + extra;
}

/**
 * Whether a model's listed rates charge for the pictures sent with a request (a price for each input or reference
 * image). A model that lists none takes them at no extra charge, so a take with pictures is priced like one without.
 */
export function inputPictureRateListed(rates: Record<string, string>): boolean {
  return Object.keys(rates).some((key) => /image_input|input_image|reference_image|reference_input/i.test(key));
}

export function inputVideoRateListed(rates: Record<string, string>): boolean { return Object.keys(rates).some(key => /(?:^|_)input(?:_|$)|reference_video|source_video/i.test(key) && /second|duration/i.test(key)); }
