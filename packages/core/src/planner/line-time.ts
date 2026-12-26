import { scriptedLine } from "../harness/dialogue.js";
import { spokenWords } from "../harness/spoken.js";
import { BEAT_SEC } from "./beats.js";
import type { PlannedShot } from "./parse.js";
import { personKey } from "./people.js";
import { scriptLines, scriptParts } from "./script.js";

/**
 * Words a second a video model's own voices say, before any voice of the short is known. Measured on finished clips they say
 * three and a half to four; planned a little slower, so an unhurried voice fits too.
 */
export const CLIP_VOICE_PACE = 3;
/** The breath kept around what is said, so a clip never ends on the last word. */
const BREATH_SEC = 0.5;

const VOICE_ONLY = /^(?:narrator|voice ?over|vo)$/i;
/** A quoted line whose speaker the words do not name. */
const UNNAMED = /^(?:speaker)?$/i;

type Spoken = Pick<PlannedShot, "prompt" | "dialogue" | "beats" | "cast">;
export type LineTiming = {
  /** The voice's own pace, once one of its lines is made. */
  pace?: number | null;
  /** The time one action takes in the film's style. */
  beatSec?: number;
  /** The writer gave the whole film a length: a line then waits for one action, and the others play under it. */
  held?: boolean;
  /** Shots of this film may start on the last frame of the one before (`GenreCraft.carriesOn`), so a scene that runs straight on is no cut. */
  carry?: boolean;
};

/** Whether a line is said by someone the shot shows. A narrator, a `(V.O.)` and a person the shot does not list are only heard. */
function saidInView(shot: Spoken, row: { who: string; line: string }): boolean {
  const who = row.who.trim();
  if (VOICE_ONLY.test(who) || scriptedLine(shot.prompt, row.line)?.offScreen) return false;
  // "MOTHER" is the plan's "The Mother", and "NEIGHBOUR" its "Old Neighbour".
  const key = personKey(who).split(" ");
  const shown = (name: string) => { const words = personKey(name).split(" "); return key.every((word) => words.includes(word)) || words.every((word) => key.includes(word)); };
  return UNNAMED.test(who) || !shot.cast?.length || shot.cast.some(shown);
}

/**
 * Seconds a shot from someone's own script needs for its lines to be heard to the last word, or 0 when nobody speaks.
 *
 * A script's order is the writer's: "Mara raps on the loaf. MARA: I baked it a whole hour." is a knock and then a line, so
 * whoever says it on screen starts once what is written before it has been played. A voice that is only heard runs over the
 * picture and needs its own length alone. Timed by the line alone, that shot was three seconds long, the knock took two of
 * them and the clip ended in the middle of the sentence.
 */
export function scriptLineSeconds(shot: Spoken, opts: LineTiming = {}): number {
  const lines = shot.dialogue ?? [];
  const words = lines.reduce((n, row) => n + spokenWords(row.line), 0);
  const speech = words ? words / (opts.pace && opts.pace > 0 ? opts.pace : CLIP_VOICE_PACE) + BREATH_SEC : 0;
  const seen = new Set(lines.filter((row) => saidInView(shot, row)).map((row) => row.line.trim()));
  if (!speech || !seen.size) return Math.ceil(speech);
  const parts = scriptParts(shot.prompt).map((part) => scriptLines(part.text));
  const last = parts.findLastIndex((said) => said.some((row) => seen.has(row.line.trim())));
  // A line that is no longer in the words (one shared by two shots) follows all of them.
  const before = parts.slice(0, last < 0 ? parts.length : last).filter((said) => !said.length).length;
  // A sentence may only describe ("It is as flat as a plate"), so the planner's own count of the shot's actions caps it.
  const acts = Math.min(before, opts.held ? 1 : Math.max(1, (shot.beats ?? []).filter((beat) => beat.trim()).length));
  return Math.ceil(acts * (opts.beatSec ?? BEAT_SEC) + speech);
}
