import { scriptedLine } from "../harness/dialogue.js";
import { EACH_AT_ITS_SECOND, onWholeSeconds, SHOT_CLOCK } from "../harness/shot-list.js";
import { spokenWords } from "../harness/spoken.js";
import { stillTells } from "./as-written.js";
import type { ShotAngle, ShotType } from "../harness/spec.js";
import { holdsName, isEverydayWord } from "./everyday-names.js";
import { facesIn, facesOfBoth, NO_FACE } from "./faces.js";
import { CLIP_VOICE_PACE } from "./line-time.js";
import { bringsOthers } from "./others.js";
import type { PlannedShot } from "./parse.js";
import { oneSpaced } from "./spaces.js";

/**
 * A shot cut between several camera angles inside its one clip, as a fight, a match or somebody's own video is edited. The plan lists the angles; here
 * they are timed to the clip, every spoken line is given its place in one of them, and the list is written the way a video
 * model that follows one reads it: "[0-1.3s] Wide shot, low, whipping right with her: she vaults the wall."
 */

type Line = { who: string; line: string };
const norm = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const tenth = (n: number) => Math.round(n * 10) / 10;

/** How the angles of a film are timed: the shortest one, how many words a second its lines are said at, whether the model counts them in whole seconds, and whether bodies are thrown about in them (`GenreCraft.fast`). */
export type AngleTiming = { leastSec: number; pace?: number | null; whole?: boolean; fast?: boolean };

/** Seconds a line takes to say, with the smallest breath: it is said over what happens, so nothing waits for it. */
export function saySeconds(lines: readonly string[], pace?: number | null): number {
  const words = lines.reduce((n, line) => n + spokenWords(line), 0);
  return words ? words / (pace && pace > 0 ? pace : CLIP_VOICE_PACE) + 0.2 : 0;
}
/**
 * What the last line of a clip is given over the others, so the clip never ends inside it. In finished clips a line starts
 * between a quarter of a second and two seconds after the angle it is written in, most of them within one.
 */
const LAST_BREATH_SEC = 0.8;
/** How much quicker a line may be said than its kind's pace before anybody hears it hurried: about one part in twelve. */
const HURRY = 0.92;

/**
 * The angle each line is said in. One the plan put in an angle stays there, and one it put there in pieces is said where the
 * first of them is; one it left out goes where the line before it is said, or first. The same words said twice ("Run!") are two
 * lines, each in its own angle.
 */
function placesOf(angles: readonly ShotAngle[], dialogue: readonly Line[]): number[] {
  const left = angles.map((angle) => (angle.says ?? []).map(norm));
  const take = (found: (said: string) => boolean): number => {
    const at = left.findIndex((says) => says.some(found));
    if (at >= 0) left[at]!.splice(left[at]!.findIndex(found), 1);
    return at;
  };
  let last = 0;
  return dialogue.map((row) => {
    const line = norm(row.line), whole = take((said) => said === line), at = whole >= 0 ? whole : take((said) => said.includes(" ") && ` ${line} `.includes(` ${said} `));
    last = at >= last ? at : last;
    return last;
  });
}

/** Every line of the shot in one angle, once and in order (`placesOf`). Words in `says` that nobody has as a line are not one, and go. */
export function withLinesPlaced(angles: readonly ShotAngle[], dialogue: readonly Line[] = []): ShotAngle[] {
  const placed = placesOf(angles, dialogue);
  return angles.map(({ says: _says, ...angle }, i) => { const says = dialogue.filter((_row, n) => placed[n] === i).map((row) => row.line); return { ...angle, ...(says.length ? { says } : {}) }; });
}

/** The same angles where their lines are said in other words now: each stands where the one it replaces was. `was` and `now` are the shot's lines, one for one. */
export function withLinesChanged(angles: readonly ShotAngle[], was: readonly Line[], now: readonly Line[]): ShotAngle[] {
  const placed = placesOf(angles, was);
  return angles.map(({ says: _says, ...angle }, i) => { const says = now.filter((_row, n) => placed[n] === i).map((row) => row.line); return { ...angle, ...(says.length ? { says } : {}) }; });
}

