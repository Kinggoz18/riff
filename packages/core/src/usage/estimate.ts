import { usdToMicros } from "../money.js";
import { DEFAULT_BUDGET } from "../paid/budget.js";
import type { MicroUsd } from "../types.js";
import { estimateVideo, estimateVideoCall, inputVideoRateListed } from "../provider/rates.js";
import { ENLARGED_TO } from "../jobs/video.js";
import { modelIdKey } from "../provider/real-faces.js";
import { sizeTierEdge } from "../provider/image-size.js";

/** `character`: a model billed for the words it reads (a voice), one character at a time. */
export type RateUnit = "second" | "image" | "run" | "character";

export type ListedRate = {
  model: string;
  unit: RateUnit;
  tariffs?: Record<string, string>;
  microUsd: MicroUsd | null;
};

export type RateTable = Record<string, ListedRate>;

export type EstimateLine = {
  label: string;
  model: string;
  microUsd: MicroUsd | null;
  calls?: number;
  units?: number;
  unit?: RateUnit;
  /** A later step this one leads to (HD after drafts): counted in `upTo`, never in `oneTake` or in this step's own figure. */
  later?: true;
};

/** A line of a later step: shown as what comes next, not as part of this step's price. */
const laterStep = (line: EstimateLine): EstimateLine => ({ ...line, later: true });

export type Estimate = {
  oneTake: MicroUsd | null;
  upTo: MicroUsd | null;
  lines: EstimateLine[];
  unknownReasons?: string[];
  reviewError?: string;
  /** Planner shots: how many go to which model, and why when it is not the model asked for. */
  routeLines?: string[];
  /** Planner shots: how long the clip of each is made, by the shot's id. */
  shotSec?: Record<string, number>;
  reviewKey?: string;
  review?: { output?: import("../provider/output-settings.js").OutputCapabilities; model: string; durationSec: number; aspectRatio: string; resolution: string; faceNote: string | null; settingsNote: string | null };
};

export type EstimateSettings = {
  autoReshoot: boolean;
  maxReshoots: number;
  autoRetry: boolean;
  maxRetries: number;
  perJobCalls: number;
};

export const DEFAULT_ESTIMATE_SETTINGS: EstimateSettings = {
  autoReshoot: false,
  maxReshoots: 2,
  autoRetry: false,
  maxRetries: 3,
  perJobCalls: DEFAULT_BUDGET.perJobCalls,
};

export type CallPlanItem = { label: string; model: string; calls: number; durationSec?: number; images?: number; /** The words a model billed by the character reads. */ characters?: number; resolution?: string; generateAudio?: boolean; inputDurationSec?: number; billsInput?: boolean; /** Outputs each call makes, each billed for its seconds (a sound model's samples). */ outputs?: number };

function veoAudioRateUnknown(id: string, generateAudio: boolean, rates: Record<string, string>): boolean {
  if (!generateAudio || modelIdKey(id) !== "google/veo-3.1") return false;
  return !Object.keys(rates).some((k) => /audio/i.test(k) && /second|duration/i.test(k));
}

export function priceCallPlan(plan: CallPlanItem[], rates: RateTable): EstimateLine[] {
  return plan.map((item) => {
    // Several outputs from one call are billed each: their seconds add up (two 6-second samples are 12 seconds).
    const outputs = Math.max(1, Math.floor(item.outputs ?? 1));
    const call = outputs > 1 && item.durationSec !== undefined ? { ...item, durationSec: item.durationSec * outputs } : item;
    const cached = lookup(rates, call.model);
    const generateAudio = call.generateAudio === true;
    const rate = cached.tariffs
      ? listedRateFromRaw(call.model, cached.tariffs, call.resolution ?? "model default", generateAudio)
      : generateAudio && modelIdKey(call.model) === "google/veo-3.1"
        ? { model: call.model, unit: "second" as const, microUsd: null }
        : cached;
    const quantity = rate.unit === "second" ? call.durationSec === undefined ? undefined : call.durationSec + ((call.billsInput || (cached.tariffs && inputVideoRateListed(cached.tariffs))) ? call.inputDurationSec ?? 0 : 0) : rate.unit === "image" ? (call.images ?? 1) : rate.unit === "character" ? Math.max(1, call.characters ?? 1) : 1;
    const units = quantity === undefined ? undefined : quantity * call.calls;
    return { label: call.label, model: call.model, calls: call.calls, units, unit: rate.unit, microUsd: units === undefined || rate.microUsd === null ? null : cached.tariffs && rate.unit === "second" ? (() => { const value = estimateVideoCall({ rates: cached.tariffs }, { durationSec: call.durationSec ?? 0, resolution: call.resolution ?? "model default", generateAudio, mode: "reference", referenceImages: 0, inputDurationSec: call.inputDurationSec, billsInput: call.billsInput }); return value === null ? null : value * call.calls; })() : lineCost(rate, units) };
  });
}

