import type { Shot } from "@riff/core";

type Timed = Pick<Shot, "durationSec" | "trimInMs" | "trimOutMs">;

/** How much of a shot's clip the cut keeps, in seconds. */
export function keptSec(shot: Timed): number {
  const out = shot.trimOutMs ?? shot.durationSec * 1000;
  const kept = (out - shot.trimInMs) / 1000;
  return kept > 0 ? kept : shot.durationSec;
}

/**
 * The shots at the length the film plays them. A film cut to its own track plans where each shot stops, on the beat, before any
 * clip is made: counted at the length its clips are made at, it ran past the track and its cuts drifted off the beats. Every
 * other film is planned in whole shots, and a clip is cut once it is seen.
 */
export function playedLengths<T extends Timed>(shots: readonly T[], cutToTrack: boolean): T[] {
  return cutToTrack ? shots.map((shot) => ({ ...shot, durationSec: keptSec(shot) })) : [...shots];
}