/** A shot told as several angles, as the one view it is made in: everything in it happens in the first of them, in its order. */
export function inOneView<T extends Pick<PlannedShot, "angles" | "beats">>(shot: T): T {
  if ((shot.angles?.length ?? 0) < 2) return shot;
  const [first, ...rest] = shot.angles!, says = shot.angles!.flatMap((angle) => angle.says ?? []), faces = facesIn(shot.angles);
  const angle: ShotAngle = { ...first!, sec: tenth(shot.angles!.reduce((sum, row) => sum + row.sec, 0)), action: [first!, ...rest].map((row) => row.action.trim().replace(/[.;,\s]+$/, "")).join(". "), ...(says.length ? { says } : {}), ...(faces ? { faces } : {}) };
  return { ...shot, angles: [angle], beats: [angle.action] };
}

/** How long the plan leaves nobody speaking between two of a shot's lines: from when the first has been said to when the angle of the second opens. */
export function pauseBetween(shot: { angles: readonly ShotAngle[]; dialogue: readonly Line[] }, first: number, second: number, pace?: number | null): number {
  const placed = placesOf(shot.angles, shot.dialogue), opens = (line: number) => shot.angles.slice(0, placed[line] ?? 0).reduce((sum, angle) => sum + angle.sec, 0);
  return opens(second) - opens(first) - saySeconds([shot.dialogue[first]?.line ?? ""], pace);
}

/**
 * The angles in stretches, each from the angle a line starts in to the one before the next line. A line runs on over the
 * silent angles after its own, as a film cuts away from whoever speaks, so a stretch needs the time its line takes or the
 * least its angles can be cut in, whichever is longer. Given a line's whole time in its own angle, a scene of talk was cut
 * once a line and outran the time its writer gave it.
 */
function stretches(angles: readonly ShotAngle[], { leastSec, pace, whole }: AngleTiming): Array<{ at: number[]; need: number }> {
  const rows: number[][] = [];
  angles.forEach((angle, i) => { if (!rows.length || angle.says?.length) rows.push([i]); else rows[rows.length - 1]!.push(i); });
  return rows.map((at, n) => {
    const say = saySeconds(angles[at[0]!]!.says ?? [], pace), need = Math.max(at.length * leastSec, say && n === rows.length - 1 ? say + LAST_BREATH_SEC : say);
    // Counted in whole seconds, a line that is a breath over one of them is said a little quicker, not given a second of nothing.
    return { at, need: whole ? Math.ceil(Math.max(at.length * leastSec, need * HURRY) - 0.05) : need };
  });
}

/**
 * Whether a shot's angles and lines go into one clip of so many seconds, its lines said at their pace with no breath to spare.
 * What `anglesNeed` asks for on top is worth having in a clip that has room for it, and never worth a second clip: that is a
 * whole clip more, and most of it would be empty.
 */
export const runFits = (angles: readonly ShotAngle[], maxSec: number, timing: AngleTiming): boolean =>
  stretches(angles, timing).reduce((sum, { at }) => sum + Math.max(at.length * timing.leastSec, saySeconds(angles[at[0]!]!.says ?? [], timing.pace) - 0.2), 0) <= maxSec;

/** The least time a shot's angles can be cut in with every line heard to its end, in whole seconds. */
export const anglesNeed = (angles: readonly ShotAngle[], timing: AngleTiming): number => Math.ceil(stretches(angles, timing).reduce((sum, row) => sum + row.need, 0) - 0.05);

/**
 * A shot cut between angles that outlasts the longest clip, as the clips it takes. It is parted where a line starts, so nobody is
 * cut off, and each part opens on the move its first angle begins with. A part is told only what happens in it: with the whole
 * scene's words in each, every clip played all of it. Given back whole when it fits, and when it is one line that does not.
 */
export function partedAngles(shot: PlannedShot, maxSec: number, timing: AngleTiming): PlannedShot[] {
  if (!shot.angles?.length) return [shot];
  const angles = withLinesPlaced(shot.angles, shot.dialogue);
  if (runFits(angles, maxSec, timing)) return [shot];
  const parts: ShotAngle[][] = [], placed = placesOf(angles, shot.dialogue ?? []);
  for (const { at } of stretches(angles, timing)) {
    const row = at.map((i) => angles[i]!), last = parts[parts.length - 1];
    if (last && runFits([...last, ...row], maxSec, timing)) last.push(...row); else parts.push(row);
  }
  if (parts.length < 2) return [shot];
  let from = 0;
  return parts.map((own, i) => {
    const first = from; from += own.length;
    return partOf(shot, own, (shot.dialogue ?? []).filter((_row, n) => placed[n]! >= first && placed[n]! < first + own.length), i, maxSec, timing);
  });
}