type EnabledCalls = { /** Flat fees that are not per second, such as a per-request charge. */ fixedUsd?: Array<{ label: string; usd: number }>; chunked?: boolean; pieceCalls?: Array<{ durationSec: number; inputDurationSec: number; billsInput: boolean }>; resolution?: string; finalResolution?: string; qaModel?: string; tagModel?: string; prepare?: CallPlanItem[]; unknownTerms?: string[]; generateAudio?: boolean };

export type EstimateJob = EnabledCalls & (
  | {
      kind: "video";
      durationSec: number;
      previewModel: string;
      finalModel: string;
      shots?: number;
      durationsSec?: number[];
      upscaleModel?: string | null;
      /** Drafts made of a shot at once; the checks keep the best. */
      takes?: number;
      /** The lengths of the shots that get the extra takes (a shot another continues from gets one take). */
      takeShotsSec?: number[];
    }
  | { kind: "image"; count: number; model: string; /** How many jobs make them. One, unless said. */ jobs?: number }
  | { kind: "matte"; model: string; durationSec: number }
  | { kind: "edit"; model: string; durationSec: number; perRun?: boolean; /** Planner sound runs one edit per line or shot. */ count?: number; /** The seconds of each, where they are of clips of their own lengths. */ durationsSec?: number[]; /** A voiceover's words, for a voice billed by the character. */ characters?: number; /** Seconds of clip sent, for a model that also bills the clips it is given. */ inputDurationSec?: number; /** Outputs each edit makes, each billed (a sound model's samples). */ outputs?: number }
  | { kind: "style-previews"; packs: number; model: string }
  | {
      kind: "plan"; model: string; count?: number;
      /** A call that may be asked again when its answer cannot be read: each one, or how many of them. */
      repair?: boolean | number;
      /** A whole film is planned: each call is a long one, and `checks` more read the finished plan over. */
      film?: { checks: number };
    }
  | { kind: "qa"; model: string }
  | { kind: "reshoot"; durationSec: number; previewModel: string }
  | {
      kind: "hd";
      durationSec: number;
      finalModel: string;
      shots?: number;
      durationsSec?: number[];
      upscaleModel?: string | null;
      /** Finish the approved draft by upscaling it: only the upscale is billed. */
      skipRender?: boolean;
    }
  | {
      kind: "recast";
      quality?: "draft" | "final";
      durationSec: number;
      previewModel: string;
      finalModel: string;
      motionGuide: "fast" | "advanced" | "advanced-face";
      depthModel?: string | null;
      segmentModel?: string | null;
      stemModel?: string | null;
      describeModel?: string | null;
      /** The seconds of the clip that is sent whole, on a model that lists a price for each. */
      sentSec?: number;
      upscaleModel?: string | null;
    });

/**
 * A picture model's price at the size asked (`usd_per_image_2k` for "2K"): that size's own price, else the smallest listed
 * size above it. Null when the size names no tier or the model lists no price per size; its bare price (the top) then stands.
 */
