import { SHOT_CLOCK } from "../harness/shot-list.js";
import type { ShotAngle } from "../harness/spec.js";
import type { Shot } from "../types.js";
import { anglesAsWritten } from "./angles.js";
import { facesIn } from "./faces.js";
import { namesPerson } from "./open.js";

/**
 * Who a shot that carries on from the one before can see in the frame it starts from.
 *
 * It opens on the last frame of the clip before it, whatever its own words say it opens with. A clip cut between angles ends on
 * its last angle, often a close view of one person: the next shot said "Mara charges from the left", started on a face that was
 * not hers, and a video model that is sent frames and no pictures of people drew somebody else for her.
 */

/** A line somebody says, with who says it: "MARA (low, amused): \"...\"". Speaking is not being in the picture. */
const SAID = /(?:[\p{L}][\p{L}\p{N}'’.-]*[ \t]+){0,3}[\p{L}][\p{L}\p{N}'’.-]*[ \t]*(?:\([^()\n]{0,160}\))?[ \t]*:[ \t]*["“][^"”\n]*["”]|["“][^"”\n]*["”]/gu;
const unsaid = (text: string) => text.replace(SAID, " ");

/** The people a shot lists, by the names its words use: a product or a prop is no person. */
const peopleOf = (shot: Pick<Shot, "spec">, isPerson: (castId: string | undefined) => boolean) => (shot.spec?.subjects ?? []).filter((row) => isPerson(row.castId));

/** A shot's angles as its words have them now. */
export const shotAngles = (shot: Pick<Shot, "prompt" | "spec">): ShotAngle[] => (shot.spec?.angles?.length ? anglesAsWritten(shot.prompt, shot.spec.angles, shot.spec.sound?.dialogue, (shot.spec.subjects ?? []).map((row) => row.label)) : []);

/** What the last angle of a clip shows, from the words the clip is made from: the person may have changed them since the plan. */
function lastAngle(shot: Pick<Shot, "prompt" | "spec">): string | null {
  const mark = [...shot.prompt.matchAll(SHOT_CLOCK)].at(-1);
  if (mark) return shot.prompt.slice(mark.index + mark[0].length).split("\n")[0]!;
  const angle = shotAngles(shot).at(-1);
  return angle ? `${angle.camera ?? ""} ${angle.action}` : null;
}

/** Said of everyone at once, with no name: "hurls the two of them apart" shows both. */
const ALL_OF_THEM = /\b(?:all|everyone) of them\b|\beveryone\b/i;
const TWO_OF_THEM = new RegExp(`${ALL_OF_THEM.source}|\\b(?:the two|both|the pair) of them\\b|\\bthe two (?:men|women|fighters|people)\\b|\\b(?:each other|one another)\\b`, "i");

type Ending = Pick<Shot, "prompt" | "spec"> & Partial<Pick<Shot, "latestGenerationId" | "endImageAssetId">>;
/** Whether the take a shot has now was looked at and ends with somebody the next shot needs out of sight or too small to copy. A new take is looked at again. */
export const endsUnclear = (shot: Pick<Ending, "spec" | "latestGenerationId">): boolean => Boolean(shot.latestGenerationId) && shot.spec?.endsUnclear === shot.latestGenerationId;

/**
 * The people in a clip's last frame: those its last angle names, where it is cut between angles; else everyone the shot lists.
 * An angle that names nobody ("his head comes up") leaves it open, and then everyone is taken to be there, as before.
 */
export function peopleAtEnd(shot: Ending, isPerson: (castId: string | undefined) => boolean): string[] {
  // What was seen in the clip itself comes before what its words say of it.
  if (endsUnclear(shot)) return [];
  const all = peopleOf(shot, isPerson).map((row) => row.label), last = lastAngle(shot);
  if (last === null || (all.length === 2 ? TWO_OF_THEM : ALL_OF_THEM).test(unsaid(last))) return all;
  const seen = all.filter((name) => namesPerson(unsaid(last), name, all));
  return seen.length ? seen : all;
}

/**
 * The people a shot shows who are not in the frame it starts from, or whose face it shows and that frame does not: a face that was
 * turned away in it is one the video model makes up. Only where it carries on, and only those its own words put in the picture: a
 * voice heard over it is nobody missing, and neither is someone the plan already has coming in partway.
 */
export function missingAtStart(shot: Pick<Shot, "prompt" | "spec" | "cut" | "index" | "startImageAssetId">, before: Ending | undefined, isPerson: (castId: string | undefined) => boolean): string[] {
  if (!before || shot.index === 0 || shot.cut !== "continue" || shot.startImageAssetId) return [];
  // Two shots somebody joined by hand, the first with a picture to end on: that picture says who is there, whatever its words name.
  if (shot.spec?.join?.kept && before.endImageAssetId && !endsUnclear(before)) return [];
  const here = peopleOf(shot, isPerson), names = here.map((row) => row.label);
  const key = (name: string) => name.trim().toLowerCase(), there = new Set(peopleAtEnd(before, isPerson).map(key));
  const left = shotAngles(before).at(-1)?.faces?.map(key), faces = left ? (facesIn(shotAngles(shot)) ?? []).map(key) : [];
  const words = unsaid(shot.prompt.split(/\n(?=People in frame are limited to )/)[0]!);
  return here.filter((row) => !row.enters && (!there.has(key(row.label)) || (faces.includes(key(row.label)) && !left!.includes(key(row.label)))) && namesPerson(words, row.label, names)).map((row) => row.label);
}

/** Who a shot needs to see in the frame it starts from, where it is made from the last one of the shot before: nobody for any other shot. */
export const neededAtStart = (shot: Parameters<typeof missingAtStart>[0], isPerson: (castId: string | undefined) => boolean): string[] =>
  missingAtStart(shot, { prompt: "", spec: { endsUnclear: "seen" } as Shot["spec"], latestGenerationId: "seen" }, isPerson);
