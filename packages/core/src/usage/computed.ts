import { usdToMicros } from "../money.js";
import { predictionText, type CostBasis, type PredictionMetrics } from "../provider/models.js";
import { estimateVideoCall, inputVideoRateListed } from "../provider/rates.js";
import { costFromGpuTime, costFromMetrics, GPU_SECOND_KEY, type PageTierRow } from "../provider/replicate/page.js";
import type { BilledLine, CostEvidence, MicroUsd, UsageEntry } from "../types.js";
import { inputProps, resolutionPixels, type OpenApiSchema } from "../provider/schema.js";
import { listedRateFromRaw } from "./estimate.js";
import { billedCost, billedLine } from "./settle.js";

/**
 * A provider that sends no bill (Replicate) still bills by published rules: a model priced per output bills what the run
 * made at its page's price, and a model billed by GPU time bills the seconds it ran at its hardware's price. Riff works the
 * cost out the same way, from what the run made and what the provider measured, and keeps each line as evidence.
 */

/** The evidence source of a cost Riff worked out exactly from the provider's published price and what the run used. */
export const COMPUTED_COST_SOURCE = "computed";
/** The evidence source of an estimate Riff made from the text it sent and got back, where no token count came. */
export const TEXT_ESTIMATE_SOURCE = "estimate from text";
/** The evidence source where the run matched more than one price tier, so the dearest was used. */
export const TIER_ESTIMATE_SOURCE = "estimate from the dearest matching tier";
/** The rate key for a model billed by GPU time: what its hardware costs for each second it runs, in dollars (the page reader's `GPU_SECOND_KEY`). */
export const GPU_SECOND_RATE = GPU_SECOND_KEY;

/**
 * How text is turned into tokens for an estimate where the provider reports no count. Fewer characters to a token than
 * the usual four, and a fixed count for each picture or clip sent, so the estimate errs high rather than low.
 */
export const TEXT_TOKEN_ESTIMATE = { charsPerToken: 3, perPicture: 1_300, perClip: 8_000 } as const;

/**
 * A model that thinks before it answers bills its thinking as output, and a provider that reports no token count does not
 * say how much there was. The estimate counts it as a share of the answer, by how hard the call asked it to think, so a plan
 * is not recorded at the price of its words alone.
 */
const THINKING_SHARE: Readonly<Record<string, number>> = { minimal: 0.25, low: 0.5, medium: 1, high: 2, xhigh: 3 };

/** The thinking of a call, in tokens, from the effort its request names. Never more than the room the request gave it. */
function thinkingTokens(inputs: unknown, answer: number): number {
  const row = rec(inputs) ?? {};
  const effort = [row.reasoning_effort, row.thinking_level].find((value): value is string => typeof value === "string");
  const share = effort ? THINKING_SHARE[effort.toLowerCase()] ?? 0 : 0;
  const room = ["max_completion_tokens", "max_output_tokens", "max_tokens"].map((key) => row[key]).find((value): value is number => typeof value === "number" && value > 0);
  return Math.min(Math.ceil(answer * share), room === undefined ? Infinity : Math.max(0, room - answer));
}

/**
 * What a run made, measured by Riff: seconds of video or sound over every output it returned, how many outputs came back,
 * and the frame of the stored video (its short side, in pixels, and its frames a second).
 */
export type MadeUnits = { seconds?: number | null; outputs?: number; height?: number | null; fps?: number | null };

/** Input fields that ask one call for several outputs, each billed (a sound model's samples). */
const OUTPUT_COUNT_FIELDS = ["num_samples", "num_outputs", "number_of_outputs"] as const;

/**
 * How many outputs one call makes, each billed in full: what the input asks for, else the default the model's schema states
 * (Mirelo's sound effects make two samples unless told otherwise), else one.
 */
export function outputsPerCall(schema: OpenApiSchema | null | undefined, input?: unknown): number {
  const sent = rec(input) ?? {};
  const props = inputProps(schema);
  for (const field of OUTPUT_COUNT_FIELDS) {
    const asked = sent[field];
    if (typeof asked === "number" && Number.isInteger(asked) && asked > 0) return asked;
    const stated = props[field]?.default;
    if (typeof stated === "number" && Number.isInteger(stated) && stated > 0) return stated;
  }
  return 1;
}

/** A frame size such as "720p", "2k" or "4k" as the height of its short side. */
function sizeHeight(size: string): number {
  return size === "2k" ? 1440 : resolutionPixels(size);
}

/**
 * The price per second at the frame a run actually made, where the model prices by size and frame rate
 * (`usd_per_second_{size}_{n}fps`, as Topaz lists): the smallest listed size the frame fits, and the lowest listed frame-rate
 * band at or above the frame's rate; past the largest, the largest. Null where none is listed or the frame is not known.
 */