function imageTierRate(rates: Record<string, string>, resolution: string): MicroUsd | null {
  const asked = sizeTierEdge(resolution);
  if (asked === null) return null;
  const tiers = Object.entries(rates).flatMap(([key, raw]) => {
    const m = /^(usd|cents)_per_image_(.+)$/i.exec(key);
    const edge = m ? sizeTierEdge(m[2]) : null;
    const n = Number(raw);
    if (!m || edge === null || !Number.isFinite(n) || n < 0) return [];
    return [{ suffix: m[2]!.toLowerCase(), edge, usd: m[1]!.toLowerCase() === "cents" ? n / 100 : n }];
  });
  const exact = tiers.find((t) => t.suffix === resolution.trim().toLowerCase());
  const above = exact ?? tiers.filter((t) => t.edge >= asked).sort((a, b) => a.edge - b.edge)[0];
  return above ? usdToMicros(above.usd) : null;
}

export function listedRateFromRaw(id: string, rates: Record<string, string>, resolution = "model default", generateAudio = false): ListedRate {
  if (veoAudioRateUnknown(id, generateAudio, rates)) return { model: id, unit: "second", microUsd: null };
  const perPicture = imageTierRate(rates, resolution);
  if (perPicture !== null) return { model: id, unit: "image", microUsd: perPicture };
  const perSecond = estimateVideo(
    { rates },
    { durationSec: 1, resolution, mode: "text", generateAudio, referenceImages: 0 },
  );
  if (perSecond !== null) return { model: id, unit: "second", microUsd: perSecond };
  // A voice billed for the words it reads: a price per character, or per input token, which a speech model counts one to a
  // character (MiniMax's speech models are priced per million characters).
  const perCharacter = Number(rates.usd_per_character);
  if (Number.isFinite(perCharacter) && perCharacter > 0) return { model: id, unit: "character", microUsd: perCharacter * 1_000_000 };
  const inputOnly = Number(rates.usd_per_million_input_tokens);
  if (rates.usd_per_million_output_tokens === undefined && Number.isFinite(inputOnly) && inputOnly > 0) return { model: id, unit: "character", microUsd: inputOnly };
  for (const [key, raw] of Object.entries(rates)) {
    const k = key.toLowerCase();
    // A fee for each request rides on a price per second; alone it is not the price of a run.
    if (/token|second|duration/.test(k) || k === "usd_per_request") continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    const usd = k.startsWith("cents_") ? n / 100 : n;
    if (/image/.test(k)) return { model: id, unit: "image", microUsd: usdToMicros(usd) };
    if (/run|request|prediction|per_video|per-video/.test(k)) return { model: id, unit: "run", microUsd: usdToMicros(usd) };
  }
  // Billed by the token, and the provider reports no count for a call. One call is priced at a named upper bound of what
  // Riff sends and asks back, so a planner call or a check has a figure, not "no price listed".
  const perCall = tokenCallUsd(rates, TOKEN_CALL_BOUND);
  if (perCall !== null) return { model: id, unit: "run", microUsd: usdToMicros(perCall) };
  return { model: id, unit: "run", microUsd: null };
}

/**
 * The most tokens one call is priced at when its model bills by the token: a plan or a check with its pictures going in, and
 * the plan or the scores coming back. Named so the bound is in one place. It is an upper bound for an estimate, not a
 * measured count: the bill itself is the provider's.
 */
export const TOKEN_CALL_BOUND = { input: 12_000, output: 2_000 } as const;
/**
 * The same for a call that plans a film. Writing it returns every shot, worked out first (thinking is billed as output);
 * reading it over returns only what changes.
 */
export const FILM_CALL_BOUND = { write: { input: 12_000, output: 14_000 }, check: { input: 12_000, output: 5_000 } } as const;

const tokenCallUsd = (tariffs: Record<string, string> | undefined, bound: { input: number; output: number }): number | null => {
  const input = Number(tariffs?.usd_per_million_input_tokens), output = Number(tariffs?.usd_per_million_output_tokens);
  return Number.isFinite(input) && Number.isFinite(output) && input + output > 0 ? (input * bound.input + output * bound.output) / 1_000_000 : null;
};

