import { integratedLoudness, type FinishSteps } from "@riff/core";
import { hasFilter } from "./bin.js";
import { probeMedia } from "./poster.js";
import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { flicker, labShift, measureClip, sampleFrames, type ClipMetrics } from "../media/metrics.js";
import { colourMatchFilters } from "./colour-match.js";
import { inTurns } from "./in-turns.js";
import { encodeHeld, FROM_ZERO, withSound } from "./sound.js";
import { runFfmpeg } from "./stitch.js";

/** Filters each step needs. A step whose filter is missing is skipped and reported. */
const NEEDS: Record<"loudness" | "grade" | "grain", readonly string[]> = {
  // Evened out, then held under its peak and measured as it is encoded (`encodeHeld`).
  loudness: ["loudnorm", "alimiter", "ebur128"],
  grade: ["eq"],
  grain: ["noise"],
};
/** Whether this ffmpeg has every filter a whole-edit step runs. */
export const canFinish = (step: keyof typeof NEEDS, has: (name: string) => boolean = hasFilter): boolean => NEEDS[step].every(has);

export const LOUDNESS_TARGET = { integrated: -14, truePeak: -1.5, range: 11 } as const;

export type FinishPlan = {
  videoFilters: string[];
  audioFilters: string[];
  applied: Array<keyof typeof NEEDS>;
  skipped: Array<{ step: keyof typeof NEEDS; reason: string }>;
};

/** Which of the whole-edit steps can run on this ffmpeg build and this footage. Pure apart from the filter probe. */
export function planFinish(steps: Pick<FinishSteps, "loudness" | "grade" | "grain">, opts: { seed: number; hasAudio: boolean; has?: (name: string) => boolean }): FinishPlan {
  const has = opts.has ?? hasFilter;
  const plan: FinishPlan = { videoFilters: [], audioFilters: [], applied: [], skipped: [] };
  const usable = (step: keyof typeof NEEDS): boolean => {
    const missing = NEEDS[step].find((name) => !has(name));
    if (missing) {
      plan.skipped.push({ step, reason: `this ffmpeg has no ${missing} filter` });
      return false;
    }
    return true;
  };
  // One grade, then grain last so the grain is not graded.
  if (steps.grade && usable("grade")) {
    plan.videoFilters.push("eq=contrast=1.04:saturation=1.06:gamma=0.98");
    plan.applied.push("grade");
  }
  if (steps.grain && usable("grain")) {
    plan.videoFilters.push(`noise=alls=3:allf=t:all_seed=${Math.abs(Math.trunc(opts.seed)) % 2_147_483_647}`);
    plan.applied.push("grain");
  }
  if (steps.loudness) {
    if (!opts.hasAudio) plan.skipped.push({ step: "loudness", reason: "the edit has no sound" });
    else if (usable("loudness")) {
      plan.audioFilters.push(`loudnorm=I=${LOUDNESS_TARGET.integrated}:TP=${LOUDNESS_TARGET.truePeak}:LRA=${LOUDNESS_TARGET.range}`);
      plan.applied.push("loudness");
    }
  }
  return plan;
}

/** Re-encode the stitched edit once with the whole-edit steps. The picture keeps its size and clock. */
export async function finishEdit(input: string, output: string, steps: Pick<FinishSteps, "loudness" | "grade" | "grain">, opts: { seed: number; signal: AbortSignal; onProgress?: (fraction: number) => void; faststart?: boolean; /** Tests: extra picture filters appended after the planned ones. */ extraVideoFilters?: string[] }): Promise<FinishPlan> {
  const probe = await probeMedia(input);
  const plan = planFinish(steps, { seed: opts.seed, hasAudio: probe.hasAudio === true });
  if (opts.extraVideoFilters?.length) { plan.videoFilters.push(...opts.extraVideoFilters); plan.applied.push("grade"); }
  if (plan.applied.length === 0) return plan;
  // Evening out goes along with the picture, into a file of its own. The sound is encoded from that until it comes out right, and the
  // picture only once.
  const beside = plan.audioFilters.length ? { picture: `${output}.picture.mp4`, even: `${output}.wav`, sound: `${output}.m4a` } : null;
  const args = ["-y", "-nostats", "-threads", "1", "-i", input];
  if (plan.videoFilters.length) args.push("-vf", plan.videoFilters.join(","));
  // Grain is costly to encode: at a slower setting the same picture took twice the time and twice the file, and a long film ran out of time.
  args.push("-c:v", "libx264", "-crf", "18", "-preset", "veryfast", "-threads", "3", "-pix_fmt", "yuv420p", "-r", "30", "-video_track_timescale", "90000");
  if (probe.hasAudio && !beside) args.push("-c:a", "aac", "-ar", "48000", "-ac", "2"); else args.push("-an");
  if (opts.faststart !== false && !beside) args.push("-movflags", "+faststart");
  args.push("-progress", "pipe:1", beside?.picture ?? output);
  if (beside) args.push("-vn", "-af", `${FROM_ZERO},${plan.audioFilters.join(",")},aresample=48000,ebur128`, "-ac", "2", "-c:a", "pcm_s24le", beside.even);
  try {
    const lufs = integratedLoudness(await runFfmpeg(args, { signal: opts.signal, onProgress: opts.onProgress, durationMs: (probe.durationSec ?? 0) * 1000 }));
    if (!beside) return plan;
    await encodeHeld(beside.even, beside.sound, lufs === null ? 0 : LOUDNESS_TARGET.integrated - lufs, { target: LOUDNESS_TARGET.integrated, signal: opts.signal });
    await withSound(beside.picture, beside.sound, output, { faststart: opts.faststart !== false, signal: opts.signal });
    return plan;
  } finally {
    if (beside) await Promise.all(Object.values(beside).map((path) => rm(path, { force: true })));
  }
}

