import { CAMERA_PRESETS } from "../cameras/presets.js";
import { LOOK_PRESETS } from "../looks/presets.js";
import { STYLE_NOTE_MAX, STYLE_PACKS } from "../styles/packs.js";
import { layoutClause, MOTION_LINE, resolveProfile } from "../harness/profiles/index.js";
import { COMPILE_LEGEND_RESERVE, VIDEO_PROMPT_MAX } from "../jobs/limits.js";

/**
 * How much of a video model's prompt a planned shot may use. One place for the planner's rule line, the fit after planning,
 * Improve for a Planner shot, the send path and the Planner screen, so all of them show and use the same number.
 *
 * The number always comes from the model: its own limit, less what Riff adds after the shot's words. Only when the model lists
 * no limit is the named fallback in `jobs/limits.ts` used. There is a floor and never a ceiling.
 */

/** The fewest characters a shot ever gets, even on a model with a very short limit. */
export const SHOT_ROOM_FLOOR = 250;

/** The longest place setting and light the planner may write; the shot's "Setting:" line is built from them. */
export const PLACE_SETTING_MAX = 160;
export const PLACE_LIGHT_MAX = 80;

const longest = (rows: readonly { phrase: string }[]) => Math.max(0, ...rows.map((row) => row.phrase.length));
/** One added phrase and the space or ". " that joins it. */
const joined = (length: number) => (length > 0 ? length + 2 : 0);

/**
 * What Riff adds after a shot's words, each part at its longest: the camera move, the look, the style, the picture legend and
 * the shot's setting line, plus the layout sentence and the motion line on a model that takes a layout clip. Cast lines, rules
 * and the avatar look are fitted into what is left by the compiler, which drops them in a fixed order when the model is short.
 */
export function shotPromptReserve(modelId?: string | null): number {
  const camera = joined(longest(CAMERA_PRESETS));
  const look = joined(longest(LOOK_PRESETS));
  const style = joined(Math.max(longest(STYLE_PACKS), STYLE_NOTE_MAX));
  const legend = COMPILE_LEGEND_RESERVE;
  const setting = joined("Setting: ".length + PLACE_SETTING_MAX + ", ".length + PLACE_LIGHT_MAX + ".".length);
  const layoutStyle = resolveProfile(modelId).layout;
  const layout = layoutStyle ? Math.max(layoutClause(layoutStyle, false).length, layoutClause(layoutStyle, true).length) + 1 + MOTION_LINE.length + 1 : 0;
  return camera + look + style + legend + setting + layout;
}

/** The model's own limit, or the named fallback when it lists none. */
export function shotPromptMax(promptMax: number | null | undefined): number {
  return typeof promptMax === "number" && Number.isFinite(promptMax) && promptMax > 0 ? Math.floor(promptMax) : VIDEO_PROMPT_MAX;
}

/** The characters a planned shot may use on this model. */
export function shotPromptRoom(promptMax: number | null | undefined, modelId?: string | null): number {
  return Math.max(SHOT_ROOM_FLOOR, shotPromptMax(promptMax) - shotPromptReserve(modelId));
}

/**
 * A planned shot is stored as its words followed by direction lines ("Lens: 35mm. Motion: ... Blocking: ... Ends with: ..."), and
 * the whole text is fitted to the room when it is sent. So the words and the directions share the room: these are the
 * directions' shares, and the words get the rest.
 */
const DIRECTION_SHARE = { motion: 0.25, blocking: 0.1 } as const;

/** The labels and stops the direction lines add, at their longest. */
const DIRECTION_LABELS = " Lens: 85mm.".length + " Opens with: .".length + " Motion: .".length + " Blocking: .".length + " Ends with: .".length;

/**
 * Fields that never go into the shot's own text (beats go to the checks, sound and how a line is said to the compiler, which
 * fits them), at today's sizes. They grow with the room by their share and never shrink below these.
 */
