import { playbookFor } from "../harness/profiles/index.js";
import { styleProfile, takesFastAction } from "../styles/profile.js";
import type { AngleTiming } from "./angles.js";
import { genreCraft, type GenreCraft } from "./genres.js";

/**
 * How a film is shot where its kind has a way of its own (`GenreCraft`): the genre says how, the style says whether it can be
 * drawn that way, and the video model says how many angles one clip may hold. Null for every other film, which each step then
 * treats as it treats them all.
 */
export type Craft = GenreCraft & {
  /** The most angles in one clip: one on a model that is not known to follow a list of them. */
  angles: number;
  /** A whole-body move (a flip, a fall, a body thrown) comes out as itself: the style draws it, or the model films it. */
  bigMoves: boolean;
};

export function craftFor(film: { genre?: string | null; stylePackId?: string | null; modelId?: string | null }): Craft | null {
  const craft = genreCraft(film.genre);
  if (!craft || !takesFastAction(film.stylePackId)) return null;
  const model = playbookFor(film.modelId);
  return { ...craft, angles: Math.max(1, model.clipShotsMax ?? 1), bigMoves: styleProfile(film.stylePackId).bigMoves || model.bigMoves };
}

/** The shortest an angle is asked to be where the film's kind says nothing: an eye or a hit still reads in it. */
const ANGLE_LEAST_SEC = 0.8;

/** How the angles of a film are timed: at the pace of a voice it already has, else at the one its kind is said at. */
export const angleTiming = (craft: GenreCraft | null, pace?: number | null): AngleTiming => ({ leastSec: craft?.angleLeastSec ?? ANGLE_LEAST_SEC, pace: pace && pace > 0 ? pace : craft?.linePace ?? null });