export type ClipFilterPlan = {
  /** One entry per input, in order. */
  filters: Array<{ pre?: string[]; post?: string[] } | undefined>;
  applied: string[];
  skipped: Array<{ step: string; reason: string }>;
};

/** Per-clip steps that run before the join. Colour is matched to the reference clip (the first by default). */
/** A clip whose brightness deviates from its neighbours by more than this share of its level gets deflickered (a proposal, tuned on fixtures). */
export const DEFLICKER_THRESHOLD = 0.02;

export async function planClipFinish(paths: readonly string[], steps: Pick<FinishSteps, "colourMatch" | "deflicker">, opts: { signal?: AbortSignal; referenceIndex?: number; has?: (name: string) => boolean; grades?: readonly boolean[] } = {}): Promise<ClipFilterPlan> {
  const has = opts.has ?? hasFilter;
  const plan: ClipFilterPlan = { filters: paths.map(() => undefined), applied: [], skipped: [] };
  if (steps.deflicker) {
    if (!has("deflicker")) plan.skipped.push({ step: "deflicker", reason: "this ffmpeg has no deflicker filter" });
    else {
      // Flicker can start late, so a second window from the middle of the clip is read too; the worse of the two counts.
      const measured = await inTurns(paths, async (path) => {
        const length = (await probeMedia(path)).durationSec ?? 0;
        const windows = [0, ...(length > 6 ? [Math.max(2, length / 2 - 1)] : [])];
        const values = await Promise.all(windows.map(async (startSec) => flicker(await sampleFrames(path, { fps: 12, seconds: 2, width: 96, startSec, signal: opts.signal }))));
        return Math.max(...values);
      }, 1);
      measured.forEach((value, i) => {
        if (value > DEFLICKER_THRESHOLD) plan.filters[i] = { ...plan.filters[i], pre: [...(plan.filters[i]?.pre ?? []), "deflicker=mode=pm:size=5"] };
      });
      if (measured.some((value) => value > DEFLICKER_THRESHOLD)) plan.applied.push("deflicker");
    }
  }
  if (steps.colourMatch) {
    if (paths.length < 2) plan.skipped.push({ step: "colourMatch", reason: "there is only one clip" });
    else if (!has("colorchannelmixer")) plan.skipped.push({ step: "colourMatch", reason: "this ffmpeg has no colorchannelmixer filter" });
    else {
      const matched = await colourMatchFilters(paths, opts.referenceIndex ?? 0, opts.signal);
      matched.forEach((filter, i) => {
        if (filter) plan.filters[i] = { ...plan.filters[i], post: [...(plan.filters[i]?.post ?? []), filter] };
      });
      if (matched.some(Boolean)) plan.applied.push("colourMatch");
    }
  }
  if (opts.grades?.some(Boolean)) {
    const grade = planFinish({ grade: true, grain: false, loudness: false }, { seed: 0, hasAudio: false, has });
    paths.forEach((_, i) => {
      if (opts.grades?.[i] && grade.videoFilters.length) plan.filters[i] = { ...plan.filters[i], post: [...(plan.filters[i]?.post ?? []), ...grade.videoFilters] };
    });
    plan.applied.push(...grade.applied);
    plan.skipped.push(...grade.skipped);
  }
  if (plan.filters.some(Boolean)) await guardClipFilters(paths, plan, { signal: opts.signal });
  return plan;
}

/**
 * Per-clip steps have no baseline file once the edit is joined, so each filtered clip is tried on its first two seconds
 * first: the same encode with and without the filters, judged by the same guards as the whole-edit pass. A clip whose
 * filters would harm it keeps its own picture, and the step is reported as skipped for that clip.
 */