export function frameRate(rates: Record<string, string>, height: number | null | undefined, fps: number | null | undefined): { usd: number; size: string; fps: number } | null {
  if (!height || !fps || height <= 0 || fps <= 0) return null;
  const listed = Object.entries(rates).flatMap(([key, raw]) => {
    const hit = /^usd_per_second_([0-9]+p|[0-9]k)_([0-9]+)fps$/i.exec(key);
    const price = usd(raw);
    return hit && price !== null && sizeHeight(hit[1]!.toLowerCase()) > 0 ? [{ size: hit[1]!.toLowerCase(), height: sizeHeight(hit[1]!.toLowerCase()), fps: Number(hit[2]), usd: price }] : [];
  });
  if (!listed.length) return null;
  const heights = [...new Set(listed.map((row) => row.height))].sort((a, b) => a - b);
  const size = heights.find((h) => h >= height - 8) ?? heights.at(-1)!;
  const bands = listed.filter((row) => row.height === size).sort((a, b) => a.fps - b.fps);
  const band = bands.find((row) => row.fps >= Math.round(fps)) ?? bands.at(-1)!;
  return { usd: band.usd, size: band.size, fps: band.fps };
}

/**
 * A cost Riff worked out. `actual`: what the provider billed, exactly, by its rules. `estimate`: a language model's run
 * with no token count, estimated from the text (`TEXT_TOKEN_ESTIMATE`).
 */
export type ComputedCharge = {
  status: "actual" | "estimate";
  costMicroUsd: MicroUsd;
  units: number;
  unit: UsageEntry["unit"];
  evidence: CostEvidence;
};

function usd(raw: string | undefined): number | null {
  const n = Number(raw);
  return raw !== undefined && Number.isFinite(n) && n >= 0 ? n : null;
}

function line(unit: string, quantity: number, unitPriceUsd: number, totalMicroUsd?: MicroUsd): BilledLine {
  const total = totalMicroUsd ?? usdToMicros(quantity * unitPriceUsd);
  return billedLine({ unit, quantity, unitPriceUsd, subtotalUsd: total / 1_000_000, discountUsd: 0, totalUsd: total / 1_000_000 })!;
}

function charge(status: ComputedCharge["status"], units: number, unit: UsageEntry["unit"], lines: BilledLine[], estimateSource = TEXT_ESTIMATE_SOURCE): ComputedCharge {
  const source = status === "actual" ? COMPUTED_COST_SOURCE : estimateSource;
  const bill = billedCost(source, lines);
  return { status, costMicroUsd: bill.costMicroUsd, units, unit, evidence: bill.evidence };
}

/** A GPU-time run: the seconds it ran × its hardware's price per second (`costFromGpuTime`). Null without both. */
export function gpuTimeCharge(rates: Record<string, string>, predictTimeSec: number | null | undefined): ComputedCharge | null {
  if (predictTimeSec === null || predictTimeSec === undefined) return null;
  const cost = costFromGpuTime(rates, { predict_time: predictTimeSec });
  const rate = usd(rates[GPU_SECOND_RATE]);
  if (cost === null || rate === null) return null;
  return charge("actual", predictTimeSec, "second", [line("gpu second", predictTimeSec, rate, usdToMicros(cost))]);
}

