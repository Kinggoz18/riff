import { NO_TEXT_LINE } from "../avatars/prompt.js";
import { changedStillLine, type Changed } from "./changed.js";
import { presence } from "./coherence.js";
import { asWrittenIn, readForName, withoutLonger } from "./everyday-names.js";
import { CAST_LINE } from "./names.js";
import { bringsOthers, type Known } from "./others.js";
import type { PlannedShot } from "./parse.js";

/**
 * What a Planner still must hold to, so it makes physical sense. A picture model given several pictures blends them unless
 * each has one job, and it draws every person it is handed, in full, whatever the words say. So a picture is sent only the
 * people who are in the frame, each reference is told its one role, and the words state what cannot be seen from words alone:
 * how many people, that every object is its own thing with its parts in their real places, and what a surface may show.
 */

/** How a shot's words put one cast member in the picture. */
export type InPicture = "full" | "back" | "out";

const escapeName = (name: string) => name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Words that show a named person only from behind: over their shoulder, their back or shoulder at the frame edge. */
function backOnly(words: string, name: string): boolean {
  const n = escapeName(name);
  if (!n) return false;
  return [
    new RegExp(`\\bover ${n}'s (?:left |right )?shoulder\\b`, "iu"),
    new RegExp(`(?<![\\p{L}])${n}'s [^.,;]{0,40}?\\b(?:shoulders?|back|back of (?:his|her|their|the) head)\\b[^.;]{0,60}?\\b(?:foreground|frame[- ]?(?:left |right )?edge|edge of (?:the )?frame)\\b`, "iu"),
    new RegExp(`(?<![\\p{L}])${n}\\b[^.,;]{0,30}?\\b(?:in (?:the )?(?:\\w+ )?foreground,? (?:out of focus|blurred|soft)|back to (?:the )?camera|(?:seen |shown )?from behind)\\b`, "iu"),
  ].some((re) => re.test(words));
}

/**
 * Whether a cast member is in a shot's picture. "back": only their back or shoulder, at the frame edge. "out": the words
 * call them off screen, or name them only as what someone else looks at, and the shot does not list them. Anyone else the
 * words show or the shot lists is in it in full. `others` are the rest of the cast, one of whom may have this name in theirs.
 */
export function inPicture(said: string, name: string, listed: boolean, others: readonly string[] = []): InPicture | null {
  const words = withoutLonger(said, name, others);
  if (backOnly(words, name)) return "back";
  const where = presence({ prompt: words } as PlannedShot, asWrittenIn(words, name));
  if (where === "off") return "out";
  if (where === "target") return listed ? "full" : "out";
  if (where === "seen") return "full";
  return listed ? "full" : null;
}

/** The words for someone seen only from behind. They are named by this, never by a picture of their face. */
export const BACK_PERSON = "the person in the foreground";
/** The words for someone a shot's people look at who is not in the picture. */
export const OUT_PERSON = "someone out of frame";

/** A name taken out of a picture's words: a person who is not in it in full is never called by a name with a face. */
export function renamed(words: string, name: string, to: string, others: readonly string[] = []): string {
  const n = escapeName(name);
  if (!n) return words;
  const theirs = withoutLonger(words, name, others);
  return words.replace(new RegExp(`(?<![\\p{L}\\p{N}])${n}(?![\\p{L}\\p{N}])`, "giu"), (found, at: number) => (theirs.slice(at, at + found.length) === found ? to : found));
}

/** Said for each person seen over a shoulder: what of them shows, and that it is all of them that shows. */
export function backOnlyLine(look: string): string {
  const line = look.trim().replace(/[.\s]+$/, "");
  return `${BACK_PERSON[0]!.toUpperCase()}${BACK_PERSON.slice(1)} is seen only from behind: the back of the head and one shoulder at the edge of the frame, out of focus, face hidden, and nowhere else in the picture.${line ? ` From behind they match: ${line}.` : ""}`;
}

/** Words that there is nobody in it, whoever the shot lists. "Nobody else" and "nobody posed" are said of those who are. */
const NOBODY_SEEN = /\b(?:no people|no figures?|no person)\b(?!\s+(?:else|posed?|posing|stand))|\b(?:nobody|no one)\s+(?:(?:is|can be|to be)\s+)?(?:visible|seen|in\s+(?:the\s+)?(?:frame|picture|shot|sight|view)|there|here|around)\b/i;

/**
 * How many people the picture holds, when the words let it be counted: the listed cast in frame plus anyone seen from behind.
 * Null when the words bring in people the cast does not list (a crowd, a waiter), or when nobody is listed. `cast` is those people,
 * where they are known by name.
 */
