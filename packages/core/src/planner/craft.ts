import { playbookFor } from "../harness/profiles/index.js";
import { FALLBACK_MAX_SEC } from "../provider/output-settings.js";
import { standsStill, styleProfile, takesFastAction } from "../styles/profile.js";
import type { AngleTiming } from "./angles.js";
import type { PlanLimits, PlanStyle } from "./parse.js";
import { ACTION_CRAFT, OWN_ACTION_CRAFT } from "./moving-crafts.js";
import { GENRES, genreCraft, READ_GENRES, type GenreCraft } from "./genres.js";
import { FILM_CRAFT, toUs, toUsCrafts } from "./story-crafts.js";
import { PLAN_TEMPLATES, planTemplate } from "./templates.js";

/**
 * How a film is shot (`GenreCraft`): the format or the genre says how, the style says how its angles are seen, and the video model
 * says how many of them one clip may hold. Null only for a format that makes no clip of its own, and for one nobody knows.
 */
export type Craft = GenreCraft & {
  /** The most angles in one clip: one on a model that is not known to follow a list of them. */
  angles: number;
  /** The angles are counted in whole seconds, as the model takes them. */
  wholeSeconds: boolean;
  /** A whole-body move (a flip, a fall, a body thrown) comes out as itself: the style draws it, or the model films it. */
  bigMoves: boolean;
  /** A scene of it is kept in one clip for longer than most models could hold it (`GenreCraft.runsOn`). */
  runsLong: boolean;
  /** The longest clip there is, where that is longer than `runSec`: what a scene asked for in one take may use. Null where nothing says. */
  oneTakeSec: number | null;
};

/**
 * Whether a style can carry a kind of film. Bodies thrown about need footage or a style with a way of its own for that. A gentler
 * one stages a fight, a chase or a match as it stages any scene: by what is seen just before and just after.
 */
const carries = (stylePackId: string | null | undefined, craft: GenreCraft): boolean => !craft.fast || takesFastAction(stylePackId);

export function craftFor(film: { format?: string | null; genre?: string | null; toUs?: boolean; stylePackId?: string | null; modelId?: string | null; /** The longest clip the model makes, by its own schema. */ longestSec?: number | null; /** Riff makes the voices itself, whatever the model can say. */ ownVoices?: boolean }): Craft | null {
  // How somebody films themselves, or shows a product at work, holds whatever happens in it: the format comes first. One that is
  // cut to a track, explains or is made of brought photos says for itself how it is shot too, and is made into a fight and nothing else.
  const template = planTemplate(film.format), own = !film.format || template?.anyKind === true;
  const genre = genreCraft(film.genre), fight = genre === ACTION_CRAFT && (template?.mayFight === true || !template?.craft);
  // People of somebody's own, and whoever talks to us, keep their faces in view.
  const facing = (kind: GenreCraft) => (film.toUs ? toUs(kind) : kind);
  const craft = fight ? (template?.ownPeople ? OWN_ACTION_CRAFT : genre) : template?.craft ?? (own ? facing(genre ?? FILM_CRAFT) : null);
  if (!craft) return null;
  const shotAs = carries(film.stylePackId, craft) ? craft : template?.craft ?? facing(FILM_CRAFT);
  const made = onModel(film.ownVoices ? withOwnVoices(shotAs) : shotAs, film);
  // A fight in a film that is cut to a track, explains, or is made of brought photos is still cut the way that film is.
  if (!fight || !template?.craft) return made;
  const { carriesOn: _carriesOn, ...cut } = made;
  return cut;
}

/** The craft a plan is asked for by. */
export const craftOfPlan = (style: PlanStyle, limits: PlanLimits | null | undefined): Craft | null => craftFor({ ...style, modelId: limits?.modelId, longestSec: limits?.max });