/** The table with one model's call priced at another size. A model billed by the run, or not billed at all, is as it was. */
export function sizedCall(rates: RateTable, model: string, bound: { input: number; output: number }): RateTable {
  const row = rates[model];
  // A price for each run, where the page lists one, already stands over the tokens.
  if (!row || row.unit !== "run" || row.microUsd === null) return rates;
  const usual = tokenCallUsd(row.tariffs, TOKEN_CALL_BOUND), sized = tokenCallUsd(row.tariffs, bound);
  return usual === null || sized === null || row.microUsd !== usdToMicros(usual) ? rates : { ...rates, [model]: { model: row.model, unit: "run", microUsd: usdToMicros(sized) } };
}

export function lineCost(rate: ListedRate | undefined, units: number): MicroUsd | null {
  if (!rate || rate.microUsd === null) return null;
  const n = units > 0 && Number.isFinite(units) ? units : 0;
  return Math.round(rate.microUsd * n);
}

function takeCount(auto: boolean, maxExtra: number, perJobCalls: number, extraCalls: number): number {
  if (!auto) return 1;
  const want = 1 + Math.max(0, maxExtra);
  const room = Math.max(1, perJobCalls - extraCalls);
  return Math.min(want, room);
}

function sumLines(lines: EstimateLine[]): MicroUsd | null {
  let total = 0;
  for (const line of lines) {
    if (line.microUsd === null) return null;
    total += line.microUsd;
  }
  return total;
}

/** The length of every extra take a video draft makes: takes less one, for each shot that gets them. */
function extraTakes(job: EstimateJob): number[] {
  if (job.kind !== "video") return [];
  const takes = Math.max(1, Math.floor(job.takes ?? 1));
  if (takes < 2 || !job.takeShotsSec?.length) return [];
  return job.takeShotsSec.flatMap((sec) => Array.from({ length: takes - 1 }, () => sec));
}

function scaleLine(line: EstimateLine, n: number): EstimateLine {
  return { ...line, calls: line.calls === undefined ? undefined : line.calls * n, units: line.units === undefined ? undefined : line.units * n, microUsd: line.microUsd === null ? null : Math.round(line.microUsd * n) };
}

/** A model's listed price. It is listed for the endpoint, so a pick that also names a version of it, or which model reads, has it too. */
function lookup(rates: RateTable, model: string): ListedRate {
  return rates[model] ?? rates[modelIdKey(model)] ?? { model, unit: "run", microUsd: null };
}

function videoLine(label: string, model: string, durationSec: number, shots: number, rates: RateTable, durationsSec?: number[], resolution = "model default", generateAudio = false, inputDurationSec?: number): EstimateLine {
  const durations = durationsSec?.length ? durationsSec : Array.from({ length: Math.max(1, shots) }, () => Math.max(0, durationSec));
  return priceCallPlan([{ label, model, resolution, durationSec: durations.reduce((sum, value) => sum + value, 0) / durations.length, calls: durations.length, generateAudio, ...(inputDurationSec ? { inputDurationSec } : {}) }], rates)[0]!;
}

function runLine(label: string, model: string, count: number, rates: RateTable): EstimateLine {
  return priceCallPlan([{ label, model, calls: count, images: 1 }], rates)[0]!;
}