export function headCount(words: string, full: number, backs: number, cast: readonly Known[] = []): number | null {
  // Riff's own cast line ("People in frame are limited to ... (at most three people)") is not the shot bringing in a crowd:
  // read as one, it left every picture with attached cast uncounted, so the count was never said and never checked.
  const own = words.split("\n").filter((row) => !CAST_LINE.test(row)).join("\n");
  if (NOBODY_SEEN.test(own) || bringsOthers(own, cast, full + backs)) return null;
  const total = full + backs;
  return total > 0 ? total : null;
}

/** Said in place of it where the words show more than one of somebody in the cast (`showsCopies`). */
export const COPIES_LINE = "The words ask for more than one of somebody here: draw as many as they say, each whole and apart from the next, and nobody else twice.";

const ONCE = "no second copy of anyone, no twin, and no picture or screen showing them again";
/** Said on every Planner still with people: how many, and each once. */
export function headCountLine(count: number | null, backs = 0): string {
  if (count === null) return `Every person appears once only: ${ONCE}.`;
  if (count === 1) return `Exactly one person is in this picture${backs > 0 ? ", seen only from behind" : ""}, drawn once: no one else, ${ONCE}.`;
  return `Exactly ${count} people are in this picture${backs > 0 ? `, ${backs === 1 ? "one" : backs} of them seen only from behind` : ""}, each drawn once: no one else, ${ONCE}.`;
}

/**
 * The rules about things are general on purpose: they name no kind of object, so they hold for anything a brief can name
 * (a device, a container, a vehicle, a tool, a garment). A rule about one kind of thing fixes one picture and no other.
 */

/** Said on every Planner still: an object's parts stay on it, where they really are. */
export const OBJECT_STRUCTURE_LINE = "Every object keeps its real structure, as its own reference picture or the words show it: its parts stay on it, in their real places, and never move onto another object or onto another face of the same object. One object, one consistent view.";

/** Said when an object's own picture is attached: it is drawn once, as its own thing. */
export const OBJECT_APART_LINE = "No object is merged with another: each attached object is drawn once, whole, as its own thing, and touches another only where the words say it is attached or held. Anything else in the picture is a separate object.";

/** Said on every Planner still: what any surface that can show content may show. */
export const DISPLAY_LINE = "Any display surface (a screen, a sign, packaging, a label, a poster) shows no readable content and never a person from this scene, unless the words ask for specific content.";

/** Said on every Planner still, with the no-text line: brands too, apart from what the person's own reference picture carries. */
export const NO_BRAND_LINE = "No lettering, brands or logos anywhere, unless an attached reference picture itself carries them; then copy only those, where they are.";

/**
 * Said on a still with two or more people. A picture model handed several people's pictures blends them when it is unsure
 * who stands where: one body with another's head, a tail or a weapon moved onto the person beside them.
 */
export const PEOPLE_APART_LINE = "Each person is their own whole figure with space between them and the next: nobody shares a body, a head, a tail, clothes or a weapon with anyone else, and nothing that belongs to one person is drawn on another.";

/** The same in a kind of film whose people are never set out for us (`GenreCraft.firstFrame.inDepth`): apart by how near they are, and not in a row. */
export const APART_IN_DEPTH_LINE = "Each person is a whole figure of their own, one nearer to us than the next, turned to another or to what goes on, never in a row: nobody shares a body, head, tail, clothes or weapon, or wears what is another's.";

/** Said of everyone else where somebody in the picture has changed (`changedStillLine`). */
export const OTHERS_LOCK_LINE = "Everyone else looks exactly as in their attached picture and description: the same face, hair and hairstyle, skin tone, build and clothes.";

/** Said when a person's own picture is attached: the same look in every shot. */
export const LOOK_LOCK_LINE = "Every person looks exactly as in their attached picture and description, the same in every shot: the same face, hair and hairstyle, skin tone, build and clothes.";

/** The same where nobody's face is seen: asked to keep a face, a picture model turns the head to show it. */
export const LOOK_LOCK_FACELESS_LINE = "Everybody has exactly the hair, build, clothes and colours of their attached picture and description, the same in every shot.";

/**
 * Said on every still made with other pictures attached. A cast picture is a two-panel sheet on white, and a model given one
 * (or a picture of the place) may copy its layout or its backdrop: two panels side by side, or a face on white.
 */
/** Said on every still: the picture is the camera's view, whatever the words say about how it is filmed. */
export const FRAME_LINE = "One single full-frame picture of one moment, the camera's own view filling the whole frame: never a collage, a split screen, side-by-side panels or a character sheet, never shown on a screen or inside a device, and whatever films it is not in it.";
export const ONE_FRAME = `${FRAME_LINE} The attached pictures of people show only who they are: do not copy their layout or their plain background.`;