/** A kind's record where Riff makes the voices itself (`GenreCraft.ownVoices`): one person speaks in each shot, in its example too. */
function withOwnVoices(craft: GenreCraft): GenreCraft {
  const { ownVoices: apart, example, shot, runsOn: _runsOn, ...rest } = craft;
  if (!apart) return craft;
  const speaker = example.dialogue?.[0]?.who, dialogue = example.dialogue?.filter((row) => row.who === speaker), kept = new Set(dialogue?.map((row) => row.line));
  // Lips are matched to a mouth that is seen: a line that was said over something else starts on the nearest view of whoever says it.
  const told = example.angles.map(({ says, ...angle }): GenreCraft["example"]["angles"][number] => (says && kept.has(says) ? { ...angle, says } : angle)), sees = (angle: (typeof told)[number]) => !craft.faces || Boolean(angle.faces?.includes(speaker ?? ""));
  told.forEach((angle, i) => {
    if (!angle.says || sees(angle)) return;
    const to = told.map((row, k) => ({ row, k })).filter(({ row }) => sees(row) && !row.says).sort((a, b) => Math.abs(a.k - i) - Math.abs(b.k - i))[0]?.k;
    if (to === undefined) return;
    const { says, ...silent } = angle;
    told[i] = silent; told[to] = { ...told[to]!, says };
  });
  return {
    // Whoever answers has a shot of their own, so there is no long scene to keep whole.
    ...rest, ownVoices: apart, building: craft.building.map((rule) => (rule === apart.instead ? apart.rule : rule)),
    shot: { ...shot, split: `${shot.split} Split it, too, wherever somebody else speaks.`, splitIf: [...shot.splitIf, apart.splitIf] },
    example: { ...example, ...(dialogue ? { dialogue } : {}), angles: told },
  };
}

/** The shortest anything can be seen in, in a style that is slow to look at (`StyleProfile.inAngles`). */
const SLOW_SEC = 2;

/** The same for a film whose writer made every shot of it: one view to a clip. A fast kind is a run of movement however it is written. */
export const inViews = (craft: Craft): Craft => (craft.fast ? craft : { ...craft, building: ofShots(craft), angles: 1, wholeSeconds: false });
/** How a kind is made where its clips are one view: what it says of a shot's angles is said of the film's shots (`GenreCraft.inOneView`). */
const ofShots = ({ building, inOneView }: GenreCraft): GenreCraft["building"] => (inOneView ? building.map((rule) => inOneView.find((row) => row.instead === rule)?.rule ?? rule) : building);

/** A kind's record as it can be made in this style on this model. */
function onModel(craft: GenreCraft, film: { stylePackId?: string | null; modelId?: string | null; longestSec?: number | null }): Craft {
  const model = playbookFor(film.modelId), style = styleProfile(film.stylePackId);
  // A model that lists no longest clip is sent nothing longer than Riff allows it then (`videoModelProblem`), whatever its family can do.
  const longest = film.longestSec ?? Math.min(model.clipSecondsMax ?? Number.POSITIVE_INFINITY, FALLBACK_MAX_SEC), least = model.shotLeastSec ?? 0;
  // A maker that asks for fast action clip by clip is given it so, whatever else its clips can hold.
  const angles = craft.oneView || (craft.fast && model.fastApart) ? 1 : Math.max(1, model.clipShotsMax ?? 1);
  const seen = craftInStyle(craft, film.stylePackId), atLeast = Math.max(angles > 1 ? least : 0, seen === craft ? 0 : style.inAngles?.leastSec ?? 0);
  const angleSec = Math.max(craft.angleSec, atLeast);
  // As many angles as one clip holds, each for as long as this kind stays on one, and never longer than the model's own clip. Less
  // than one more angle's time is not worth another way of planning.
  const holds = angles > 1 && craft.runsOn ? Math.min(longest, Math.floor(angles * angleSec)) : 0, runsLong = holds >= craft.runSec + angleSec;
  const runSec = runsLong ? holds : Math.min(longest, craft.runSec), spare = longest - runSec;
  return {
    ...seen, ...(angles === 1 && seen.inOneView ? { building: ofShots(seen) } : {}), angles, wholeSeconds: angles > 1 && model.shotWholeSec, bigMoves: style.bigMoves || model.bigMoves,
    runSec, runsLong, oneTakeSec: holds && spare >= 2 * angleSec ? longest : null, angleSec, angleLeastSec: Math.max(craft.angleLeastSec, angles > 1 ? least : 0, seen !== craft && style.inAngles?.slow ? SLOW_SEC : 0),
  };
}