/** Pre-job estimate. `upTo` follows Settings: one take plus HD when auto is off, caps when auto is on. */
function estimateBase(job: EstimateJob, rates: RateTable, settings: EstimateSettings = DEFAULT_ESTIMATE_SETTINGS): Estimate {
  if (job.kind === "image") {
    const lines = priceCallPlan([{ label: "Still", model: job.model, calls: 1, images: Math.max(1, job.count), ...(job.resolution ? { resolution: job.resolution } : {}) }], rates);
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  if (job.kind === "matte") {
    const lines = priceCallPlan([{ label: "Background removal", model: job.model, calls: 1, durationSec: Math.max(0, job.durationSec) }], rates);
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  if (job.kind === "edit") {
    const calls = Math.max(1, Math.floor(job.count ?? 1));
    const call = (n: number, durationSec: number, sentSec = job.inputDurationSec) => ({ label: "Edit", model: job.model, calls: n, durationSec: Math.max(0, durationSec), ...(sentSec ? { inputDurationSec: sentSec } : {}), ...(job.outputs ? { outputs: job.outputs } : {}) });
    // Edits of clips of several lengths are billed one by one: a model has its least seconds, and its fee, for each.
    const each = job.perRun || !job.durationsSec?.length ? null : priceCallPlan(job.durationsSec.map((sec) => call(1, sec, job.inputDurationSec && sec)), rates);
    const lines = each ? [{ ...each[0]!, calls: each.length, units: each.reduce((sum, line) => sum + (line.units ?? 0), 0), microUsd: sumLines(each) }]
      : priceCallPlan([job.perRun ? { label: "Edit", model: job.model, calls, images: 1, characters: job.characters } : call(calls, job.durationSec)], rates);
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  if (job.kind === "style-previews") {
    const lines = priceCallPlan([{ label: "Previews", model: job.model, calls: Math.max(1, job.packs), images: 1, ...(job.resolution ? { resolution: job.resolution } : {}) }], rates);
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  if (job.kind === "plan") {
    const calls = Math.max(1, job.count ?? 1);
    const writing = job.film ? sizedCall(rates, job.model, FILM_CALL_BOUND.write) : rates;
    const lines = [runLine("Plan", job.model, calls, writing), ...(job.film?.checks ? [runLine("Reading it over", job.model, job.film.checks, sizedCall(rates, job.model, FILM_CALL_BOUND.check))] : [])];
    const oneTake = sumLines(lines);
    const again = typeof job.repair === "number" ? job.repair : job.repair ? calls : 0;
    const repair = again ? [runLine("JSON repair if needed", job.model, again, writing)] : [];
    return { oneTake, upTo: sumLines([...lines, ...repair]), lines: [...lines, ...repair] };
  }
  if (job.kind === "qa") {
    const lines = [runLine("QA", job.model, 1, rates)];
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  if (job.kind === "reshoot") {
    const lines = [videoLine("Draft", job.previewModel, job.durationSec, 1, rates, undefined, job.resolution ?? "model default", job.generateAudio)];
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  if (job.kind === "hd") {
    const shots = Math.max(1, job.shots ?? 1);
    const lines = job.skipRender ? [] : [videoLine("HD", job.finalModel, job.durationSec, shots, rates, job.durationsSec, job.resolution ?? "model default", job.generateAudio)];
    if (job.upscaleModel) lines.push(videoLine("Upscale", job.upscaleModel, job.durationSec, shots, rates, job.durationsSec, ENLARGED_TO));
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  if (job.kind === "recast") {
    const lines: EstimateLine[] = [];
    if (job.stemModel) lines.push(videoLine("Voice", job.stemModel, job.durationSec, 1, rates));
    if (job.motionGuide !== "fast") {
      if (job.depthModel) lines.push(videoLine("Depth", job.depthModel, job.durationSec, 1, rates));
      if (job.segmentModel) lines.push(videoLine("Mask", job.segmentModel, job.durationSec, 1, rates));
    }
    if (job.describeModel) lines.push(runLine("Describe", job.describeModel, 1, rates));
    if (job.quality === "final") {
      lines.push(videoLine("HD", job.finalModel, job.durationSec, 1, rates, undefined, job.resolution ?? "model default", false, job.sentSec));
      if (job.upscaleModel) lines.push(videoLine("Upscale", job.upscaleModel, job.durationSec, 1, rates, undefined, job.finalResolution ?? ENLARGED_TO));
      const oneTake = sumLines(lines);
      return { oneTake, upTo: oneTake, lines };
    }
    const draft = videoLine("Draft", job.previewModel, job.durationSec, 1, rates, undefined, job.resolution ?? "model default", false, job.sentSec);
    lines.push(draft);
    const hd = videoLine("HD", job.finalModel, job.durationSec, 1, rates, undefined, "model default", false, job.sentSec);
    const upscale = job.upscaleModel ? videoLine("Upscale", job.upscaleModel, job.durationSec, 1, rates, undefined, ENLARGED_TO) : null;
    const extras = 1 + (upscale ? 1 : 0);
    const takes = takeCount(job.motionGuide === "fast" ? settings.autoRetry : settings.autoRetry, settings.maxRetries, settings.perJobCalls, extras);
    const oneTake = sumLines(lines);
    const upLines = [...lines.map((line) => (line.label === "Draft" ? scaleLine(line, takes) : line)), hd];
    if (upscale) upLines.push(upscale);
    return { oneTake, upTo: sumLines(upLines), lines: [...lines, laterStep(hd), ...(upscale ? [laterStep(upscale)] : [])] };
  }
  const shots = Math.max(1, job.shots ?? 1);
  const draft = videoLine(shots > 1 ? `Draft · ${shots} shots` : "Draft", job.previewModel, job.durationSec, shots, rates, job.durationsSec, job.resolution ?? "model default", job.generateAudio);
  const extra = extraTakes(job);
  const extraLine = extra.length ? videoLine(`Extra takes · ${extra.length}`, job.previewModel, extra[0]!, extra.length, rates, extra, job.resolution ?? "model default", job.generateAudio) : null;
  const hd = videoLine(shots > 1 ? `HD · ${shots} shots` : "HD", job.finalModel, job.durationSec, shots, rates, job.durationsSec, job.finalResolution ?? "model default", job.generateAudio);
  const upscale = job.upscaleModel ? videoLine("Upscale", job.upscaleModel, job.durationSec, shots, rates, job.durationsSec, ENLARGED_TO) : null;
  const extras = 1 + (upscale ? 1 : 0);
  const reshoots = takeCount(settings.autoReshoot, settings.maxReshoots, settings.perJobCalls, extras);
  const oneTake = extraLine ? sumLines([draft, extraLine]) : draft.microUsd;
  const upLines = [scaleLine(draft, reshoots), ...(extraLine ? [extraLine] : []), hd];
  if (upscale) upLines.push(upscale);
  return { oneTake, upTo: sumLines(upLines), lines: [draft, ...(extraLine ? [extraLine] : []), laterStep(hd), ...(upscale ? [laterStep(upscale)] : [])] };
}

/** Explicit enabled calls, preserving unknown quantities/rates in the total. */
export function estimate(job: EstimateJob, rates: RateTable, settings: EstimateSettings = DEFAULT_ESTIMATE_SETTINGS): Estimate {
  if (job.fixedUsd?.length) {
    const inner = estimate({ ...job, fixedUsd: undefined }, rates, settings);
    const fees: EstimateLine[] = job.fixedUsd.map((fee) => ({ label: fee.label, model: "", microUsd: usdToMicros(fee.usd), calls: 1 }));
    const add = fees.reduce((sum, line) => sum + (line.microUsd ?? 0), 0);
    return { ...inner, oneTake: inner.oneTake === null ? null : inner.oneTake + add, upTo: inner.upTo === null ? null : inner.upTo + add, lines: [...inner.lines, ...fees] };
  }
  if (job.pieceCalls && ["video", "hd", "reshoot", "recast"].includes(job.kind)) {
    const model = job.kind === "hd" ? job.finalModel : job.kind === "recast" ? job.quality === "final" ? job.finalModel : job.previewModel : job.kind === "video" || job.kind === "reshoot" ? job.previewModel : "";
    const label = job.kind === "hd" || (job.kind === "recast" && job.quality === "final") ? "HD" : "Draft";
    const pieces = priceCallPlan(job.pieceCalls.map(piece => ({ ...piece, label, model, calls: 1, resolution: job.resolution, generateAudio: false })), rates);
    const total = sumLines(pieces);
    const lines: EstimateLine[] = [{ label, model, calls: job.pieceCalls.length, units: pieces.reduce((sum, piece) => sum + (piece.units ?? 0), 0), unit: pieces[0]?.unit ?? "second", microUsd: total }];
    if (!job.chunked) {
      if (job.kind === "recast") {
        if (job.stemModel) lines.push(videoLine("Voice", job.stemModel, job.durationSec, 1, rates));
        if (job.motionGuide !== "fast") {
          if (job.depthModel) lines.push(videoLine("Depth", job.depthModel, job.durationSec, 1, rates));
          if (job.segmentModel) lines.push(videoLine("Mask", job.segmentModel, job.durationSec, 1, rates));
        }
        if (job.describeModel) lines.push(runLine("Describe", job.describeModel, 1, rates));
      }
      if (job.qaModel) lines.push(runLine("QA", job.qaModel, 1, rates));
    }
    if ((job.kind === "hd" || (job.kind === "recast" && job.quality === "final")) && job.upscaleModel) lines.push(videoLine("Upscale", job.upscaleModel, job.durationSec, 1, rates));
    if (job.tagModel) lines.push(runLine("Tags", job.tagModel, 1, rates));
    const oneTake = sumLines(lines);
    return { oneTake, upTo: oneTake, lines };
  }
  const base = estimateBase(job, rates, settings);
  const shots = "durationsSec" in job && job.durationsSec?.length ? job.durationsSec.length : "shots" in job ? Math.max(1, job.shots ?? 1) : 1;
  // One tag call covers every still of an image job. A film's pictures are a job each.
  const tags = job.kind === "image" ? job.jobs ?? 1 : shots;
  const plan = [...(job.prepare ?? [])];
  // Every take of a shot is checked, so the checks count the extra takes too.
  if (job.qaModel) plan.push({ label: "QA", model: job.qaModel, calls: shots + (job.kind === "video" ? extraTakes(job).length : 0) });
  if (job.tagModel) plan.push({ label: "Tags", model: job.tagModel, calls: tags });
  const extras = priceCallPlan(plan, rates);
  const unknown = (job.unknownTerms ?? []).map(label => ({ label, model: "", microUsd: null }));
  if (!extras.length && !unknown.length) return base;
  const add = sumLines([...extras, ...unknown]);
  const attempts = job.kind === "video" ? takeCount(settings.autoReshoot, settings.maxReshoots, settings.perJobCalls, extras.length + 1) : job.kind === "recast" ? takeCount(settings.autoRetry, settings.maxRetries, settings.perJobCalls, extras.length + 1) : 1;
  return { oneTake: base.oneTake === null || add === null ? null : base.oneTake + add, upTo: base.upTo === null || add === null ? null : base.upTo + add * attempts, lines: [...base.lines, ...extras, ...unknown], ...(unknown.length ? { unknownReasons: job.unknownTerms } : {}) };
}

const SHOTS = / · (\d+) shots$/;
/** One existing price total for a sequence, including each shot's resolved call plan. A line says how many shots it is for. */
export function combineEstimates(quotes: Estimate[]): Estimate {
  const sum = (values: Array<number | null>) => values.some(value => value === null) ? null : values.reduce<number>((total, value) => total + value!, 0);
  const groups = new Map<string, EstimateLine[]>();
  for (const quote of quotes) for (const line of quote.lines) { const label = `${line.label.replace(SHOTS, "")}${line.later ? "\u0000later" : ""}`; const rows = groups.get(label) ?? []; rows.push(line); groups.set(label, rows); }
  const lines = [...groups].map(([key, rows]) => [key.replace("\u0000later", ""), rows] as const).map(([label, rows]) => ({ label, rows, shots: rows.reduce((n, row) => n + Number(SHOTS.exec(row.label)?.[1] ?? 1), 0) })).map(({ label, rows, shots }) => ({ label: shots > 1 && ["Draft", "HD", "Upscale"].includes(label) ? `${label} · ${shots} shots` : label, model: rows.every(row => row.model === rows[0]!.model) ? rows[0]!.model : "", calls: rows.reduce((total, row) => total + (row.calls ?? 0), 0), units: rows.every(row => row.units !== undefined) ? rows.reduce((total, row) => total + row.units!, 0) : undefined, unit: rows.every(row => row.unit === rows[0]!.unit) ? rows[0]!.unit : undefined, microUsd: sum(rows.map(row => row.microUsd)), ...(rows.every(row => row.later) ? { later: true as const } : {}) }));
  return { oneTake: sum(quotes.map(quote => quote.oneTake)), upTo: sum(quotes.map(quote => quote.upTo)), lines };
}