/** What the rules say the same way on every picture, the longer before what it starts with. */
const SAID_ON_EVERY = [ONE_FRAME, FRAME_LINE, NO_TEXT_LINE, OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, APART_IN_DEPTH_LINE, PEOPLE_APART_LINE, OTHERS_LOCK_LINE, LOOK_LOCK_LINE, LOOK_LOCK_FACELESS_LINE, DISPLAY_LINE, NO_BRAND_LINE, COPIES_LINE, ONCE];
/**
 * A picture's words without the rules it holds to. A rule names things of its own (a poster, a sign, a screen), and a film may have
 * a thing by that name which is nowhere near this shot: read with them, it was told in every picture of the film.
 */
export function withoutRuleLines(words: string): string {
  return SAID_ON_EVERY.reduce((out, line) => out.replaceAll(line, " "), words);
}

/**
 * The rule lines for a take made in Create, from the same rules a Planner still gets. A still gets all of them; a clip gets
 * the rules about things and the look, not the head count or the one-frame line (people may come and go in a clip).
 */
export function takeRuleLines(facts: PictureFacts & { still: boolean; attached: boolean }): string[] {
  const lines = pictureRuleLines(facts);
  if (facts.still) return [...(facts.attached ? [ONE_FRAME] : []), ...lines];
  return lines.filter((line) => [OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, LOOK_LOCK_LINE, DISPLAY_LINE, NO_BRAND_LINE].includes(line));
}

export type PictureFacts = {
  /** The shot's words for the picture, and anything else that says what is in it (the product's description). */
  words: string;
  /** People in frame in full, counted from the shot's cast. */
  full: number;
  /** The look line of each person seen only from behind. */
  backs: readonly string[];
  /** An object's own picture is attached (a product, a prop). */
  object: boolean;
  /** A person's own picture is attached. */
  identity: boolean;
  /** Those in frame in full who do not look as their own picture has them. */
  changed?: readonly Changed[];
  /** Whose faces it shows, said in a line, and whether that is nobody's (`facesPictured`). Absent where the plan does not say. */
  faces?: { line: string; none: boolean };
  /** Two or more of them stand one nearer to us than the next, and never in a row (`GenreCraft.firstFrame.inDepth`). */
  inDepth?: boolean;
  /** Only a part of somebody is in it (a hand, a boot), so nobody is counted. */
  uncounted?: boolean;
  /** The words show more than one of somebody in the cast. */
  copies?: boolean;
  /** Who is in it, and what they look like: "the guards" may be two of them. */
  cast?: readonly Known[];
};

/**
 * The rule lines for one Planner still, most important first: who is in it and how often, then the rules every object
 * and surface holds to. They go in while the model's own prompt limit has room (`withRules`).
 */
export function pictureRuleLines(facts: PictureFacts): string[] {
  const changed = facts.identity ? facts.changed ?? [] : [];
  // First of all: every line after it, and the attached picture itself, says the opposite.
  const lines: string[] = changed.map(changedStillLine);
  if (facts.faces) lines.push(facts.faces.line);
  for (const look of facts.backs) lines.push(backOnlyLine(look));
  if (facts.full + facts.backs.length > 0) lines.push(facts.copies ? COPIES_LINE : headCountLine(facts.uncounted ? null : headCount(facts.words, facts.full, facts.backs.length, facts.cast), facts.backs.length));
  if (facts.full >= 2 && !facts.uncounted) lines.push(facts.inDepth ? APART_IN_DEPTH_LINE : PEOPLE_APART_LINE);
  if (facts.object) lines.push(OBJECT_APART_LINE);
  lines.push(OBJECT_STRUCTURE_LINE);
  if (facts.identity && !changed.length) lines.push(facts.faces?.none ? LOOK_LOCK_FACELESS_LINE : LOOK_LOCK_LINE);
  else if (facts.identity && facts.full > changed.length) lines.push(OTHERS_LOCK_LINE);
  lines.push(DISPLAY_LINE, NO_BRAND_LINE);
  return lines;
}

/**
 * A scene line for a shot picture says the place only. A clause that names one of the cast ("Marcus by the red truck") asks
 * for that person in every picture of the place, in frame or not, so it is left out; the shot's own words say who is there.
 */
export function placeOnly(text: string, names: readonly string[]): string {
  const people = names.map(escapeName).filter(Boolean);
  if (!people.length || !text.trim()) return text;
  const named = new RegExp(`(?<![\\p{L}\\p{N}])(?:${people.join("|")})(?![\\p{L}\\p{N}])`, "iu");
  // "Scorch marks on the wall" is the place, whoever is called Mark. The words are blanked letter for letter, so both split alike.
  const read = names.reduce((said, name) => readForName(said, name, names), text).split(/(?<=[,;.])\s+/);
  const kept = text.split(/(?<=[,;.])\s+/).filter((_clause, i) => !named.test(read[i]!));
  return kept.join(" ").replace(/[,;]\s*$/, "").trim();
}
