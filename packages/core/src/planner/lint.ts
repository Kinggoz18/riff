import type { PlannedShot } from "./parse.js";

const sameCast = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((name) => b.some((other) => other.trim().toLowerCase() === name.trim().toLowerCase()));

/**
 * A continue shot starts from the last frame of the shot before it, so it only works when the camera setup stays the same.
 * Any other join becomes a hard cut: the first shot always, a different shot type, a different cast (when both say who is in
 * frame), and a camera that was moving when the shot before ended on a different move. Nothing else about a shot is changed.
 */
export function lintCuts<T extends Pick<PlannedShot, "cut" | "framing" | "cast" | "cameraPreset">>(shots: readonly T[], /** Its shots are runs of angles that may carry on (`carriesOver`): each has cameras of its own, and somebody may leave between two of them. */ carry = false): T[] {
  return shots.map((shot, i) => {
    if (shot.cut !== "continue") return shot;
    const before = shots[i - 1];
    if (before && carry) return shot.cast?.some((name) => before.cast && !before.cast.some((other) => sameCast([name], [other]))) ? { ...shot, cut: "hard" as const } : shot;
    const jump =
      !before ||
      (Boolean(shot.framing) && Boolean(before.framing) && shot.framing !== before.framing) ||
      (shot.cast !== undefined && before.cast !== undefined && !sameCast(shot.cast, before.cast)) ||
      (shot.cameraPreset !== before.cameraPreset && (shot.cameraPreset ?? "static") !== "static" && (before.cameraPreset ?? "static") !== "static");
    return jump ? { ...shot, cut: "hard" as const } : shot;
  });
}

/**
 * How many shots in a row may start on the last frame of the one before. Each such clip is made from a frame of a clip, so it is a
 * little softer than the last and drifts a little further from the cast's pictures, and none of them can be made until the one before
 * it is: where a model refuses one, every shot after it waits.
 */
export const CARRY_MOST = 2;

/** The same shots with a cut wherever more than that would carry on in a row. */
export function restedCuts<T extends Pick<PlannedShot, "cut">>(shots: readonly T[]): T[] {
  let run = 0;
  return shots.map((shot) => {
    run = shot.cut === "continue" ? run + 1 : 0;
    if (run <= CARRY_MOST) return shot;
    run = 0;
    return { ...shot, cut: "hard" as const };
  });
}

/** The total length of a plan, in seconds. */
export function plannedRuntimeSec(shots: readonly { durationSec: number }[]): number {
  return shots.reduce((sum, shot) => sum + shot.durationSec, 0);
}

/**
 * A prompt that is too long for the model fails at render, so an over-long one is cut back here: whole sentences from the end
 * first, so what is kept still reads as written; a single over-long sentence is cut at a word.
 */
export function fitPromptLength(text: string, max: number): string {
  if (text.length <= max) return text;
  const sentences = text.match(/[^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$/g) ?? [text];
  let out = "";
  for (const sentence of sentences) {
    if ((out + sentence).trimEnd().length > max) break;
    out += sentence;
  }
  if (out.trim()) return out.trim();
  const cut = text.slice(0, max);
  return cut.slice(0, Math.max(cut.lastIndexOf(" "), 1)).trim();
}