export const PLAN_FIELD_FLOORS = { motion: 240, blocking: 120, beat: 120, sound: 120, visual: 300, delivery: 120 } as const;
const SIDE_SHARE = { beat: 0.2, sound: 0.2, visual: 0.5, delivery: 0.2 } as const;

/** How long the shot's words and each planner field may be in a shot with this room. `endState` and `openState` use `blocking`. */
export type PlanFieldRoom = { words: number | null } & Record<keyof typeof PLAN_FIELD_FLOORS, number>;

/**
 * Sizes for a shot planned with this room. No room (a pasted script, or a reply read without a model) keeps today's field sizes
 * and leaves the words unsized.
 */
export function planFieldRoom(room?: number | null): PlanFieldRoom {
  if (typeof room !== "number" || !Number.isFinite(room) || room <= 0) return { words: null, ...PLAN_FIELD_FLOORS };
  const motion = Math.floor(room * DIRECTION_SHARE.motion);
  const blocking = Math.floor(room * DIRECTION_SHARE.blocking);
  const side = (key: keyof typeof SIDE_SHARE) => Math.max(PLAN_FIELD_FLOORS[key], Math.floor(room * SIDE_SHARE[key]));
  return { words: Math.max(1, room - motion - 3 * blocking - DIRECTION_LABELS), motion, blocking, beat: side("beat"), sound: side("sound"), visual: side("visual"), delivery: side("delivery") };
}

/** How a shot told angle by angle shares its room. It carries its events twice, in a few words and then angle by angle, and the angles are what its clip is. */
const RUN_SHARE = { words: 0.15, angles: 0.65 } as const;
/** What stands in an angle beside what happens in it: its seconds, its size and where the camera is. */
const ANGLE_LABELS = 80;
/** As much as either ever needs: with more room than this nobody is told a size. */
const RUN_ENOUGH = { words: 600, beat: 240 } as const;
const ANGLE_LEAST = 60;

/**
 * The same sizes for a shot cut between up to `angles` angles. On a model with room for pages nothing changes; on one that takes
 * 2,500 characters, angles as long as a single view's actions left no room for the last of them.
 */
export function runFieldRoom(sized: PlanFieldRoom, room: number | null | undefined, angles: number): PlanFieldRoom {
  if (typeof room !== "number" || !Number.isFinite(room) || room <= 0) return sized;
  const words = Math.floor(room * RUN_SHARE.words), beat = Math.floor((room * RUN_SHARE.angles) / Math.max(1, angles)) - ANGLE_LABELS;
  return { ...sized, ...(sized.words !== null && words < RUN_ENOUGH.words ? { words: Math.min(sized.words, words) } : {}), ...(beat < RUN_ENOUGH.beat ? { beat: Math.min(sized.beat, Math.max(ANGLE_LEAST, beat)) } : {}) };
}

/**
 * Sizes for the fields Riff adds to a pasted script's scenes. The scene's own words are never sized or cut, so the directions
 * get what the model's room leaves after the longest scene, in the same shares as a planned shot, and never less than the
 * smallest sizes. A script used to get the smallest sizes on every model: on a model with room for 2,500 characters its
 * directions were cut at 120.
 */
export function scriptFieldRoom(room: number | null | undefined, longestScene: number): PlanFieldRoom {
  if (typeof room !== "number" || !Number.isFinite(room) || room <= 0) return planFieldRoom(null);
  const sized = planFieldRoom(room);
  const left = Math.max(0, room - Math.max(0, longestScene) - DIRECTION_LABELS);
  const shares = DIRECTION_SHARE.motion + 3 * DIRECTION_SHARE.blocking;
  const share = (key: keyof typeof DIRECTION_SHARE) => Math.max(PLAN_FIELD_FLOORS[key], Math.min(sized[key], Math.floor((left * DIRECTION_SHARE[key]) / shares)));
  return { words: null, motion: share("motion"), blocking: share("blocking"), beat: sized.beat, sound: sized.sound, visual: sized.visual, delivery: sized.delivery };
}