export async function guardClipFilters(paths: readonly string[], plan: ClipFilterPlan, opts: { signal?: AbortSignal } = {}): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), "riff-clipguard-"));
  try {
    for (const [i, path] of paths.entries()) {
      const filters = plan.filters[i];
      const chain = [...(filters?.pre ?? []), ...(filters?.post ?? [])];
      if (!chain.length) continue;
      const encode = (name: string, vf: string[]) => runFfmpeg(["-y", "-t", "2", "-i", path, ...(vf.length ? ["-vf", vf.join(",")] : []), "-an", "-c:v", "libx264", "-crf", "16", "-preset", "veryfast", "-pix_fmt", "yuv420p", join(dir, name)], { signal: opts.signal }).then(() => join(dir, name));
      const [plain, tried] = [await encode(`plain-${i}.mp4`, []), await encode(`tried-${i}.mp4`, chain)];
      // Moving the colour is what a match is for (and it is bounded when the gains are chosen), so only detail and flicker are judged here.
      const failed = judgeFinish(await measureClip(plain, opts.signal), await measureClip(tried, opts.signal)).find((row) => !row.ok && row.guard !== "colour");
      if (failed) {
        plan.filters[i] = undefined;
        plan.skipped.push({ step: `clip ${i + 1}`, reason: failed.guard === "detail" ? "it would soften the picture" : "it would add flicker" });
      }
    }
    if (!plan.filters.some(Boolean)) plan.applied.length = 0;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** What a finishing pass must not make worse. Thresholds are proposals, tuned on fixtures. */
export const FINISH_GUARDS = {
  /** The picture may lose at most 15 percent of its fine detail. */
  sharpnessKeep: 0.85,
  /** Flicker may rise by at most a quarter, plus a small floor so a steady clip is not judged on noise. */
  flickerRise: 1.25,
  flickerFloor: 0.005,
  /** The average colour may move at most this many Lab units. */
  labShiftMax: 8,
} as const;

export type GuardResult = { guard: "detail" | "flicker" | "colour"; ok: boolean; before: number; after: number };

export function judgeFinish(before: ClipMetrics, after: ClipMetrics): GuardResult[] {
  return [
    { guard: "detail", ok: before.sharpness === 0 || after.sharpness >= before.sharpness * FINISH_GUARDS.sharpnessKeep, before: before.sharpness, after: after.sharpness },
    { guard: "flicker", ok: after.flicker <= before.flicker * FINISH_GUARDS.flickerRise + FINISH_GUARDS.flickerFloor, before: before.flicker, after: after.flicker },
    { guard: "colour", ok: labShift(before.lab, after.lab) <= FINISH_GUARDS.labShiftMax, before: 0, after: labShift(before.lab, after.lab) },
  ];
}

const GUARD_LINE: Record<GuardResult["guard"], string> = {
  detail: "Kept the original picture: finishing softened it.",
  flicker: "Kept the original picture: finishing made it flicker.",
  colour: "Kept the original colour: finishing moved it too far.",
};

export type GuardedFinish = {
  plan: FinishPlan;
  /** True when `output` holds a finished file; false when the pre-step file should be used as it is. */
  produced: boolean;
  guards: GuardResult[];
  rolledBack: boolean;
  /** One plain line for the export, or null when nothing was rolled back. */
  line: string | null;
};

/**
 * Finish the edit, then check the result against the file it started from. A picture step that harms the picture is dropped
 * and only the sound step is kept. The pre-step file is never modified, so a rollback costs nothing but the second encode.
 */
export async function finishWithGuard(input: string, output: string, steps: Pick<FinishSteps, "loudness" | "grade" | "grain">, opts: { seed: number; signal: AbortSignal; onProgress?: (fraction: number) => void; faststart?: boolean; extraVideoFilters?: string[] }): Promise<GuardedFinish> {
  const trial = `${output}.trial.mp4`;
  const plan = await finishEdit(input, trial, steps, opts);
  if (plan.applied.length === 0) return { plan, produced: false, guards: [], rolledBack: false, line: null };
  const pictureSteps = plan.applied.some((step) => step === "grade" || step === "grain");
  if (!pictureSteps) {
    await rename(trial, output);
    return { plan, produced: true, guards: [], rolledBack: false, line: null };
  }
  const guards = judgeFinish(await measureClip(input, opts.signal), await measureClip(trial, opts.signal));
  const failed = guards.find((row) => !row.ok);
  if (!failed) {
    await rename(trial, output);
    return { plan, produced: true, guards, rolledBack: false, line: null };
  }
  await rm(trial, { force: true });
  const keepSound = steps.loudness && plan.applied.includes("loudness");
  if (!keepSound) return { plan, produced: false, guards, rolledBack: true, line: GUARD_LINE[failed.guard] };
  const soundOnly = await finishEdit(input, output, { loudness: true, grade: false, grain: false }, { seed: opts.seed, signal: opts.signal, ...(opts.faststart !== undefined ? { faststart: opts.faststart } : {}) });
  return { plan: soundOnly, produced: soundOnly.applied.length > 0, guards, rolledBack: true, line: GUARD_LINE[failed.guard] };
}
