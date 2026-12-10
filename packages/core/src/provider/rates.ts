import { usdToMicros } from "../money.js";
import type { MicroUsd } from "../types.js";
import type { CatalogModel } from "./models.js";
import { resolutionPixels, type ModelCapabilities } from "./schema.js";
import { MEGAPIXEL_SECOND_KEY, PIXEL_FPS_KEY, PIXEL_HEIGHT_KEY, PIXEL_KEY } from "./replicate/page.js";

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

/**
 * The frame size and rate a price per pixel is estimated at when neither the request nor the model's own listed sizes and
 * frame rate say: a 1080p frame at 30 frames a second, the top of the usual 24 to 30, so the estimate is an upper bound for
 * the clips Riff makes.
 */
export const PIXEL_PRICE_FALLBACK = { height: 1080, fps: 30 } as const;

/**
 * Keys that are not a price for a second of output, though their names may say "second": the hardware's price for each second
 * a model billed by GPU time runs (a run costs that times the seconds it ran, never times the clip's length), a price per
 * megapixel each second (read with the frame size below), and a price at one frame rate (for working out a run's real cost).
 */
function notAPricePerSecond(k: string): boolean {
  return k.includes("gpu") || k.includes("pixel") || /_[0-9]+fps(?:_|$)/.test(k);
}

/** The pixels in one frame at a size such as "720p" or "4k", as a 16:9 frame (9:16 is the same area). Null for no size. */
function framePixels(resolution: string): number | null {
  const height = resolutionPixels(resolution);
  return height > 0 ? height * Math.round((height * 16) / 9) : null;
}

/**
 * A price for the pixels made (each million over every frame, or each megapixel of frame for each second), for the seconds asked
 * at the size asked. With no size asked it is the largest the model lists (`pixel_rate_height`), at the frame rate it lists
 * (`pixel_rate_fps`); either one missing takes the named fallback. Null when the model lists no price per pixel.
 */
function pixelPriceUsd(rates: Record<string, string>, resolution: string, seconds: number): number | null {
  const perMillion = Number(rates[PIXEL_KEY]);
  const perMegapixelSecond = Number(rates[MEGAPIXEL_SECOND_KEY]);
  if (!(perMillion > 0) && !(perMegapixelSecond > 0)) return null;
  const listedHeight = Number(rates[PIXEL_HEIGHT_KEY]);
  const pixels = framePixels(resolution) ?? framePixels(`${listedHeight > 0 ? listedHeight : PIXEL_PRICE_FALLBACK.height}p`)!;
  const listedFps = Number(rates[PIXEL_FPS_KEY]);
  const fps = listedFps > 0 ? listedFps : PIXEL_PRICE_FALLBACK.fps;
  return (perMillion > 0 ? (pixels * fps * seconds * perMillion) / 1e6 : 0) + (perMegapixelSecond > 0 ? (pixels / 1e6) * seconds * perMegapixelSecond : 0);
}

/** USD-per-second times duration when the catalog row actually has rate keys. Otherwise null. */
export function estimateVideo(model: { rates: Record<string, string>; caps?: ModelCapabilities }, input: VideoEstimateInput): MicroUsd | null {
  const usable: Array<{ key: string; usd: number; score: number }> = [];
  const res = input.resolution.toLowerCase();
  for (const [key, raw] of Object.entries(model.rates)) {
    const k = key.toLowerCase();
    if (k.includes("token") || k === PER_REQUEST_KEY || k === MIN_BILLED_KEY || k === BILLED_STEP_KEY || notAPricePerSecond(k) || /(?:^|_)input(?:_|$)|reference_video|source_video/.test(k)) continue;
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
  // Priced by the pixels made: the size asked, or the largest the model lists, for the seconds asked.
  const byPixels = pixelPriceUsd(model.rates, res === "model default" ? "" : res, input.durationSec);
  if (byPixels !== null) return usdToMicros(byPixels);
  // Priced only by resolution, asked with none (a clip edit, whose size the model picks): the highest listed rate, so the
  // estimate is an upper bound and never "unknown" or nothing.
  if (res && res !== "model default") return null;
  const byRes = Object.entries(model.rates).flatMap(([key, raw]) => {
    const k = key.toLowerCase();
    if (!/second|duration/.test(k) || notAPricePerSecond(k) || /token|input|reference_video|source_video/.test(k) || (!input.generateAudio && k.includes("audio"))) return [];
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
