import { editUnits, type EditOp } from "../jobs/edit.js";
import type { ModelOverride } from "../router/override.js";
import type { Shot } from "../types.js";

/**
 * What the price of each step of a film is asked with, in one place. The Planner's screen and the tools an AI app calls ask the
 * same question for the same shots, so a film costs the same whoever makes it.
 */

/** Pictures: how many are made, on the film's own picture model where it has one. Each is looked at once. */
export function picturesQuote(ask: { count: number; hasReferences: boolean }, model: ModelOverride | null = null) {
  return { kind: "image", count: ask.count, hasReferences: ask.hasReferences, pictureCheck: true, ...(model ? { modelOverride: model } : {}) };
}

/** The lengths of the shots that may get extra takes (Settings, Quality). A shot the next one carries on from gets one. */
const extraTakesSec = (shots: readonly Shot[], film: readonly Shot[]) =>
  shots.filter((shot) => film.find((row) => row.index === shot.index + 1)?.cut !== "continue").map((shot) => shot.spec?.route?.madeSec || shot.durationSec);

/** Clips of these shots of a film: drafts (`video`) or HD (`hd`). Each is priced on the model its shot goes to. */
export function clipsQuote(shots: readonly Shot[], film: readonly Shot[], opts: { kind?: "video" | "hd"; hasAudio: boolean }) {
  const kind = opts.kind ?? "video";
  return {
    kind, ...(kind === "video" ? { takeShotsSec: extraTakesSec(shots, film) } : {}),
    shotIds: shots.map((shot) => shot.id), shotRevision: shots.map((shot) => shot.updatedAt).join(","), shots: shots.length,
    durationSec: shots[0]?.durationSec ?? 4, durationsSec: shots.map((shot) => shot.durationSec), hasReferences: shots.some((shot) => shot.references.length > 0), hasAudio: opts.hasAudio,
  };
}

/** One edit for each of several clips, by their lengths: each is billed for its own seconds. */
function clipEditsQuote(op: EditOp, clipsSec: readonly number[]) {
  const durationsSec = clipsSec.map((durationSec) => editUnits({ op, seconds: null, durationSec }));
  return { kind: "edit", op, count: durationsSec.length, durationSec: durationsSec[0] ?? 1, durationsSec };
}

/** Ambience and effects for the clips with no sound of their own, each as long as the clip it is made for. */
export const soundsQuote = (clipsSec: readonly number[]) => clipEditsQuote("sfx", clipsSec);

/** Mouths synced to their voices, on clips of these lengths. */
export const lipSyncsQuote = (clipsSec: readonly number[]) => clipEditsQuote("lipsync", clipsSec);

/** One instrumental bed under the whole cut. */
export function musicQuote(seconds: number) {
  return { kind: "edit", op: "music", count: 1, durationSec: Math.max(1, seconds) };
}
