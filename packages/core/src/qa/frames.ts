import { FRAME_SAMPLE_FPS } from "../provider/frames.js";

/**
 * What the check sends the vision model. The clip itself when the model's schema takes a video; otherwise as many evenly spaced
 * frames as the model takes beside the shot's own pictures, plus one each side of every planned cut. The counts follow the
 * model; the only fallback, for a model that lists no picture limit, is one frame per second of clip.
 */

/** One frame per second of clip, used only when the vision model lists no picture limit. */
export const QA_FRAME_FALLBACK_FPS = FRAME_SAMPLE_FPS;

/** How far each side of a planned cut the extra frames are taken, at most. */
export const QA_CUT_FRAME_GAP_SEC = 0.2;

export type QaPictureSplit = { frames: number; references: number };

/**
 * Shares the vision model's picture room between the take's frames and the shot's pictures. The frames get at least half
 * the room, the pictures what they need of the rest, and the frames take anything left over. `pictureRoom` is null when the
 * model lists no limit.
 */
export function qaPictureSplit(opts: { pictureRoom: number | null; references: number; durationSec: number; cuts?: number }): QaPictureSplit {
  const cutFrames = 2 * Math.max(0, opts.cuts ?? 0);
  if (opts.pictureRoom === null || !Number.isFinite(opts.pictureRoom)) {
    return { frames: Math.max(1, Math.ceil(Math.max(0, opts.durationSec) * QA_FRAME_FALLBACK_FPS)) + cutFrames, references: opts.references };
  }
  const room = Math.max(1, Math.floor(opts.pictureRoom));
  const minFrames = Math.ceil(room / 2);
  const references = Math.min(opts.references, room - minFrames);
  return { frames: room - references, references };
}

/**
 * Seconds to take frames at: `count` minus the cut frames spread evenly (the middle of each equal slice), plus one just
 * before and one just after each planned cut. Sorted, unique, and inside the clip.
 */
export function qaFrameTimes(opts: { durationSec: number; count: number; cuts?: readonly number[] }): number[] {
  const duration = Math.max(0, opts.durationSec);
  if (!(duration > 0) || opts.count < 1) return [];
  const cuts = (opts.cuts ?? []).filter((t) => t > 0 && t < duration);
  const around = cuts.length && 2 * cuts.length < opts.count ? cuts : [];
  const even = Math.max(1, opts.count - 2 * around.length);
  const times = Array.from({ length: even }, (_, i) => ((i + 0.5) / even) * duration);
  for (const t of around) {
    const gap = Math.min(QA_CUT_FRAME_GAP_SEC, t / 2, (duration - t) / 2);
    times.push(t - gap, t + gap);
  }
  const rounded = times.map((t) => Math.round(t * 1000) / 1000);
  return [...new Set(rounded)].sort((a, b) => a - b);
}

/** The label the vision model sees for a frame. */
export function qaFrameLabel(atSec: number): string {
  return `frame at ${atSec.toFixed(1)} s`;
}
