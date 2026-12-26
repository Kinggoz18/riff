import { sampleFrames, rgbToLab, type Frame } from "../media/metrics.js";
import { inTurns } from "./in-turns.js";

export type RgbMean = { r: number; g: number; b: number };

/** Mean of each channel over frames, 0 to 255. */
export function rgbMeans(frames: readonly Frame[]): RgbMean {
  let n = 0, r = 0, g = 0, b = 0;
  for (const frame of frames) {
    for (let i = 0; i < frame.rgb.length; i += 3) { r += frame.rgb[i]!; g += frame.rgb[i + 1]!; b += frame.rgb[i + 2]!; n += 1; }
  }
  return n ? { r: r / n, g: g / n, b: b / n } : { r: 0, g: 0, b: 0 };
}

const MIN_GAIN = 0.8;
const MAX_GAIN = 1.25;
/** Below this mean lightness a clip is too dark to read a colour from. */
const DARK_L = 8;
/** Gains this close to 1 are not worth a filter. */
const NEGLIGIBLE = 0.015;

/** A match that would move a clip's average colour further than this (Lab units) is left out: it would change the clip more than it joins it to its neighbours. */
export const MAX_MATCH_SHIFT = 20;

/** Lab distance between a clip's average colour and the same colour after the gains. */
export function matchShift(clip: RgbMean, gains: RgbMean): number {
  const a = rgbToLab(clip.r, clip.g, clip.b);
  const b = rgbToLab(Math.min(255, clip.r * gains.r), Math.min(255, clip.g * gains.g), Math.min(255, clip.b * gains.b));
  return Math.hypot(a.l - b.l, a.a - b.a, a.b - b.b);
}

/** Two colours further apart than this once both are equally bright (Lab units) are two lights: a white moon and a red one. */
export const MAX_LIGHT_APART = 20;

/** How far apart two colours are in tint alone. In the dark every colour is close to every other, so both are read as if equally bright. */
export function lightApart(one: RgbMean, other: RgbMean): number {
  const tint = (c: RgbMean) => { const lab = rgbToLab(c.r, c.g, c.b), even = 66 / (lab.l + 16); return { a: lab.a * even, b: lab.b * even }; };
  const x = tint(one), y = tint(other);
  return Math.hypot(x.a - y.a, x.b - y.b);
}

const tooDark = (c: RgbMean) => rgbToLab(c.r, c.g, c.b).l < DARK_L;
/** Whether every frame that can be read is in the reference's light. A clip whose light turns on the way is in two, and its average in neither. */
const inOneLight = (frames: readonly RgbMean[], ref: RgbMean) => frames.every((frame) => tooDark(frame) || lightApart(frame, ref) <= MAX_LIGHT_APART);

/** Per-channel gains that move a clip's average colour onto the reference's. Null when the clip should be left alone. */
export function matchGains(clip: RgbMean, ref: RgbMean): RgbMean | null {
  if (tooDark(clip) || tooDark(ref) || lightApart(clip, ref) > MAX_LIGHT_APART) return null;
  // Judged on the whole way to the reference, before the gains are held in: held first, a night beside a day moved no further
  // than the most a gain may do, so it always passed, and was brightened toward a scene it is not in.
  if (matchShift(clip, { r: ref.r / Math.max(1, clip.r), g: ref.g / Math.max(1, clip.g), b: ref.b / Math.max(1, clip.b) }) > MAX_MATCH_SHIFT) return null;
  const gain = (c: number, r: number) => Math.min(MAX_GAIN, Math.max(MIN_GAIN, r / Math.max(1, c)));
  const out = { r: gain(clip.r, ref.r), g: gain(clip.g, ref.g), b: gain(clip.b, ref.b) };
  return [out.r, out.g, out.b].every((v) => Math.abs(v - 1) < NEGLIGIBLE) ? null : out;
}

export function gainFilter(gains: RgbMean | null): string | null {
  if (!gains) return null;
  const f = (v: number) => v.toFixed(4);
  return `colorchannelmixer=rr=${f(gains.r)}:gg=${f(gains.g)}:bb=${f(gains.b)}`;
}

/** One filter (or null) per clip that moves its colour toward the reference clip. The reference itself gets null, and so does a clip in another light. */
export async function colourMatchFilters(paths: readonly string[], referenceIndex = 0, signal?: AbortSignal): Promise<Array<string | null>> {
  if (paths.length < 2) return paths.map(() => null);
  const seen = await inTurns(paths, async (path) => {
    const frames = await sampleFrames(path, { count: 5, width: 64, signal });
    return frames.length ? { mean: rgbMeans(frames), frames: frames.map((frame) => rgbMeans([frame])) } : null;
  });
  const ref = seen[Math.min(Math.max(0, referenceIndex), seen.length - 1)] ?? null;
  if (!ref || !inOneLight(ref.frames, ref.mean)) return paths.map(() => null);
  return seen.map((clip, i) => (i === referenceIndex || !clip || !inOneLight(clip.frames, ref.mean) ? null : gainFilter(matchGains(clip.mean, ref.mean))));
}
