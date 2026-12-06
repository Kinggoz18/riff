import type { PlannedShot } from "./parse.js";

const sameCast = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((name) => b.some((other) => other.trim().toLowerCase() === name.trim().toLowerCase()));

/**
 * A continue shot starts from the last frame of the shot before it, so it only works when the camera setup stays the same.
 * Any other join becomes a hard cut: the first shot always, a different shot type, a different cast (when both say who is in
 * frame), and a camera that was moving when the shot before ended on a different move. Nothing else about a shot is changed.
 */
export function lintCuts<T extends Pick<PlannedShot, "cut" | "framing" | "cast" | "cameraPreset">>(shots: readonly T[]): T[] {
  return shots.map((shot, i) => {
    if (shot.cut !== "continue") return shot;
    const before = shots[i - 1];
    const jump =
      !before ||
      (Boolean(shot.framing) && Boolean(before.framing) && shot.framing !== before.framing) ||
      (shot.cast !== undefined && before.cast !== undefined && !sameCast(shot.cast, before.cast)) ||
      (shot.cameraPreset !== before.cameraPreset && (shot.cameraPreset ?? "static") !== "static" && (before.cameraPreset ?? "static") !== "static");
    return jump ? { ...shot, cut: "hard" as const } : shot;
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
