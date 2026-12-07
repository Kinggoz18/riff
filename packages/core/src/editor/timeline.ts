export type TimelineShot = {
  trimInMs: number;
  trimOutMs: number | null;
  durationMs: number;
  /** Playback speed (1 when absent). Shortens or lengthens the clip on the edit. */
  speed?: number;
  /** Overlap with the previous clip from its transition. */
  transitionMs?: number;
};

/** Length on the edit, after speed. */
export function shotSpanMs(shot: TimelineShot): number {
  const duration = Math.max(0, shot.durationMs);
  const start = Math.min(Math.max(0, shot.trimInMs), duration);
  const end = shot.trimOutMs === null ? duration : Math.min(duration, Math.max(0, shot.trimOutMs));
  return Math.round(Math.max(0, end - start) / (shot.speed || 1));
}

/** Where each clip begins on the edit: transitions pull a clip back over the one before it. */
export function clipStartsMs(shots: TimelineShot[]): number[] {
  const starts: number[] = [];
  let at = 0;
  shots.forEach((shot, index) => {
    if (index > 0) at -= Math.min(shot.transitionMs ?? 0, at);
    starts.push(at);
    at += shotSpanMs(shot);
  });
  return starts;
}

export function timelineDuration(shots: TimelineShot[]): number {
  if (!shots.length) return 0;
  const last = shots.length - 1;
  return clipStartsMs(shots)[last]! + shotSpanMs(shots[last]!);
}

/** Preserve a selected source frame while its sequence offset or source range changes. */
export function positionInSequence(shots: Array<TimelineShot & { id: string }>, clipId: string, sourceMs: number): { sourceMs: number; timelineMs: number } | null {
  const index = shots.findIndex(shot => shot.id === clipId);
  const shot = shots[index]; if (!shot || shotSpanMs(shot) < 1) return null;
  const start = Math.max(0, shot.trimInMs); const end = shot.trimOutMs ?? shot.durationMs;
  const source = Math.max(start, Math.min(end - 1, Number.isFinite(sourceMs) ? Math.round(sourceMs) : start));
  return { sourceMs: source, timelineMs: clipStartsMs(shots)[index]! + Math.round((source - start) / (shot.speed || 1)) };
}

export type PlayableShot = {
  id: string;
  assetId?: string | null;
  missing?: boolean;
};

/** Next clip that can play after `currentId`. Skips empty and missing blocks. */
export function nextPlayableShotId(shots: PlayableShot[], currentId: string): string | null {
  const i = shots.findIndex((shot) => shot.id === currentId);
  if (i < 0) return null;
  for (let j = i + 1; j < shots.length; j++) {
    const shot = shots[j];
    if (!shot || shot.missing || !shot.assetId) continue;
    return shot.id;
  }
  return null;
}

export function clampTrim(
  shot: TimelineShot,
  next: { inMs?: number; outMs?: number | null },
): { trimInMs: number; trimOutMs: number | null } {
  const duration = Math.max(0, shot.durationMs);
  let inMs = next.inMs ?? shot.trimInMs;
  let outMs = next.outMs === undefined ? shot.trimOutMs : next.outMs;
  inMs = Math.min(Math.max(0, Math.round(inMs)), duration);
  if (outMs === null) return { trimInMs: Math.min(inMs, Math.max(0, duration - 1)), trimOutMs: null };
  outMs = Math.min(Math.max(0, Math.round(outMs)), duration);
  if (outMs <= inMs) {
    if (next.inMs !== undefined) inMs = Math.min(inMs, Math.max(0, outMs - 1));
    else outMs = Math.min(duration, inMs + 1);
  }
  if (outMs <= inMs) return { trimInMs: inMs, trimOutMs: duration > inMs ? duration : null };
  return { trimInMs: inMs, trimOutMs: outMs };
}

/** The frame rate a finished cut is made at (the stitch step's output), so the Editor's playhead steps and snaps by its frames. */
export const SEQUENCE_FPS = 30;

/** A time on the sequence, moved to the nearest frame of `SEQUENCE_FPS`. */
export function snapToFrame(ms: number): number {
  const frame = 1000 / SEQUENCE_FPS;
  return Math.round(Math.round(Math.max(0, ms) / frame) * frame);
}

/** In/out labels: `0:00.0`. */
export function formatTrimTc(ms: number): string {
  const total = Math.max(0, ms) / 1000;
  const min = Math.floor(total / 60);
  const sec = total - min * 60;
  const secText = sec.toFixed(1).padStart(4, "0");
  return `${min}:${secText}`;
}