/** One clip of a shot that takes several: its own angles and lines, opening on the move the first of them begins with. */
function partOf(shot: PlannedShot, own: ShotAngle[], dialogue: NonNullable<PlannedShot["dialogue"]>, i: number, maxSec: number, timing: AngleTiming): PlannedShot {
  const { dialogue: _all, ...rest } = shot;
  return { ...rest, prompt: `${plain(own[0]!.action)}.`, durationSec: Math.min(maxSec, Math.max(anglesNeed(own, timing), Math.round(own.reduce((sum, angle) => sum + angle.sec, 0)))), angles: own, beats: own.map((angle) => angle.action), ...(dialogue.length ? { dialogue } : {}), ...(i ? { openState: `${plain(own[0]!.action)}.`, cut: "hard" as const, references: [] } : {}) };
}

/**
 * A shot whose one line outlasts the longest clip, as the clips it takes. The line comes in `pieces`, and what happens in the shot is
 * shared out over them in its order: with all of it in each, every clip played the whole scene again.
 */
export function sharedAngles(shot: PlannedShot, pieces: ReadonlyArray<NonNullable<PlannedShot["dialogue"]>>, maxSec: number, timing: AngleTiming): PlannedShot[] {
  const all = shot.angles ?? [], from = (i: number) => Math.floor((i * all.length) / pieces.length);
  return pieces.map((dialogue, i) => partOf(shot, withLinesPlaced(all.slice(from(i), Math.max(from(i + 1), from(i) + 1)), dialogue), dialogue, i, maxSec, timing));
}

/**
 * When each voice laid over such a clip starts, in ms from the clip's start: as the angle its line is said in opens, once whoever
 * spoke before has finished, and early enough that the last word is out by `endMs`, which is where the clip is cut or its end.
 * `lines` is which of the shot's lines each voice begins with, and `voiceMs` how long it takes. Where there is no room for all
 * of them they follow one another from its start.
 */
export function voicesAt(shot: { angles: readonly ShotAngle[]; dialogue: readonly Line[] }, lines: readonly number[], voiceMs: readonly number[], clipMs: number, { breathMs, gapMs, endMs = clipMs }: { /** The least before the first of them. */ breathMs: number; /** The least between two. */ gapMs: number; endMs?: number }): number[] {
  const placed = placesOf(shot.angles, shot.dialogue), told = shot.angles.reduce((sum, angle) => sum + angle.sec, 0) || 1;
  let free = breathMs;
  const at = lines.map((line, i) => {
    const opens = (shot.angles.slice(0, placed[line] ?? 0).reduce((sum, angle) => sum + angle.sec, 0) * clipMs) / told, from = Math.max(opens, free);
    free = from + voiceMs[i]! + gapMs;
    return from;
  });
  let end = endMs;
  for (let i = at.length - 1; i >= 0; i--) { at[i] = Math.min(at[i]!, end - voiceMs[i]!); end = at[i]! - gapMs; }
  const over = Math.min(0, at[0] ?? 0);
  return at.map((from) => Math.round(from - over));
}

/** A time shared out as it was asked for, with no part under its least. Where there is no room for that, all give way alike. */
function share(total: number, asked: readonly number[], least: readonly number[]): number[] {
  const floor = least.reduce((a, b) => a + b, 0);
  if (floor >= total) return least.map((sec) => (sec * total) / floor);
  // The parts that would fall under their least keep it, and the others share what is left.
  const held = new Set<number>();
  for (;;) {
    const left = total - [...held].reduce((sum, i) => sum + least[i]!, 0);
    const rest = asked.reduce((sum, sec, i) => sum + (held.has(i) ? 0 : sec), 0) || 1;
    const secs = asked.map((sec, i) => (held.has(i) ? least[i]! : (sec * left) / rest));
    const short = secs.findIndex((sec, i) => !held.has(i) && sec < least[i]! - 1e-6);
    if (short < 0) return secs;
    held.add(short);
  }
}

