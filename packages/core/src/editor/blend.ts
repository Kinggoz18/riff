import type { ClipEffects, TransitionKind } from "./effects.js";
import { shotSpanMs, type TimelineShot } from "./timeline.js";

/**
 * A transition as the finished cut has it, for the Editor's preview: where two clips overlap, what each of them is showing at
 * a moment of the overlap, and how the two are drawn and heard. The export makes the same thing with ffmpeg's `xfade` and
 * `acrossfade` (the stitch step), so what is written here follows those filters and not a look of its own.
 */

export type BlendClip = TimelineShot & { effects?: Pick<ClipEffects, "transitionIn"> };

export type Blend = {
  /** Whether the clip asked about is coming in over the one before it, or going out under the one after it. */
  side: "in" | "out";
  kind: TransitionKind;
  /** How long the overlap lasts on the edit. */
  ms: number;
  /** 0 is all of the first clip, 1 is all of the second. */
  progress: number;
  /** What the other clip is showing, in its own time. */
  otherMs: number;
};

const outMs = (clip: TimelineShot) => clip.trimOutMs ?? clip.durationMs;
const overlapOf = (before: TimelineShot, clip: TimelineShot) => Math.max(0, Math.min(clip.transitionMs ?? 0, shotSpanMs(before), shotSpanMs(clip)));

/** How long a clip overlaps the one before it on the edit: its transition, and never longer than either clip. */
export function overlapMs(shots: readonly TimelineShot[], index: number): number {
  const before = shots[index - 1], clip = shots[index];
  return before && clip ? overlapOf(before, clip) : 0;
}

/** The first moment of a clip, in its own time, that is all its own: its start, or where its transition is over. */
export function firstWholeMs(shots: readonly TimelineShot[], index: number): number {
  const clip = shots[index];
  if (!clip) return 0;
  return Math.min(outMs(clip) - 1, clip.trimInMs + Math.round(overlapMs(shots, index) * (clip.speed || 1)));
}

/** A clip's own time is kept in whole milliseconds, so the end of an overlap may fall a millisecond or two short of it. */
const ROUNDED_MS = 2;

/** The transition a clip is in the middle of at `sourceMs` of its own time, with what its neighbour is showing. Null outside one. */
export function blendAt(before: BlendClip | null | undefined, clip: BlendClip, after: BlendClip | null | undefined, sourceMs: number): Blend | null {
  const at = (sourceMs - clip.trimInMs) / (clip.speed || 1);
  const own = clip.effects?.transitionIn;
  if (before && own) {
    const ms = overlapOf(before, clip);
    if (ms > 0 && at < ms - ROUNDED_MS) {
      const progress = Math.max(0, at) / ms;
      return { side: "in", kind: own.kind, ms, progress, otherMs: outMs(before) - (1 - progress) * ms * (before.speed || 1) };
    }
  }
  const next = after?.effects?.transitionIn;
  if (after && next) {
    const ms = overlapOf(clip, after), start = shotSpanMs(clip) - ms;
    if (ms > 0 && at >= start) {
      const progress = Math.min(1, (at - start) / ms);
      return { side: "out", kind: next.kind, ms, progress, otherMs: after.trimInMs + progress * ms * (after.speed || 1) };
    }
  }
  return null;
}

export type BlendLook = {
  /** The clip going out, drawn first. `up`: how far it has slid off the top, as a share of the picture's height. */
  under: { up: number };
  /** The clip coming in, drawn over it. `cutLeft`: the share of its width still hidden at the left. `down`: how far below its place it still is. */
  over: { opacity: number; cutLeft: number; down: number };
  /** Each speck of the picture turns from one clip to the other at once, at its own moment (`speckle`). */
  speckled: boolean;
  /** How loud each clip is, on top of its own volume. */
  sound: { under: number; over: number };
};

/** How the two clips of a transition are drawn and heard at a moment of it. */
export function blendLook(kind: TransitionKind, progress: number): BlendLook {
  const p = Math.min(1, Math.max(0, progress)), left = 1 - p;
  return {
    under: { up: kind === "slideup" ? p : 0 },
    over: { opacity: kind === "fade" ? p : 1, cutLeft: kind === "wipeleft" ? left : 0, down: kind === "slideup" ? left : 0 },
    speckled: kind === "dissolve",
    sound: { under: left, over: p },
  };
}

const f32 = Math.fround, ACROSS = f32(12.9898), DOWN = f32(78.233), SPREAD = f32(43758.545);

/**
 * When a speck of a dissolve turns to the next clip, as a share of its length. ffmpeg's own pattern, worked out in the
 * single-precision numbers it uses, so the specks that turn first here are the ones that turn first in the export.
 */
export function speckle(x: number, y: number): number {
  const value = f32(f32(Math.sin(f32(f32(x * ACROSS) + f32(y * DOWN)))) * SPREAD);
  return value - Math.floor(value);
}