/**
 * A kind's record as one style tells it. Footage, and a render that moves as smoothly, is told all of it. A film on drawn or painted
 * artwork, in pixels or in clay is told the same scene and the same cutting, with its own camera and its own angles in place of
 * a frame held in a hand. A fast kind's words are its style's own already (`StyleProfile.inAction`).
 */
export function craftInStyle(craft: GenreCraft, stylePackId: string | null | undefined): GenreCraft {
  const { medium, inAngles } = styleProfile(stylePackId), { styled } = craft;
  const told = (camera = "", lengths = "") => craft.building.map((rule) => (rule === "{camera}" ? camera : rule === "{lengths}" ? lengths : rule));
  if (craft.fast || !inAngles || !styled) return !craft.camera && !(craft.inLife && medium === "live") ? craft : { ...craft, building: [...told(craft.camera, craft.lengths), ...(medium === "live" ? craft.inLife ?? [] : [])] };
  const { example } = craft, { like, slow } = inAngles, slower = Math.max(1, inAngles.leastSec / craft.angleSec);
  // The example's cameras are the style's own, one after another: a still one wherever the kind's own stands still, or never leaves its one view.
  let at = 0;
  const seen = (still: boolean) => { while (still && !standsStill(like[at % like.length]!)) at += 1; return like[at++ % like.length]!; };
  return {
    // A style that is looked at for longer than this kind is cut says itself how long its angles last.
    ...craft, building: told(`${styled.camera} ${craft.oneView ? inAngles.view : inAngles.rule}`, slow || craft.angleSec < inAngles.leastSec ? inAngles.lengths : craft.lengths), cameraLike: craft.oneView ? like.find(standsStill)! : like[0]!,
    review: craft.review.map((line) => (styled.review ?? []).reduce((said, [from, to]) => said.replace(from, to), line)),
    motion: styled.motion, livelier: styled.livelier,
    example: { ...example, angles: example.angles.map((angle) => ({ ...angle, sec: Math.max(slow ? SLOW_SEC : 0, Math.round(angle.sec * slower * 10) / 10), camera: seen(craft.oneView === true || standsStill(angle.camera)) })) },
  };
}

/** Every kind's record, by what a shot planned by it keeps. */
const CRAFTS = new Map([FILM_CRAFT, OWN_ACTION_CRAFT, ...toUsCrafts(), ...[...GENRES, ...READ_GENRES, ...PLAN_TEMPLATES].flatMap((row) => (row.craft ? [row.craft] : []))].map((craft) => [craft.id, craft]));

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

/** Whether a shot of it may start on the last frame of the one before. One view to a clip is cut from the next anyway. */
export const carriesOver = (craft: Pick<Craft, "carriesOn" | "angles">): boolean => Boolean(craft.carriesOn) && craft.angles > 1;

/** The shortest an angle is asked to be where the film's kind says nothing: an eye or a hit still reads in it. */
const ANGLE_LEAST_SEC = 0.8;

/** How the angles of a film are timed: at the pace of a voice it already has, else at the one its kind is said at. */
export const angleTiming = (craft: (GenreCraft & { wholeSeconds?: boolean }) | null, pace?: number | null): AngleTiming => ({ leastSec: craft?.angleLeastSec ?? ANGLE_LEAST_SEC, pace: pace && pace > 0 ? pace : craft?.linePace ?? null, ...(craft?.wholeSeconds ? { whole: true } : {}), ...(craft?.fast ? { fast: true } : {}) });