/**
 * How fast an angle's words go by on screen when every move in them is seen: in a fight made well, a run of three blows told in
 * twenty words takes a second and a half, and four in thirty take two.
 */
const SEEN_WORDS_A_SEC = 15;

/** An angle near enough to show one thing: an eye, a grip, the place a blow lands. However much is told of it, it is seen at once. */
const DETAIL: ReadonlySet<string | undefined> = new Set(["close", "extreme-close"]);

/** The time an angle asks for: the plan's own, or, where bodies are thrown about, what the moves told in it take to be seen, whichever is longer. */
const wanted = (angle: ShotAngle, fast?: boolean): number => !fast || DETAIL.has(angle.size) ? angle.sec : Math.max(angle.sec, (angle.action.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length / SEEN_WORDS_A_SEC);

/**
 * No more angles than a clip has the time for: the shortest silent one becomes the end of the one before it, until each that is
 * left can be seen. Nothing that happens is lost, and no line moves.
 */
export function fewerAngles(angles: readonly ShotAngle[], most: number): ShotAngle[] {
  const out = [...angles];
  while (out.length > Math.max(1, most)) {
    const silent = out.map((angle, i) => ({ i, sec: angle.sec })).filter(({ i }) => i > 0 && !out[i]!.says?.length).sort((a, b) => a.sec - b.sec)[0];
    if (!silent) break;
    const into = out[silent.i - 1]!, gone = out[silent.i]!;
    out.splice(silent.i - 1, 2, { ...into, sec: tenth(into.sec + gone.sec), action: `${plain(into.action)}. ${plain(gone.action)}`, ...facesOfBoth(into, gone) });
  }
  return out;
}

/**
 * The angles timed to fill the clip exactly, each by what the plan asked for it and what happens in it: a plan gives a look and
 * an exchange of four blows about the same time, and the blows go by unseen. None is shorter than an angle may be, and every
 * line is over before the next one starts and before the clip ends, unless the clip has no room for that.
 */
export function timedAngles(angles: readonly ShotAngle[], durationSec: number, timing: AngleTiming): ShotAngle[] {
  if (!angles.length) return [];
  const rows = stretches(angles, timing);
  const asked = (at: readonly number[]) => at.map((i) => wanted(angles[i]!, timing.fast));
  const times = share(durationSec, rows.map((row) => asked(row.at).reduce((a, b) => a + b, 0)), rows.map((row) => row.need));
  const secs = rows.flatMap((row, n) => share(times[n]!, asked(row.at), row.at.map(() => timing.leastSec)));
  // Whole tenths, or whole seconds, that still end where the clip does.
  let from = 0, used = 0;
  const tenths = secs.map((sec, i) => (i === secs.length - 1 ? durationSec : tenth(from += sec)));
  const ends = timing.whole ? onWholeSeconds(tenths, durationSec) : tenths;
  return angles.map((angle, i) => { const sec = tenth(ends[i]! - used); used = tenth(used + sec); return { ...angle, sec }; });
}

/** How an angle's size is said to the video model. */
const SIZE_SAID: Record<ShotType, string> = { "extreme-wide": "Extreme wide shot", wide: "Wide shot", medium: "Medium shot", "medium-close": "Medium close-up", close: "Close-up", "extreme-close": "Extreme close-up" };
/**
 * The same where the angle is of people. A model takes "wide shot" for a view of the place: whole exchanges and throws came back
 * as two specks on a plain. Whoever is in a wide angle of a scene is what it is of, so it is told as a full shot.
 */
const SIZE_OF_BODIES: Record<ShotType, string> = { ...SIZE_SAID, "extreme-wide": "Wide shot", wide: "Full shot, whole bodies filling the height of the frame" };
/** Words that somebody is in an angle, whatever they are called there. */
const SOMEBODY = /\b(?:he|she|they|him|her|his|hers|their|them|man|men|woman|women|girls?|boys?|child(?:ren)?|people|crowd|everybody|somebody|figures?|faces?|(?<!\b(?:minute|hour|second|clock) )hands?)\b/i;
/** Words that whoever is in it is meant to look small there: the place is what it is of. */
const SMALL_THERE = /\b(?:specks?|dwarfed|smaller and smaller|(?:small|tiny) (?:in|on|under|below|beside|between|against|among|figures?|shapes?|dots?)|far (?:off|away|below)|in the distance)\b/i;
/** Words for a part of somebody, or for what they wear: whoever it belongs to is a turn of the head away. */
const PART_OF_SOMEBODY = /(?<=(?:\b(?:his|her|their|its|a|the|whose)|['’]s)\s(?:[\p{L}-]+\s)?)backs?\b(?!\s+(?:doors?|seats?|rooms?|walls?|rows?|streets?|yards?|windows?|to|up|and forth|again)\b)|\b(?:bod(?:y|ies)|heads?|shoulders?|(?<!\b(?:treasure|tool|ice|toy|medicine|wooden|oak|iron) )chests?(?! of drawers)|ribs|arms?|elbows?|fists?|gloves?|palms?|fingers?|legs?|knees?|feet|foot|boots?|shoes?|heels?|sleeves?|coats?|capes?|cloaks?|robes?)\b/iu;
/** Whether an angle is of somebody: one of those in the shot, or anybody its own words speak of. */
export function hasSomebody(angle: Pick<ShotAngle, "action" | "camera">, names: readonly string[]): boolean {
  const told = oneSpaced(`${angle.action} ${angle.camera ?? ""}`);
  // As the cast has it, or in the capitals of a script: "a dancing shadow" is not Shadow.
  return SOMEBODY.test(told) || names.map((name) => name.trim().replace(/^(?:the|an?)\s+/i, "")).some((name) => name !== "" && (holdsName(told, name) || holdsName(told, name.toUpperCase())));
}
/** Whether there is anybody in an angle whose face its words may hide: those, a part of one, one of the cast as a sentence has them ("the conductor"), or others. */
const showsAnybody = (angle: Pick<ShotAngle, "action" | "camera">, cast: readonly string[]): boolean =>
  hasSomebody(angle, cast) || PART_OF_SOMEBODY.test(angle.action) || cast.some((name) => !isEverydayWord(name) && inWords(angle.action, name)) || bringsOthers(angle.action, cast.map((name) => ({ name })));
const plain = (text: string) => text.trim().replace(/[.;,\s]+$/, "");
const clock = (n: number) => String(tenth(n));

/** The line as its writer set it ("MARA (quietly): ..."), else as a script sets one, so whoever sends it knows it for a line. */
const asSaid = (words: string, row: Line): string => { const set = scriptedLine(words, row.line); return set ? words.slice(set.at, set.at + set.length).replace(/\s+/g, " ").trim() : `${row.who.trim().toUpperCase()}: "${row.line}"`; };

/** Told after a line that is longer than its angle, so nobody hurries it or stops at the cut. */
function runsOn(angles: readonly ShotAngle[], i: number, pace?: number | null): string {
  let left = saySeconds(angles[i]!.says ?? [], pace) - angles[i]!.sec - 0.2, over = 0;
  while (left > 0 && angles[i + over + 1] && !angles[i + over + 1]!.says?.length) { over += 1; left -= angles[i + over]!.sec; }
  return over ? `The voice carries on over the next ${over > 1 ? `${over} angles` : "angle"}.` : "";
}

/**
 * What the clip is told happens, as a list of its angles with the second each starts and ends. One angle is told without a
 * clock. `words` are the shot's own, from which a line keeps the form its writer gave it. `wide` says that its first picture is
 * wider than its first angle, whatever that is (`GenreCraft.firstFrame`). `people` says that a wide angle in it is of whoever is
 * there: always, or, given the names of those in the shot, where one of them or anybody else is seen in it and not made small.
 * `cast` is those names, so an angle whose plan shows nobody's face says so where somebody is in it.
 */
export function angleWords(angles: readonly ShotAngle[], dialogue: readonly Line[] = [], words = "", pace?: number | null, { wide = true, people = true, cast = [] }: { wide?: boolean; people?: boolean | readonly string[]; cast?: readonly string[] } = {}): string {
  const ofThem = (angle: ShotAngle) => (typeof people === "boolean" ? people : hasSomebody(angle, people) && !SMALL_THERE.test(`${angle.action} ${angle.camera ?? ""}`));
  let at = 0;
  return angles.map((angle, i) => {
    const from = at; at = tenth(at + angle.sec);
    // The clip begins on its first picture. Where that is wide enough for everyone, a run that opens on an eye gets there from it.
    const near = wide && i === 0 && angles.length > 1 && angle.size && ["medium-close", "close", "extreme-close"].includes(angle.size);
    const view = [near ? `From the first frame into ${angle.size === "extreme-close" ? "an" : "a"} ${(ofThem(angle) ? SIZE_OF_BODIES : SIZE_SAID)[angle.size!].toLowerCase()}` : angle.size ? (ofThem(angle) ? SIZE_OF_BODIES : SIZE_SAID)[angle.size] : "", angle.camera ? plain(angle.camera) : "", angle.faces && !angle.faces.length && showsAnybody(angle, cast) ? NO_FACE : ""].filter(Boolean).join(", ");
    const lines = (angle.says ?? []).flatMap((line) => { const row = dialogue.find((said) => said.line === line); return row ? [asSaid(words, row)] : []; });
    const told = `${view ? `${view[0]!.toUpperCase()}${view.slice(1)}: ` : ""}${plain(angle.action)}.`;
    return [angles.length > 1 ? `[${clock(from)}-${clock(at)}s]` : "", told, ...lines, lines.length ? runsOn(angles, i, pace) : ""].filter(Boolean).join(" ");
  }).join(" ");
}

/**
 * A shot's words with its angles' seconds stretched or drawn in to the length it is made at. A shot can be made longer or
 * shorter after it was planned (by hand, by a voice, in an alternative), and a person may have rewritten its angles: only the
 * clock is changed, never a word. Words without a list of angles come back as they are.
 */
export function clockedTo(words: string, durationSec: number): string {
  const ends = [...words.matchAll(SHOT_CLOCK)].map((found) => Number(found[2]));
  const last = Math.max(0, ...ends);
  if (!last || Math.abs(last - durationSec) < 0.05) return words;
  return words.replace(SHOT_CLOCK, (_all, from: string, to: string) => `[${clock((Number(from) * durationSec) / last)}-${clock((Number(to) * durationSec) / last)}s]`);
}

/** How near an angle's own words say it is. */
const SIZE_READ: ReadonlyArray<[RegExp, ShotType]> = [[/\bextreme close-?up\b/i, "extreme-close"], [/\bmedium close-?up\b/i, "medium-close"], [/\bclose-?up\b/i, "close"], [/\bextreme wide\b/i, "extreme-wide"], [/\b(?:full|wide) shot\b/i, "wide"], [/\bmedium (?:wide )?shot\b/i, "medium"]];
const HIDES_FACES = new RegExp(`\\b${NO_FACE}\\b`, "i");
const inWords = (text: string, name: string) => { const bare = name.trim().replace(/^(?:the|an?)\s+/i, ""); return bare !== "" && new RegExp(`(?<![\\p{L}\\p{N}])${bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text); };
/**
 * Whose face is seen in an angle as its words are now. With the words that hide one taken out, those it names show theirs. One that
 * was rewritten shows the faces it was planned with while it still speaks of them, and is open where it speaks of somebody else.
 */
function facesNow(plan: ShotAngle, text: string, cast: readonly string[]): string[] | undefined {
  if (HIDES_FACES.test(text)) return [];
  if (!plan.faces) return undefined;
  const told = plan.faces.length || !showsAnybody(plan, cast) ? null : cast.filter((name) => inWords(text, name));
  if (told) return told.length ? told : undefined;
  const left = plan.faces.filter((name) => inWords(text, name) || !inWords(`${plan.action} ${plan.camera ?? ""}`, name));
  return left.length || !plan.faces.length ? left : undefined;
}
const withFaces = (faces: string[] | undefined) => (faces ? { faces } : {});

/**
 * The angles a shot is made with, as its words list them now. A person may have rewritten the list since it was planned: the
 * clip is made from the words, so it is judged by them too. An angle left as it was planned keeps its size and its camera, and one
 * with a word changed in it keeps what it still says of them. A list that is gone was written over with one view of everything: read
 * as the angles it once had, a take with no cut in it was sent to be checked for eight. `cast` is who is in the shot.
 */
export function anglesAsWritten(words: string, planned: readonly ShotAngle[], dialogue: readonly Line[] = [], cast: readonly string[] = []): ShotAngle[] {
  const marks = [...words.matchAll(SHOT_CLOCK)];
  // One view has no clock. A list of several that is gone was written over, and what it said of faces went with it.
  if (!marks.length) {
    const run = /\bMotion:\s([^\n]*)/.exec(words)?.[1] ?? words.split("\n")[0]!;
    if (planned.length < 2 && stillTells(run, planned.map((angle) => angle.action), cast)) return planned.map(({ faces, ...angle }) => ({ ...angle, ...withFaces(facesNow({ ...angle, ...withFaces(faces) }, run, cast)) }));
    const says = dialogue.map((row) => row.line), action = plain(withoutPlacedLines(run, dialogue));
    return [{ sec: tenth(planned.reduce((sum, angle) => sum + angle.sec, 0)), action: action || plain(planned.map((angle) => angle.action).join(". ")), ...(says.length ? { says } : {}), ...withFaces(HIDES_FACES.test(run) ? [] : undefined) }];
  }
  return marks.map((mark, i) => {
    const from = mark.index + mark[0].length, next = marks[i + 1]?.index ?? words.length;
    const text = words.slice(from, next).split("\n")[0]!, sec = tenth(Number(mark[2]) - Number(mark[1]));
    const known = planned.find((angle) => text.includes(plain(angle.action)));
    const says = dialogue.filter((row) => text.includes(row.line)).map((row) => row.line);
    if (known) {
      const { says: _says, faces: _faces, ...rest } = known;
      return { ...rest, sec, ...(says.length ? { says } : {}), ...withFaces(facesNow(known, text, cast)) };
    }
    // The one that stood in its place, unless its words are somewhere else in the list now.
    const was = marks.length === planned.length && !words.includes(plain(planned[i]!.action)) ? planned[i]! : undefined, colon = text.indexOf(":"), view = colon > 0 ? text.slice(0, Math.min(colon, 200)) : "";
    const read = SIZE_READ.find(([says]) => says.test(view))?.[1], size = read === "wide" && was?.size === "extreme-wide" ? was.size : read;
    const camera = was?.camera && view.toLowerCase().includes(plain(was.camera).toLowerCase()) ? was.camera : undefined;
    return { sec, ...(size ? { size } : {}), ...(camera ? { camera } : {}), ...withFaces(was ? facesNow(was, text, cast) : HIDES_FACES.test(text) ? [] : undefined), action: plain(withoutPlacedLines(text, dialogue).replace(/(?<!\s)\s*The voice carries on over the next (?:\d+ )?angles?\./, "")), ...(says.length ? { says } : {}) };
  }).filter((angle) => angle.action);
}

/** The seconds a clip is cut at: the end of every angle but the last. A clip made longer than its shot has its angles told over all of it. */
export function angleCuts(angles: readonly Pick<ShotAngle, "sec">[], madeSec: number): number[] {
  const told = angles.reduce((sum, angle) => sum + angle.sec, 0), stretch = told > 0 && Math.abs(madeSec - told) >= 0.05 ? madeSec / told : 1;
  let at = 0;
  return angles.slice(0, -1).map((angle) => (at += angle.sec) * stretch);
}

const literally = (text: string) => text.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** The words of a shot without the lines its angles already carry, so nobody says one twice. */
export function withoutPlacedLines(words: string, dialogue: readonly Line[]): string {
  let out = words;
  for (const row of dialogue) {
    const set = scriptedLine(out, row.line);
    if (set) { out = `${out.slice(0, set.at)}${out.slice(set.at + set.length)}`; continue; }
    if (!row.line.trim()) continue;
    // A line with no name beside it, as people write their own, goes whole; one inside a sentence leaves the sentence.
    const quoted = `["“]${literally(row.line)}["”]`, before = out;
    out = out.replace(new RegExp(`(^|\\n|[.!?…]\\s+)[ \\t]*${quoted}[ \\t]*`, "u"), "$1");
    if (out === before) out = out.replace(new RegExp(`\\s+(?:says|asks|replies|whispers|shouts|answers|calls|adds)\\b[^"“\\n]{0,20}${quoted}`, "u"), " speaks.");
    // "To camera: ..." and "She taps the bottle - ..." lead up to what is said, and are over without it.
    if (out === before) out = out.replace(new RegExp(`[ \\t]*[:,–—-][ \\t]*${quoted}(?=[ \\t]*(?:\\n|$|\\p{Lu}))`, "u"), ".");
  }
  return out.replace(/[ \t]{2,}/g, " ").replace(/[ \t]*\n(?:[ \t]*\n)*/g, "\n").trim();
}

/** Whether a shot is cut between angles inside its clip, or is one angle of a film that is shot that way. */
export const hasAngles = (shot: Pick<PlannedShot, "angles">): boolean => Boolean(shot.angles?.length);

/** The angles with what the checks left in the shot's actions, which they read and may correct. */
export function withCheckedActions<T extends Pick<PlannedShot, "angles" | "beats">>(shot: T): T {
  if (!shot.angles?.length || shot.beats?.length !== shot.angles.length) return shot;
  return { ...shot, angles: shot.angles.map((angle, i) => ({ ...angle, action: shot.beats![i]! })) };
}

const OPENING = /\bOpens with:\s/;
/** Where a run's words start to list its angles. */
const LISTED = /\bMotion:\s(?=\[)/;

/**
 * How near a run's first picture is. The video model learns everybody and everything from it: where a kind's own is wide, it is
 * never closer than a medium wide shot, nor so wide that they are specks; any other is as near as the first angle, and no nearer
 * than a face, or the thing itself, can be known by. A face the clip will show is learned here too, where bodies are thrown about
 * (`near`): in a wide picture it would be too small to copy.
 */
const openingSize = (first: ShotAngle | undefined, { wide, people, near }: { wide: boolean; people: boolean; near?: boolean }): string =>
  wide ? (first?.size === "medium" || (near && first?.faces?.length) ? "Medium wide shot" : "Wide shot") : SIZE_SAID[!first?.size ? "medium" : first.size !== "extreme-close" && !(people && first.size === "close") ? first.size : people ? "medium-close" : "close"];

/**
 * A run's words with only what its first picture needs: how near it is, how it opens, then who is in it, the place and the light.
 * What the writer says happens, and the angles it happens in, come later in the clip: a first frame drawn from all of it showed
 * the whole scene at once.
 */
export function openingOf(words: string, first?: ShotAngle, frame: { wide: boolean; people: boolean; near?: boolean } = { wide: true, people: true }): string {
  const at = words.search(OPENING);
  if (at < 0) return words;
  const opens = words.slice(at).replace(/(?<![ \t])[ \t]*\bMotion:\s[^\n]*/, "").replace(OPENING, ""), nearer = frame.wide && frame.near && first?.faces?.length;
  // Drawn nearer than the plan opens it, so that a face can be learned from it, it is not told that it is wide as well.
  const told = nearer ? opens.replace(/^(?:(?:an?|extreme|very) )*wide(?: (?:shot|view))?(?:[,:]| on| of)\s+(\p{L})/iu, (_all, letter: string) => letter.toUpperCase()) : opens;
  return `Opens with: ${openingSize(first, frame)}. ${told}`;
}

/**
 * A run as its clip is told it, at the length it is made at. Its words hold the same events twice: as the writer put
 * them, and angle by angle, each at its second. Each is called what it is, or a model may play the first on top of the second.
 * A part of a longer run has only its first angle's own words for both of those (`partedAngles`): the list says them, once.
 */
export function runToSend(words: string, durationSec: number): string {
  const timed = clockedTo(words, durationSec), at = timed.search(OPENING);
  if (at < 0) return timed.replace(LISTED, EACH_AT_ITS_SECOND);
  const from = timed.search(LISTED), until = from < at ? timed.length : from, list = norm(timed.slice(until));
  const said = (text: string) => Boolean(list) && ` ${list} `.includes(` ${norm(text)} `);
  const short = timed.slice(0, at).replace(/\s+/g, " ").trim(), opens = timed.slice(at, until).trim();
  return [short && !said(short) ? `What happens, in short: ${short}` : "", said(opens.replace(OPENING, "")) ? "" : opens, timed.slice(until)].filter(Boolean).join(" ").replace(LISTED, EACH_AT_ITS_SECOND);
}
