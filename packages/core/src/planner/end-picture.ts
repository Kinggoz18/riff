import type { Shot } from "../types.js";
import { shotAsWritten } from "./as-written.js";
import { cameraStays } from "./coherence.js";

/** How a shot ends, from its "Ends with" line or its last beat. Empty when it says nothing about how it ends. */
export function endStateOf(shot: Shot): string {
  const line = /(?:^|\s)Ends with:\s*([^\n]+?)\.?(?:\n|$)/.exec(shot.prompt)?.[1]?.trim();
  return (line || (shotAsWritten(shot).spec?.beats?.at(-1) ?? "")).replace(/[.\s]+$/, "");
}

/** Whether a shot's camera ends where it began. */
const staysPut = (shot: Shot) => { const camera = shotAsWritten(shot).spec?.camera; return !camera?.open && cameraStays(shot.cameraPresetId, camera?.motion); };

/** The last frame of each finished clip, by its shot. */
export type LastFrames = Readonly<Record<string, string | undefined>>;
/** The picture that shows a shot's first frame, or what has to be made before there is one. */
export type FirstFrame = { assetId: string } | { waitsFor: "picture" | "clip"; shot: Shot };

/**
 * The picture that shows how a shot opens. Shot 1 and every hard cut open on their own. A shot that carries on from the one
 * before opens where that one ends: on its clip's last frame once it is made; before that, on the picture that clip will end
 * on, or on its first frame while its camera holds still and nobody comes in. After a camera that has moved, or someone who
 * has come in, only the clip itself can say.
 */
export function firstFrameOf(shot: Shot, shots: readonly Shot[], lastFrames: LastFrames = {}): FirstFrame {
  if (shot.startImageAssetId) return { assetId: shot.startImageAssetId };
  const before = shot.index === 0 || shot.cut === "hard" ? undefined : shots.find((row) => row.index === shot.index - 1);
  if (!before) return { waitsFor: "picture", shot };
  const ends = lastFrames[before.id] ?? before.endImageAssetId;
  if (ends) return { assetId: ends };
  return staysPut(before) && !before.spec?.blocking && !comesInPartway(before) ? firstFrameOf(before, shots, lastFrames) : { waitsFor: "clip", shot: before };
}

/** What a shot's end picture waits for, in one plain line. Null when it can be made now. */
export function endPictureWait(shot: Shot, shots: readonly Shot[], lastFrames: LastFrames = {}): string | null {
  if (shot.spec?.blocking) return "A blocked shot ends where its layout ends.";
  const first = firstFrameOf(shot, shots, lastFrames);
  if ("waitsFor" in first) {
    if (first.shot.id === shot.id) return "Make the shot's picture first.";
    return `Make shot ${first.shot.index + 1}'s ${first.waitsFor} first. This shot carries on from it.`;
  }
  return endStateOf(shot) ? null : "Say how the shot ends in its prompt first, for example: Ends with: she looks up.";
}

/**
 * Shots that get an end picture without being asked for one: they land on a pose, and their camera ends where it began. The
 * end picture is the first frame changed, so it shows the same view; a clip that was told to pan after someone and to end on
 * that view kept them where they stood.
 *
 * A shot that carries on from the one before gets one only where it is what shows who is in it: someone comes in partway, and
 * its video model takes a first and a last frame and no pictures of people (`framesOnly`). Without it the shot had to leave
 * the model the film is made on.
 *
 * A shot cut between angles ends on a view it did not begin with, in the middle of a move: pulled back to its first frame it
 * would stop fighting to get there.
 */
export function endPicturesDue(shots: readonly Shot[], opts: { framesOnly?: (shot: Shot) => boolean; lastFrames?: LastFrames } = {}): Shot[] {
  return shots.filter((shot) => !shot.endImageAssetId && !shot.spec?.angles?.length && staysPut(shot) && !endPictureWait(shot, shots, opts.lastFrames)
    && (Boolean(shot.startImageAssetId) || (comesInPartway(shot) && opts.framesOnly?.(shot) === true)));
}

/** Whether anyone the shot lists comes into frame after its first frame. */
export function comesInPartway(shot: Pick<Shot, "spec">): boolean {
  return (shot.spec?.subjects ?? []).some((row) => row.enters);
}
