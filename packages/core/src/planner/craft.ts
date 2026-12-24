import { playbookFor } from "../harness/profiles/index.js";
import { styleProfile, takesFastAction } from "../styles/profile.js";
import type { AngleTiming } from "./angles.js";
import { ACTION_CRAFT } from "./moving-crafts.js";
import { GENRES, genreCraft, READ_GENRES, type GenreCraft } from "./genres.js";
import { PLAN_TEMPLATES, planTemplate } from "./templates.js";

/**
 * How a film is shot where its kind has a way of its own (`GenreCraft`): the format or the genre says how, the style says whether
 * it can be drawn that way, and the video model says how many angles one clip may hold. Null for every other film, which each step
 * then treats as it treats them all.
 */
export type Craft = GenreCraft & {
  /** The most angles in one clip: one on a model that is not known to follow a list of them. */
  angles: number;
  /** The angles are counted in whole seconds, as the model takes them. */
  wholeSeconds: boolean;
  /** A whole-body move (a flip, a fall, a body thrown) comes out as itself: the style draws it, or the model films it. */
  bigMoves: boolean;
};

/**
 * Whether a style can carry a kind of film. Bodies thrown about need footage or a style with a way of its own for that. A creator
 * holding the camera, light sliding over a product and hands at work need footage, or a render that moves as smoothly: drawn
 * artwork and clay hold their poses, and are planned as they always are.
 */
const carries = (stylePackId: string | null | undefined, craft: GenreCraft): boolean => (craft.fast ? takesFastAction(stylePackId) : ["live", "render"].includes(styleProfile(stylePackId).medium));

export function craftFor(film: { format?: string | null; genre?: string | null; stylePackId?: string | null; modelId?: string | null; /** The longest clip the model makes, by its own schema. */ longestSec?: number | null }): Craft | null {
  // How somebody films themselves, or shows a product at work, holds whatever happens in it: the format comes first. A format
  // that says for itself how it is shot (cut to a track, made of brought photos) is made into a fight and nothing else.
  const template = planTemplate(film.format), own = !film.format || template?.anyKind === true;
  const genre = genreCraft(film.genre), craft = template?.craft ?? (own || genre === ACTION_CRAFT ? genre : null);
  return craft && carries(film.stylePackId, craft) ? onModel(craft, film) : null;
}

/** A kind's record as it can be made in this style on this model. */
function onModel(craft: GenreCraft, film: { stylePackId?: string | null; modelId?: string | null; longestSec?: number | null }): Craft {
  const model = playbookFor(film.modelId), style = styleProfile(film.stylePackId);
  const longest = film.longestSec ?? model.clipSecondsMax ?? Number.POSITIVE_INFINITY, least = model.shotLeastSec ?? 0;
  // A maker that asks for fast action clip by clip is given it so, whatever else its clips can hold.
  const angles = craft.fast && model.fastApart ? 1 : Math.max(1, model.clipShotsMax ?? 1);
  return {
    ...craft, angles, wholeSeconds: angles > 1 && model.shotWholeSec, bigMoves: style.bigMoves || model.bigMoves,
    runSec: Math.min(craft.runSec, longest), angleSec: Math.max(craft.angleSec, angles > 1 ? least : 0), angleLeastSec: Math.max(craft.angleLeastSec, angles > 1 ? least : 0),
    ...(craft.inLife && style.medium === "live" ? { building: [...craft.building, ...craft.inLife] } : {}),
  };
}

const CRAFTS = new Map([...GENRES, ...READ_GENRES, ...PLAN_TEMPLATES].flatMap((row) => (row.craft ? [[row.craft.id, row.craft] as const] : [])));

/**
 * The record a shot was planned by, from the shot itself: every step after the plan reads the same one, whatever is chosen for the
 * film since. A shot cut between angles that does not say is a fight's, the first kind that was. Null for a shot of a single view.
 */
export function shotCraft(spec: { craft?: string; angles?: readonly unknown[] } | null | undefined): GenreCraft | null {
  if (!spec?.angles?.length) return null;
  return (spec.craft && CRAFTS.get(spec.craft)) || ACTION_CRAFT;
}

/**
 * The format a shot was planned in: the one a person chose for the film, else the one whose way the shot keeps. A film's words are
 * read for its kind once, when it is planned. Read again whenever a shot was made, a story planned before was filmed as an ad.
 */
export function plannedFormat(chosen: string | null | undefined, spec: { craft?: string } | null | undefined): string | null {
  return chosen?.trim() || (spec?.craft && PLAN_TEMPLATES.find((row) => row.craft?.id === spec.craft)?.id) || null;
}

/** The same as it can be made in this style on this model, for whoever writes the shot's words again. */
export function shotCraftOn(spec: Parameters<typeof shotCraft>[0], film: { stylePackId?: string | null; modelId?: string | null }): Craft | null {
  const craft = shotCraft(spec);
  if (!craft || !carries(film.stylePackId, craft)) return null;
  const made = onModel(craft, film);
  // A shot that is cut already is spoken of as one, whichever model is asked about or none.
  return { ...made, angles: Math.max(made.angles, spec?.angles?.length ?? 1) };
}

/** The shortest an angle is asked to be where the film's kind says nothing: an eye or a hit still reads in it. */
const ANGLE_LEAST_SEC = 0.8;

/** How the angles of a film are timed: at the pace of a voice it already has, else at the one its kind is said at. */
export const angleTiming = (craft: (GenreCraft & { wholeSeconds?: boolean }) | null, pace?: number | null): AngleTiming => ({ leastSec: craft?.angleLeastSec ?? ANGLE_LEAST_SEC, pace: pace && pace > 0 ? pace : craft?.linePace ?? null, ...(craft?.wholeSeconds ? { whole: true } : {}), ...(craft?.fast ? { fast: true } : {}) });
