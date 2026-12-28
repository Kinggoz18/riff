import { SHOT_CLOCK } from "../harness/shot-list.js";
import type { Shot } from "../types.js";
import { endsUnclear, shotAngles } from "./carry.js";
import { namesPerson } from "./open.js";
import { samePerson } from "./people.js";
import { oneSpaced } from "./spaces.js";

/**
 * Faces that come near in a clip and are in neither the picture it starts on nor the one it ends on. A video model that is sent
 * frames and no pictures of people knows no other face: it makes one up, and somebody the film has followed is a stranger for a few
 * seconds. Either picture is enough for it to hold them.
 *
 * A plan says whose face each angle shows, and its pictures are made by that (`withFacesLearned`). This reads the shots whose words
 * somebody wrote or changed since. It speaks only where the words are plain: a view that may show somebody shows them.
 */

type Read = Pick<Shot, "index" | "prompt" | "spec" | "cut" | "startImageAssetId"> & Partial<Pick<Shot, "endImageAssetId" | "latestGenerationId">>;
type IsPerson = (castId: string | undefined) => boolean;
type Shown = "yes" | "no" | "maybe";

const escaped = (name: string) => name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A spoken line with whoever says it, from the end of the sentence before it. Being heard is not being seen. */
const SAID = /(?<=^|[.!?,\]]\s+)[^.!?:"“”\n]{1,60}(?:\([^()\n]{0,160}\)\s*)?:\s*["“][^"”\n]*["”]|["“][^"”\n]*["”]/gu;
const unsaid = (text: string) => text.replace(SAID, " ");
const NEAR = /\b(?:close(?:[- ]?ups?| shot| view| on)|tight (?:shot|on))\b/i;
/** Words that keep a face out of a view that is otherwise near enough for one. */
const FACELESS = /\b(?:no faces?|nobody's face|faceless|(?:face|eyes) (?:is |are )?(?:hidden|unseen|covered|turned away|out of (?:the )?frame|in shadow)|hid(?:es|ing|den)|from behind|back of (?:his|her|their|the)|silhouettes?|over (?:his|her|their) shoulder)\b/i;
/** Somebody a view shows without their name; and a word that stands for whoever it does name. */
const SOMEBODY = /\b(?:both|everyone|everybody|each other|m[ae]n|wom[ae]n|boys?|girls?|child(?:ren)?|kids?|figures?|persons?|people|somebody|someone|couple|pair|faces?|the (?:two|three|four)(?= (?:of|walk|stand|run|sit|men|women|friends)\b))\b/i;
const PRONOUN = /\b(?:he|she|they)\b/i;
const BACK_TO_US = "(?:(?:seen |shown )?from (?:close |low |right |just )?behind|(?:with )?(?:his|her|their) backs? (?:turned )?to (?:us|the (?:camera|lens))|(?:turned|facing) away)";

/** What each timed view of a shot is told to show, without what is said in it. Empty for a shot of one view. */
function views(prompt: string): Array<{ at: string; text: string }> {
  const marks = [...prompt.matchAll(SHOT_CLOCK)];
  return marks.length < 2 ? [] : marks.map((mark, i) => ({ at: mark[0].slice(1, -1), text: oneSpaced(unsaid(prompt.slice(mark.index + mark[0].length, marks[i + 1]?.index ?? prompt.length).split("\n")[0]!)).trim() }));
}

/** Whether this view is a near one of this person's face. */
function nearFace(text: string, name: string, everyone: readonly string[]): boolean {
  const size = NEAR.exec(text);
  // How near it is stands at its front; a "close shot" further on is something in the scene.
  if (!size || size.index > 24 || FACELESS.test(text) || !namesPerson(text, name, everyone)) return false;
  const n = escaped(name);
  return new RegExp(`(?<![\\p{L}\\p{N}])${n}['’]s (?:[\\p{L}-]+ ){0,2}(?:face|eyes|profile)\\b`, "iu").test(text)
    || new RegExp(`^[^:.]{0,24}\\bclose(?:[- ]?up| shot| view)?(?: on| of|,) ${n}(?!['’]s|[\\p{L}\\p{N}])`, "iu").test(text)
    || new RegExp(`(?<![\\p{L}\\p{N}])${n} (?:closes|opens|shuts|lowers|lifts|raises|drops|narrows) (?:his|her|their) eyes\\b`, "iu").test(text);
}

/** Whether a picture told in these words shows this person's face. */
function shows(words: string, name: string, everyone: readonly string[]): Shown {
  const n = escaped(name), one = `(?<![\\p{L}\\p{N}])${n}(?![\\p{L}\\p{N}])`, others = everyone.filter((other) => !samePerson(other, name)).map(escaped).join("|");
  // Up to so many letters on, with nobody else named between.
  const then = (most: number) => `(?:${others ? `(?!(?:${others})(?![\\p{L}\\p{N}]))` : ""}[^.;:]){0,${most}}?`;
  const strip = (text: string, pattern: string) => text.replace(new RegExp(pattern, "giu"), " ");
  let seen = words;
  const behind = new RegExp(`\\bbehind ${n}(?![\\p{L}\\p{N}])`, "iu").test(words);
  seen = strip(seen, `\\b(?:behind|(?:over|past) (?:the )?(?:left |right )?shoulder of) ${n}(?![\\p{L}\\p{N}])`);
  seen = strip(seen, `\\b(?:over|past) ${n}['’]s (?:left |right )?shoulder\\b`);
  // Near, it is that hand or that boot. From further off whoever it belongs to is there too.
  if (NEAR.test(words)) seen = strip(seen, `${one}['’]s (?!(?:[\\p{L}-]+ ){0,2}(?:face|eyes|profile|head)\\b)(?:[\\p{L}-]+ ){0,3}?[\\p{L}-]+`);
  seen = strip(seen, `${one}${then(40)}\\b${BACK_TO_US}(?!\\s+(?:the|an?|\\p{Lu}))`);
  // Seen from behind one, whoever is behind that one has a back to us as well.
  if (others && new RegExp(`\\bfrom (?:[\\p{L}]+ )?behind (?:${others})(?![\\p{L}\\p{N}])`, "iu").test(words)) seen = strip(seen, `${one}${then(60)}\\bbehind (?:him|her|them|${others})(?![\\p{L}\\p{N}])`);
  if (namesPerson(seen, name, everyone)) return "yes";
  // Named and seen without a face, a "she" that follows is the same person. Not named at all, anybody who is there may be them.
  if (behind || namesPerson(words, name, everyone)) return /\b(?:face|turns (?:round|around|back|to us))\b/i.test(seen) ? "maybe" : "no";
  return SOMEBODY.test(seen) || (PRONOUN.test(seen) && !everyone.some((other) => namesPerson(words, other, everyone))) ? "maybe" : "no";
}

const peopleOf = (shot: Read, isPerson: IsPerson) => (shot.spec?.subjects ?? []).filter((row) => isPerson(row.castId)).map((row) => row.label);

/** How a shot's words say it opens: the line for its picture, and the first of its views. */
const openingWords = (shot: Read): string => `${/\bOpens with:\s([^\n]*?)(?=\sMotion:|\n|$)/.exec(shot.prompt)?.[1] ?? ""} ${views(shot.prompt)[0]?.text ?? unsaid(shot.prompt)}`;

/** What the picture a shot starts from shows, from how its words open. */
function opens(shot: Read, name: string, everyone: readonly string[]): Shown {
  const first = shotAngles(shot)[0];
  if (first?.faces?.some((row) => samePerson(row, name))) return "yes";
  const words = openingWords(shot), said = shows(words, name, everyone), looked = shot.spec?.pictureFaces;
  // A face was found in the picture itself and its words name nobody: it may be anybody's.
  return said === "no" && looked?.faces && looked.assetId === shot.startImageAssetId && !everyone.some((other) => namesPerson(words, other, everyone)) ? "maybe" : said;
}

/** What a picture shows that is the start of another shot. Any other picture is one nobody has words for. */
function pictured(assetId: string, name: string, shots: readonly Read[], everyone: readonly string[]): Shown {
  const owner = shots.find((row) => row.startImageAssetId === assetId);
  return owner ? opens(owner, name, everyone) : "maybe";
}

/** Words that say a picture has a face in it, near enough and turned enough to know somebody by. */
const FACE_SAID = /\b(?:side[- ]on|from the side|in profile|three[- ]quarters?|faces?)\b/i;
/** Whose face the picture a clip ends on is known to show: told so by its plan or its words, and not only that they are there. */
export function facesAtEnd(shot: Read, shots: readonly Read[], isPerson: IsPerson): string[] {
  const all = peopleOf(shot, isPerson);
  return shot.endImageAssetId ? all.filter((name) => {
    const owner = shots.find((row) => row.startImageAssetId === shot.endImageAssetId), faces = owner && shotAngles(owner)[0]?.faces;
    return owner && (faces ? faces.some((row) => samePerson(row, name)) : opens(owner, name, all) === "yes" && FACE_SAID.test(openingWords(owner)));
  }) : [];
}

/** Everybody whose face comes near in a shot's own words and is in neither picture, with when it first does. `shots` are the film's. */
export function facesUnseen(shot: Read, shots: readonly Read[], isPerson: IsPerson): Array<{ name: string; at: string }> {
  const told = views(shot.prompt), all = peopleOf(shot, isPerson);
  if (!told.length || !all.length) return [];
  const angles = shotAngles(shot), planned = angles.length === told.length ? angles : [];
  const before = shot.cut === "continue" && !shot.startImageAssetId ? shots.find((row) => row.index === shot.index - 1) : undefined;
  const start = (name: string): Shown => {
    if (!before) return opens(shot, name, all);
    if (before.endImageAssetId) return pictured(before.endImageAssetId, name, shots, all);
    return endsUnclear(before) ? "maybe" : shows(views(before.prompt).at(-1)?.text ?? unsaid(before.prompt), name, all);
  };
  return all.flatMap((name) => {
    const near = told.find((view, i) => i > 0 && !planned[i]?.faces && nearFace(view.text, name, all));
    return near && start(name) === "no" && (!shot.endImageAssetId || pictured(shot.endImageAssetId, name, shots, all) === "no") ? [{ name, at: near.at }] : [];
  });
}
