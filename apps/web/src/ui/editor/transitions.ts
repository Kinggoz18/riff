import { shotSpanMs, type ClipTransition } from "@riff/core";
import type { EditorShotView } from "./types";

export const TRANSITIONS: ReadonlyArray<{ value: ClipTransition["kind"]; label: string }> = [{ value: "fade", label: "Fade" }, { value: "dissolve", label: "Dissolve" }, { value: "wipeleft", label: "Wipe" }, { value: "slideup", label: "Slide up" }];

/** A transition in a few words: "Fade, 0.8 s". */
export const joinName = (join: ClipTransition) => `${TRANSITIONS.find(row => row.value === join.kind)?.label ?? "Transition"}, ${join.durationMs / 1000} s`;

/** After a trim: a transition its two clips are now too short for is gone, as the saved edit drops it. */
export function withFittingJoins(shots: EditorShotView[]): EditorShotView[] {
  return shots.map((shot, i) => {
    const ms = shot.effects?.transitionIn?.durationMs;
    if (!ms || (i > 0 && ms * 2 <= Math.min(shotSpanMs(shots[i - 1]!), shotSpanMs(shot)))) return shot;
    const { transitionIn: _dropped, ...effects } = shot.effects!;
    return { ...shot, effects, transitionMs: undefined };
  });
}