/** The first count the provider reported under one of these names. */
function reported(metrics: PredictionMetrics | null | undefined, test: RegExp): number | null {
  if (!metrics) return null;
  for (const [key, value] of Object.entries(metrics.counts)) if (test.test(key)) return value;
  return null;
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

const LINK = /^(?:https?:\/\/|data:)/i;

/** What a request sends: its words, and how many pictures and clips go with them, by the input field they are in. */
export function requestText(inputs: unknown): { chars: number; pictures: number; clips: number } {
  let chars = 0;
  let pictures = 0;
  let clips = 0;
  const walk = (value: unknown, key: string, depth: number) => {
    if (depth > 6 || value === null || value === undefined) return;
    if (typeof value === "string") {
      if (LINK.test(value)) {
        if (/video|clip/i.test(key)) clips += 1;
        else pictures += 1;
      } else chars += value.length;
      return;
    }
    if (Array.isArray(value)) {
      for (const item of value) walk(item, key, depth + 1);
      return;
    }
    const row = rec(value);
    if (row) for (const [child, inner] of Object.entries(row)) walk(inner, child === "url" ? key : child, depth + 1);
  };
  walk(inputs, "", 0);
  return { chars, pictures, clips };
}

/** The words a voice reads, where the request names them. */
function spokenChars(inputs: unknown): number {
  const row = rec(inputs) ?? {};
  for (const key of ["text", "prompt", "input"]) if (typeof row[key] === "string") return (row[key] as string).length;
  return requestText(inputs).chars;
}

/** The usage unit a billed metric is counted in. */
function unitOfMetric(metric: string): UsageEntry["unit"] {
  if (/duration_seconds$/.test(metric)) return "second";
  if (/^image_output_count$/.test(metric)) return "image";
  if (/token|character/.test(metric)) return "token";
  return "request";
}

/**
 * The cost by the page's price tiers (`costFromMetrics`): the units Replicate reported, or where it did not report one the
 * unit Riff measured (seconds of the stored file, outputs returned, the resolution asked for), × the price of the tier
 * the run fell in (`resolution_target`, `model_variant`, token bands). Null where no tier fits or a priced unit is unknown.
 */
function tierCharge(tiers: readonly PageTierRow[], metrics: PredictionMetrics | null | undefined, made: MadeUnits | undefined, inputs: unknown): ComputedCharge | null {
  if (!tiers.length) return null;
  const reported: Record<string, unknown> = { ...(metrics?.labels ?? {}), ...(metrics?.counts ?? {}) };
  const asked = rec(inputs)?.resolution;
  if (reported.resolution_target === undefined && typeof asked === "string") reported.resolution_target = asked;
  const sound = rec(inputs)?.generate_audio;
  if (reported.with_audio === undefined && typeof sound === "boolean") reported.with_audio = String(sound);
  if (made?.seconds !== null && made?.seconds !== undefined && !Object.keys(reported).some((key) => /output_duration_seconds$/.test(key))) {
    reported.video_output_duration_seconds = made.seconds;
    reported.audio_output_duration_seconds = made.seconds;
  }
  if (made?.outputs !== undefined && reported.image_output_count === undefined) reported.image_output_count = made.outputs;
  const cost = costFromMetrics([...tiers], reported);
  if (!cost || !cost.lines.length) return null;
  const lines = cost.lines.map((l) => line(l.metric, l.units, l.usdPerUnit));
  const unit = unitOfMetric(cost.lines[0]!.metric);
  const units = cost.lines.filter((l) => unitOfMetric(l.metric) === unit).reduce((sum, l) => sum + l.units, 0);
  return charge(cost.exact ? "actual" : "estimate", units, unit, lines, TIER_ESTIMATE_SOURCE);
}

function tokenRates(rates: Record<string, string>): { input: number; output: number } | null {
  const input = usd(rates.usd_per_million_input_tokens);
  const output = usd(rates.usd_per_million_output_tokens);
  return input !== null && output !== null && input + output > 0 ? { input, output } : null;
}

function resolutionUsed(metrics: PredictionMetrics | null | undefined, inputs: unknown, fallback: string | undefined): string {
  const fromRun = metrics?.labels.resolution_target;
  const asked = rec(inputs)?.resolution;
  const value = fromRun ?? (typeof asked === "string" ? asked : undefined) ?? fallback ?? "model default";
  return value.trim().toLowerCase() || "model default";
}

function audioUsed(inputs: unknown, fallback: boolean | undefined): boolean {
  const row = rec(inputs) ?? {};
  for (const key of ["generate_audio", "with_audio", "audio"]) if (typeof row[key] === "boolean") return row[key] as boolean;
  return fallback ?? false;
}

/**
 * What a finished run cost, worked out by the provider's rules where the provider sends no bill. Null where it cannot be
 * worked out exactly (no published price, or nothing measured): the listed estimate then stands, as before.
 *
 * - GPU time (`gpu-time`): the seconds the model ran (`predict_time`) × the hardware's price (`GPU_SECOND_RATE`).
 * - Per output (`output`): what the run made, as the provider counted it where `metrics` says, else as Riff measured it
 *   (seconds of the stored file, outputs returned, characters sent), × the price of the page tier the run fell in; where
 *   no tiers were read, × the listed rate for the resolution and sound actually used.
 * - Tokens: the provider's token counts × its two prices; without them, an estimate from the text (`TEXT_TOKEN_ESTIMATE`).
 */
export function computedCharge(opts: {
  model: string;
  rates: Record<string, string>;
  basis: CostBasis | null | undefined;
  metrics?: PredictionMetrics | null;
  made?: MadeUnits;
  inputs?: unknown;
  output?: unknown;
  /** The resolution and sound the job asked for, used where the run and its request do not say. */
  resolution?: string;
  generateAudio?: boolean;
  /** Seconds of video sent in, for a model that also bills its input. */
  inputDurationSec?: number;
  billsInput?: boolean;
  /** The model page's price tiers (`replicatePageTiers`), where Riff has read them: they price each run exactly. */
  tiers?: readonly PageTierRow[];
}): ComputedCharge | null {
  if (!opts.basis) return null;
  const { rates, metrics } = opts;
  if (opts.basis === "gpu-time") return gpuTimeCharge(rates, metrics?.predictTimeSec);
  const tiered = tierCharge(opts.tiers ?? [], metrics, opts.made, opts.inputs);
  if (tiered) return tiered;
  const tokens = tokenRates(rates);
  if (tokens) {
    const perIn = tokens.input / 1_000_000;
    const perOut = tokens.output / 1_000_000;
    // Counts the model reported are used as they are; a side it did not report is estimated from the text.
    const sent = requestText(opts.inputs);
    const inTok = metrics?.inputTokens ?? Math.ceil(sent.chars / TEXT_TOKEN_ESTIMATE.charsPerToken) + sent.pictures * TEXT_TOKEN_ESTIMATE.perPicture + sent.clips * TEXT_TOKEN_ESTIMATE.perClip;
    const outTok = metrics?.outputTokens ?? Math.ceil(predictionText(opts.output).length / TEXT_TOKEN_ESTIMATE.charsPerToken);
    const thought = metrics?.outputTokens === null || metrics?.outputTokens === undefined ? thinkingTokens(opts.inputs, outTok) : 0;
    const exact = metrics?.inputTokens !== null && metrics?.inputTokens !== undefined && metrics.outputTokens !== null;
    return charge(exact ? "actual" : "estimate", inTok + outTok + thought, "token", [line("input token", inTok, perIn), line("output token", outTok, perOut), ...(thought ? [line("thinking token", thought, perOut)] : [])]);
  }
  const resolution = resolutionUsed(metrics, opts.inputs, opts.resolution);
  const audio = audioUsed(opts.inputs, opts.generateAudio);
  // What the model is priced by comes from its rates alone; the price itself then follows the size and sound used.
  const kind = listedRateFromRaw(opts.model, rates, "model default", audio);
  const rate = kind.unit === "second" ? listedRateFromRaw(opts.model, rates, resolution, audio) : kind;
  if (rate.microUsd === null) return null;
  if (rate.unit === "second") {
    const seconds = reported(metrics, /output_duration_seconds$/) ?? opts.made?.seconds ?? null;
    if (seconds === null || !Number.isFinite(seconds) || seconds < 0) return null;
    // Priced by size and frame rate: the stored video's own frame says which price applies.
    const framed = frameRate(rates, opts.made?.height, opts.made?.fps);
    if (framed) return charge("actual", seconds, "second", [line(`second at ${framed.size} ${framed.fps}fps`, seconds, framed.usd)]);
    const ask = { resolution, generateAudio: audio, mode: "reference" as const, referenceImages: 0, billsInput: opts.billsInput };
    const made = estimateVideoCall({ rates }, { ...ask, durationSec: seconds });
    if (made === null) return null;
    const lines = [line("second", seconds, rate.microUsd / 1_000_000, made)];
    const inputSec = reported(metrics, /input_duration_seconds$/) ?? opts.inputDurationSec ?? 0;
    if (inputSec > 0 && (opts.billsInput || inputVideoRateListed(rates))) {
      const both = estimateVideoCall({ rates }, { ...ask, durationSec: seconds, inputDurationSec: inputSec });
      if (both === null) return null;
      lines.push(line("input second", inputSec, (both - made) / inputSec / 1_000_000, both - made));
    }
    return charge("actual", seconds + (lines.length > 1 ? inputSec : 0), "second", lines);
  }
  if (rate.unit === "image") {
    const sized = resolution !== "model default" ? usd(rates[`usd_per_image_${resolution}`]) : null;
    const price = sized ?? rate.microUsd / 1_000_000;
    const images = reported(metrics, /^image_output_count$/) ?? opts.made?.outputs ?? 1;
    return charge("actual", images, "image", [line("image", images, price)]);
  }
  if (rate.unit === "character") {
    const chars = reported(metrics, /character/) ?? spokenChars(opts.inputs);
    return charge("actual", chars, "token", [line("character", chars, rate.microUsd / 1_000_000)]);
  }
  // A price for each run or each video made. Only a model billed per output has one that is the run's own price; a GPU
  // model's typical run is not its bill.
  const runs = reported(metrics, /^(?:video|audio)_output_count$/) ?? 1;
  return charge("actual", runs, "request", [line("run", runs, rate.microUsd / 1_000_000)]);
}
