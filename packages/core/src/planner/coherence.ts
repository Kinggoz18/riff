import { CAMERA_WORDS_MAX, clipText } from "./clip.js";
import type { PlannedShot } from "./parse.js";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { FRAMING_TO_TYPE } from "../harness/spec.js";
import { recipeById } from "../blocking/recipes/index.js";
import { fitDurationToModel } from "./fit.js";
import { speechSeconds } from "./templates.js";
import { samePerson } from "./people.js";
import { readForName, withoutLonger } from "./everyday-names.js";
import { scriptedLine, withoutSpokenLines } from "../harness/dialogue.js";
import { actionWords, pieceText, setPiece, settleBeats, wordPieces, type WordPiece } from "./words.js";
import { sidesByShot, spatialFaults, spatialRepair, type PlannedLayout } from "./spatial.js";

/**
 * Coherence: a planned shot says one thing. Its fields (the camera pick, the cast, the size, the recipe, the length) and its
 * words (the prompt, motion, blocking and end state, all of which are sent) are read by different parts of the app: the pick
 * adds a camera phrase, the cast attaches each person's picture, the words are the prompt. When they disagree the model is
 * sent both. The planner, the review and every free fix can leave them disagreeing, so this is checked as a class, once, after
 * all of them, and repaired in one place.
 *
 * The words win. They are what the person reads and edits, and on a script they are the writer's own, so a repair changes a
 * field to match the words, never the other way round. A fix that wants to change what a shot shows changes the words too.
 */
export const SHOT_INVARIANTS = [
  ["camera", "The camera pick, the camera words and the shot's own words agree: a still camera, or one and the same move."],
  ["cast", "Everyone the words show is in the cast, and nobody the words call off screen, absent or behind the camera is."],
  ["single", "A shot whose words fill the frame with one face has no one else in its cast and no listener."],
  ["size", "The framing, the shot size and the size the words open with are the same."],
  ["listener", "A listener seen over a shoulder is one of the plan's people, is in the cast, and stands on their own side of the frame."],
  ["speaker", "Whoever speaks is in the shot, or off screen by the words, and the shot lasts as long as the line."],
  ["recipe", "A recipe fits the shot: the fall recipe only with a fall, a still recipe only with a still camera, a moving one only with a move."],
  ["end", "The end state shows nobody the cast leaves out and no more contact than the motion."],
  ["people", "Every person in a cast is one of the plan's people."],
  ["timing", "Nothing is said to last longer than the shot, and the shot's length is one the model makes."],
  ["side", "Everyone, and every fixed prop, keeps their side of the frame in every shot of a place, wide or close; a side changes only in a shot that shows the move, and a new place starts its own plan."],
  ["facing", "People who talk face each other: whoever is frame-left looks, turns and steps camera-right toward the other, also in their close shots."],
  ["shoulder", "A shot over someone's shoulder has that shoulder on their own side of the frame."],
] as const;

export type InvariantId = (typeof SHOT_INVARIANTS)[number][0];
/** `shot` starts at 1. */
export type Incoherence = { shot: number; invariant: InvariantId; problem: string };

export type CoherenceContext = {
  /** A pasted script or long text: its words and its timing are never changed, only the fields beside them. */
  keepWords?: boolean;
  /** A track sets the lengths. */
  keepLengths?: boolean;
  limits?: { min: number | null; max: number | null; durations: readonly number[] } | null;
  /** Everyone the plan and the project know. Without it, the names in the shots' cast lists are the plan's people. */
  people?: ReadonlyArray<{ name: string; look?: string }>;
  /** The layout the planner or the review wrote: each person's side per place. */
  layout?: readonly PlannedLayout[] | null;
  /** The shared scene's words, whose props line carries the fixed layout. */
  scene?: { setting?: string; props?: string } | null;
};

const spatialOf = (names: readonly string[], ctx: CoherenceContext) => ({ names, layout: ctx.layout ?? null, scene: ctx.scene ?? null });

const escapeName = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const unquoted = (text: string) => text.replace(/["“][^"”\n]*["”]/g, " ");
const tidy = (text: string) => text.replace(/[ \t]{2,}/g, " ").replace(/\s+([.,;!?])/g, "$1").replace(/,(?:\s*,)+/g, ",").replace(/([.!?])\s*[,;]/g, "$1").replace(/,\s*([.!?])/g, "$1").replace(/^[\s,;]+/, "").trim();
/** The pieces a repair may rewrite: on a script, never the prompt. */
const editable = (shot: PlannedShot, ctx: CoherenceContext): WordPiece[] => wordPieces(shot).filter((piece) => pieceText(shot, piece) && (piece !== "prompt" || !ctx.keepWords));
/**
 * What a shot says over its whole length. How it opens is left out: a first frame that is empty, or without someone who comes
 * in later, says nothing about who the shot shows.
 */
const allWords = (shot: PlannedShot) => wordPieces(shot).filter((piece) => piece !== "openState").map((piece) => unquoted(pieceText(shot, piece))).join(" . ");
const castOf = (shot: PlannedShot) => shot.cast ?? [];
/** One rule for names everywhere: case, spacing and a leading article do not matter. */
const same = samePerson;

/** Everyone the plan knows by name. */
export function planPeople(shots: readonly PlannedShot[], ctx: CoherenceContext): string[] {
  const out: string[] = [];
  for (const name of [...(ctx.people ?? []).map((row) => row.name), ...(ctx.people ? [] : shots.flatMap((shot) => castOf(shot)))]) {
    const clean = name.trim();
    if (clean && !out.some((row) => same(row, clean))) out.push(clean);
  }
  return out;
}

// ---------------------------------------------------------------- who is in the frame

const NOT_A_PERSON = /^(?:narrator|voice ?over|vo|voice|speaker|all|both|everyone|crowd)$/i;
const BODY_PART = /^(?:head|face|shoulders?|back|hands?|arms?|eyes|body|legs?|feet|silhouette|profile|figure|reflection)\b/i;
const OFF_AFTER = /^(?:'s)?[\s,(]*(?:who )?(?:(?!(?:at|to|toward|towards|on|past|with|and|or)\b)[a-z-]+ ){0,2}(?:off-?screen|off-?camera|off[- ]frame|out of (?:the )?(?:frame|shot|view)|unseen|not (?:in (?:the )?(?:frame|shot)|visible|seen|shown)|behind the camera)\b/i;
const OFF_BEFORE = /\b(?:off-?screen|off-?camera|unseen|the voice of|voice of)\s+$/i;
const VOICE_AFTER = /^'s\s+(?:off-?screen\s+)?voice\b/i;
const TARGET_BEFORE = /\b(?:at|toward|towards|to|on|onto|about|for|facing|watching|eyeing|addressing|past|from|away from)\s+$/i;
/** Words that put someone in frame whatever comes before the name. */
const SEEN_AFTER = /^(?:'s (?:back|shoulders?|silhouette)\b|[^.,;]{0,24}?\b(?:visible|in (?:the )?(?:foreground|background|frame)|frame[- ](?:left|right|centre|center))\b)/i;

/** Words that say there is nobody in the picture. */
const NOBODY = /\b(?:no people|no one (?:is )?(?:in|visible)|nobody (?:is )?(?:in|visible)?|without (?:any )?people|no people visible|deserted)\b/i;
/** Words that fill the frame with one face, so nobody else can be in it. */
const ONE_FACE = /\bface fills (?:the )?frame\b|\bfills? (?:the )?(?:whole |entire )?frame\b|\bonly (?:her|his|their|[\p{Lu}][\p{L}-]*'s) (?:face|eyes)\b|\bface and shoulders (?:only|visible)\b|\bonly (?:her|his|their) face and shoulders\b/iu;

export type Presence = "seen" | "off" | "target" | "none";

/**
 * Where the words put a person. "seen": in the frame. "off": the words say off screen, unseen or only a voice. "target":
 * named only as what someone looks, points or walks at. "none": not named (the words may still show them as "she").
 * In a run of angles someone is seen in one and only heard in the next ("his voice carries across the roof"), and is there.
 * `others` are the rest of the cast: where one of them is Young Emil, his name does not put Emil in the shot.
 */
export function presence(shot: PlannedShot, name: string, others: readonly string[] = []): Presence {
  const text = withoutLonger(allWords(shot), name, others);
  let seen = false, off = false, target = false;
  for (const m of text.matchAll(new RegExp(`(?<![\\p{L}])${escapeName(name)}(?![\\p{L}])`, "gu"))) {
    const before = text.slice(Math.max(0, m.index! - 24), m.index!);
    const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 60);
    if (OFF_AFTER.test(after) || OFF_BEFORE.test(before) || VOICE_AFTER.test(after)) { off = true; continue; }
    if (SEEN_AFTER.test(after)) { seen = true; continue; }
    const owned = /^'s\s+([\w-]+)/.exec(after);
    if (owned && !BODY_PART.test(owned[1]!)) continue;
    if (TARGET_BEFORE.test(before)) { target = true; continue; }
    seen = true;
  }
  return off && !(seen && shot.angles?.length) ? "off" : seen ? "seen" : target ? "target" : "none";
}

/** A delivery that says nobody sees who speaks: "voice-over, a low croak". */
const HEARD_ONLY = /\bvoice[- ]?over\b|\b(?:v\.? ?o|o\.? ?s)\.?(?=[\s,;.]|$)|\boff[- ]?(?:screen|camera)\b|\bunseen\b/i;
/**
 * Whether somebody who speaks in a shot is only heard in it: their lines say so ("HERON (V.O.)"), or the plan's own list of who is
 * in the shot leaves them out, and nothing that happens has them in it. Taken for a person of the shot, a storyteller was drawn
 * into every tale they told.
 */
export function onlyHeard(shot: PlannedShot, name: string): boolean {
  const lines = (shot.dialogue ?? []).filter((row) => samePerson(row.who, name)), listed = (rows?: readonly string[]) => (rows ?? []).some((row) => samePerson(row, name));
  if (!lines.length || listed(shot.openPeople)) return false;
  const words = [withoutSpokenLines(shot.prompt, lines), shot.openState, ...(shot.beats ?? []), ...(shot.angles ?? []).map((angle) => angle.action)].join(" ");
  // "A mark on the glass" does not put Mark in the room.
  const others = [...(shot.cast ?? []), ...(shot.openPeople ?? []), ...(shot.dialogue ?? []).map((row) => row.who)];
  if (new RegExp(`(?<![\\p{L}])${escapeName(name)}(?![\\p{L}])`, "iu").test(readForName(words, name, others))) return false;
  return lines.every((row) => scriptedLine(shot.prompt, row.line)?.offScreen === true || HEARD_ONLY.test(row.delivery ?? "")) || (Boolean(shot.angles?.length) && shot.cast !== undefined && !listed(shot.cast));
}

/** Whether the words fill the frame with one face. */
export const fillsFrame = (shot: PlannedShot) => ONE_FACE.test(allWords(shot));

/**
 * Who speaks in a shot: a capitalised name, or anyone the plan knows by name, whatever its case ("The presenter"). A role the
 * plan does not know ("the waiter", "Speaker") is not counted as a person.
 */
export const speakersOf = (shot: PlannedShot, known: readonly string[] = []) => (shot.dialogue ?? []).map((row) => row.who.trim()).filter((who) => who && !NOT_A_PERSON.test(who) && (known.some((name) => samePerson(name, who)) || /^\p{Lu}[\p{L}'-]*(?: \p{Lu}[\p{L}'-]*){0,2}$/u.test(who)));

/**
 * The cast the words give a shot: whoever they show and whoever speaks in it, with nobody they call off screen. Someone the
 * cast lists and the words never name is kept (the words may say "she"), unless the words say nobody is there. Someone named
 * only as what another person looks at is kept in a wide shot, where they may well be in frame, and never added.
 */
export function castByWords(shot: PlannedShot, names: readonly string[]): string[] {
  const speaking = speakersOf(shot, names);
  const one = fillsFrame(shot);
  const empty = NOBODY.test(allWords(shot));
  const out: string[] = [], everyone = [...names, ...castOf(shot)];
  const add = (name: string) => { if (!out.some((row) => same(row, name))) out.push(name); };
  for (const name of castOf(shot)) {
    const where = presence(shot, name, everyone);
    const speaks = speaking.some((who) => same(who, name));
    if (where === "off") continue;
    if (where === "target" && one && !speaks) continue;
    if (where === "none" && empty && !speaks) continue;
    add(name);
  }
  for (const name of names) if (presence(shot, name, everyone) === "seen") add(name);
  for (const who of speaking) if (presence(shot, who, everyone) !== "off") add(names.find((name) => same(name, who)) ?? who);
  return out;
}

// ---------------------------------------------------------------- the camera

const CAMERA_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/\bdolly[- ]zoom\b/i, "dolly-zoom"],
  [/\b(?:push(?:es|ing)?[- ]in|dolly(?:ing)? in|moves? in|track(?:s|ing)? in)\b/i, "push-in"],
  [/\b(?:pull(?:s|ing)?[- ](?:out|back)|dolly(?:ing)? out|pull-?out|track(?:s|ing)? back)\b/i, "pull-out"],
  [/\borbit(?:s|ing)?\b[^.,;]*?\bleft\b/i, "orbit-left"],
  [/\borbit(?:s|ing)?\b[^.,;]*?\bright\b/i, "orbit-right"],
  [/\bcrane(?:s|ing)?[- ]up\b|\bcamera rises\b/i, "crane-up"],
  [/\bcrane(?:s|ing)?[- ]down\b|\bcamera descends\b/i, "crane-down"],
  [/\btilt(?:s|ing)?[- ]up\b/i, "tilt-up"],
  [/\bpan(?:s|ning)?[- ]left\b/i, "pan-left"],
  [/\bpan(?:s|ning)?[- ]right\b/i, "pan-right"],
  [/\b(?:top[- ]down|overhead|bird'?s[- ]eye)\b/i, "top-down"],
  [/\b(?:subtle|slight|gentle) hand-?held\b|\bhand-?held,? (?:subtle|slight)\b/i, "handheld-subtle"],
  [/\bhand-?held\b/i, "handheld"],
];

const STILL_MOVE = /^\s*(?:static|still|locked(?:[- ]off)?|fixed|none|no (?:camera )?(?:move|movement|motion)|holds?(?: still)?|tripod)?\s*$/i;

/** Picks that end on the view they began with: locked off, straight down, or only breathing in someone's hand. */
const STAYING = new Set(["static", "handheld-subtle", "phone-vertical", "top-down"]);
/** Whether a shot's camera ends where it began, from its pick and, without one, its own camera words. */
export function cameraStays(presetId: string | null | undefined, motion: string | null | undefined): boolean {
  return presetId ? STAYING.has(presetId) : STILL_MOVE.test(motion ?? "");
}

/**
 * The camera pick a shot's own camera words name: a still camera for still words or none, the move they describe when a pick
 * has it, and null when they describe a move no pick has (the words then carry it). Only picks the app offers are returned.
 */
export function cameraPresetForWords(words: string, ids: readonly string[] = CAMERA_PRESETS.map((row) => row.id)): string | null {
  const pick = STILL_MOVE.test(words) ? "static" : CAMERA_WORDS.find(([pattern]) => pattern.test(words))?.[1] ?? null;
  return pick && ids.includes(pick) ? pick : null;
}

/**
 * A shot's own words saying the camera does not move. "Holds still frame-left" and "looks at the camera, still holding the jar"
 * say where someone is and what they do: read as a still camera they lost their middle ("holds-left") and stopped a camera that moves.
 */
const SAYS_STILL = /,?\s*\b(?:(?<!\b(?:to|toward|towards|at|facing|into|past|from|behind|near) (?:the )?)(?:the )?camera (?:is |stays |holds |remains |held |kept )?(?:completely |perfectly )?(?:still|static|locked[- ]off|fixed|motionless|stationary)|(?:static|locked[- ]off|fixed|still) (?:camera|frame)(?![- ](?:left|right|cent(?:re|er)|middle|edge|side)\b)|(?:the )?frame holds(?: completely| perfectly)? still|no camera (?:move|movement|motion))\b/i;
/** A shot's own words saying the camera moves, with the move. */
const SAYS_MOVE = /\b(?:the )?camera (?:slowly |gently |smoothly |steadily )?(?:push(?:es|ing)?|pull(?:s|ing)?|pans?|panning|tilts?|tilting|cranes?|craning|orbits?|orbiting|tracks?|tracking|follows?|following|doll(?:y|ies)|rises|descends|circles|glides|zooms?|drifts|sweeps|whips|moves)\b[^,.;]*|\b(?:tracking shot|whip[- ]pan|crane shot|dolly shot|hand-?held (?:camera|shot)|(?:slow|gentle) push[- ]in)\b[^,.;]*/i;

const OPPOSITE: ReadonlyArray<[RegExp, RegExp]> = [[/left/, /\bright\b/i], [/right/, /\bleft\b/i], [/up/, /\b(?:down|descends)\b/i], [/down/, /\b(?:up|rises)\b/i], [/-in$/, /\b(?:out|back)\b/i], [/-out$/, /\bin\b/i]];
const phraseOf = (id: string | null | undefined) => CAMERA_PRESETS.find((row) => row.id === id)?.phrase ?? "";
const moving = (pick: string | null | undefined) => Boolean(pick) && pick !== "static";
const fieldMoves = (shot: PlannedShot) => !STILL_MOVE.test(shot.cameraMotion ?? "");

/** Whether a shot's camera moves, by its pick or its words. */
export const cameraMoves = (shot: PlannedShot) => moving(shot.cameraPreset) || fieldMoves(shot);

/**
 * One camera for a shot, from the three places it is written. The shot's own words come first, then its camera words, then
 * its pick: the review can change the camera words but not the pick, and the person reads the words. A pick the words
 * contradict (pan left beside "pans right") is cleared, and the words carry the move.
 */
export function oneCamera(shot: PlannedShot): { cameraPreset: string | null; cameraMotion: string; still: boolean } {
  const words = unquoted([shot.prompt, actionWords(shot), shot.blocking ?? ""].join(" . "));
  const said = SAYS_MOVE.exec(words)?.[0]?.trim() ?? "";
  const field = fieldMoves(shot) ? (shot.cameraMotion ?? "").trim() : "";
  const explicitStill = Boolean(shot.cameraMotion?.trim()) && !field;
  if (!said && (SAYS_STILL.test(words) || explicitStill)) {
    // "camera still" in the words, or camera words that say static: still, whatever the pick says.
    return { cameraPreset: "static", cameraMotion: "static", still: true };
  }
  const moveWords = [field, said].filter(Boolean).join(" ; ");
  if (!moveWords) {
    if (!moving(shot.cameraPreset)) return { cameraPreset: "static", cameraMotion: "static", still: true };
    return { cameraPreset: shot.cameraPreset, cameraMotion: phraseOf(shot.cameraPreset) || shot.cameraPreset!, still: false };
  }
  const named = (field ? cameraPresetForWords(field) : null) ?? cameraPresetForWords(said);
  const pick = moving(shot.cameraPreset) ? shot.cameraPreset! : null;
  const against = pick ? OPPOSITE.some(([mine, theirs]) => mine.test(pick) && theirs.test(moveWords) && !new RegExp(`\\b${pick.split("-").pop()}\\b`, "i").test(moveWords)) : false;
  const kept = named && named !== "static" ? named : pick && !against ? pick : null;
  return { cameraPreset: kept, cameraMotion: clipText(field || said, CAMERA_WORDS_MAX), still: false };
}

// ---------------------------------------------------------------- size, recipe, timing

const SIZE_WORDS: ReadonlyArray<[RegExp, string]> = [
  [/\bextreme[- ](?:wide|long)\b/i, "extreme-wide"],
  [/\bextreme[- ]close(?:[- ]?up)?\b/i, "extreme-close"],
  [/\bmedium[- ]close(?:[- ]?up)?\b/i, "medium-close"],
  [/\b(?:wide|long|establishing|full)[- ](?:two[- ]?)?shot\b|\bwide of\b/i, "wide"],
  [/\bmedium[- ](?:two[- ]?)?shot\b|\bmedium of\b/i, "medium"],
  [/\b(?:close[- ]?up|close shot|tight shot)\b|^\W*close on\b/i, "close"],
];
const TYPE_TO_FRAMING: Record<string, string | null> = { "extreme-wide": "wide", wide: "wide", medium: "medium", "medium-close": null, close: "close-up", "extreme-close": "extreme-close-up" };

/** A size said by distance: whose face is right at the camera, or fills the frame. */
const FACE_NEAR = /\b(?:face|head)\b[^.,;]{0,24}?\b(?:very |right |up )?close to (?:the )?(?:camera|lens)\b|\b(?:face|head) fills (?:the )?(?:whole |entire )?frame\b|\bclose to (?:the )?(?:camera|lens)\b[^.;]{0,24}?\b(?:face|head)\b/i;

/** The size a shot's words open with, or say by distance, or null when they do not say. */
export function sizeInWords(prompt: string): string | null {
  const head = unquoted(prompt).slice(0, 90);
  let best: { at: number; type: string } | null = null;
  for (const [pattern, type] of SIZE_WORDS) { const m = pattern.exec(head); if (m && (!best || m.index < best.at)) best = { at: m.index, type }; }
  // Words that name no size may still say one by distance: a face close to the camera, or filling the frame, is a close shot.
  return best?.type ?? (FACE_NEAR.test(unquoted(prompt)) ? "close" : null);
}

/** The size and framing a shot should carry: the size its words open with, else the one it already has. */
function oneSize(shot: PlannedShot): { shotType?: string; framing?: string } {
  const sized = shot.framing ? FRAMING_TO_TYPE[shot.framing] : undefined;
  const type = sizeInWords(shot.prompt) ?? shot.shotType ?? sized;
  if (!type) return { ...(shot.framing ? { framing: shot.framing } : {}) };
  // A framing that is not a size (over the shoulder, an insert, a product shot) says something else and stays.
  if (shot.framing && !sized) return { shotType: type, framing: shot.framing };
  const framing = sized === type || (shot.framing === "establishing" && (type === "wide" || type === "extreme-wide")) ? shot.framing : TYPE_TO_FRAMING[type] ?? undefined;
  return { shotType: type, ...(framing ? { framing } : {}) };
}

export const FALL = /\b(?:falls? (?:over|down|backwards?|forwards?|to the (?:ground|floor))|collapses?|faints?|tumbles?|topples? over|crashes to the (?:ground|floor)|drops? to the (?:ground|floor))\b/i;
export const KNEES = /\b(?:(\p{Lu}[\p{L}-]*)'s|(her|his|their)) knees buckle(?: and (?:she|he|they) (?:drops?|falls?|sinks?|collapses?)(?: straight)?(?: down)?)?|\b(?:drops?|falls?|crashes|collapses?|crumples?|sinks?|slumps?)(?: straight| heavily| hard)?(?: down)? (?:to|onto) (?:her|his|their) knees\b/u;
const KNOCKED = /\b(?:shoves?|trips?|knock(?:s|ed)? (?:down|over)|is (?:pushed|shoved|knocked))\b/i;

/** Why a shot's recipe does not fit it, or null. */
function recipeMisfit(shot: PlannedShot): string | null {
  const recipe = shot.recipe ? recipeById(shot.recipe) : null;
  if (!recipe) return null;
  const words = allWords(shot);
  if (recipe.id === "fall") return FALL.test(words) || KNEES.test(words) || KNOCKED.test(words) ? null : "The fall recipe is on a shot where nobody falls.";
  const moves = cameraMoves(shot);
  if (recipe.id === "locked-off" && moves) return "A still recipe is on a shot whose camera moves.";
  if (recipe.id !== "locked-off" && recipe.family === "camera" && !moves) return "A moving recipe is on a shot whose camera is still.";
  return null;
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const LASTS = /\b(over|for|across|lasting|during) (?:the (?:full|whole|entire) )?(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve) seconds\b/gi;
const secondsOf = (word: string) => NUMBER_WORDS[word.toLowerCase()] ?? Number(word);
/** The longest time a shot's words say something lasts, or 0. */
const saidLength = (text: string) => Math.max(0, ...[...text.matchAll(LASTS)].map((m) => secondsOf(m[2]!)));

/** How long a shot must be for its lines, at a length the model makes; never more than the model's longest. A run of angles is timed with its lines in it (`timedAngles`). */
function lineLength(shot: PlannedShot, ctx: CoherenceContext): number {
  const need = shot.angles?.length ? 0 : speechSeconds(shot.dialogue ?? []);
  if (!need) return 0;
  // A line longer than the longest clip is split across shots later; this shot can only be as long as the model allows.
  return ctx.limits ? fitDurationToModel(need, ctx.limits) : need;
}

const CONTACT = /\b(?:hugs?|hugging|embrac\w+|handshake|shak(?:e|es|ing) hands|hold(?:s|ing)? hands|hands? (?:clasp\w*|meet|join\w*|stack\w*)|clasp\w*|kiss\w*|high[- ]fiv\w+|arms? around|joined hands|(?:rest|place|put|lay)s? (?:a |his |her |their )?hand on|covers? (?:hers|his))\b/gi;
const contacts = (text: string) => [...unquoted(text).matchAll(CONTACT)].length;

const OVER_SHOULDER = /\s*Seen over ([\p{Lu}][\p{L}' -]*?)'s shoulder: [^.]*?\bframe-(left|right) edge[^.]*\./u;

// ---------------------------------------------------------------- the check and the repair

/** Every invariant a plan breaks, in shot order. An empty list is a plan whose shots each say one thing. */
export function shotIncoherence(shots: readonly PlannedShot[], ctx: CoherenceContext = {}): Incoherence[] {
  const out: Incoherence[] = [];
  const names = planPeople(shots, ctx);
  const walk = sidesByShot(shots, spatialOf(names, ctx));
  shots.forEach((shot, i) => {
    const n = i + 1;
    const where = walk[i]!.sides;
    const flag = (invariant: InvariantId, problem: string) => { out.push({ shot: n, invariant, problem }); };
    const words = allWords(shot);

    // A run cut between angles has a camera and a size in each of them, and none of its own.
    const run = Boolean(shot.angles?.length);
    const camera = oneCamera(shot);
    if (run) { /* its angles say it */ }
    else if ((shot.cameraPreset ?? null) !== camera.cameraPreset) flag("camera", `The pick is ${shot.cameraPreset ?? "empty"} but the words ask for ${camera.still ? "a still camera" : `"${camera.cameraMotion}"`}.`);
    else if (camera.still !== !fieldMoves(shot)) flag("camera", "The camera words and the pick disagree about whether the camera moves.");
    else if (!camera.still && SAYS_STILL.test(words)) flag("camera", "The words say the camera is still and that it moves.");

    const cast = castByWords(shot, names);
    const listed = castOf(shot);
    const extra = listed.filter((name) => !cast.some((row) => same(row, name)));
    const missing = cast.filter((name) => !listed.some((row) => same(row, name)));
    if (extra.length) {
      const one = fillsFrame(shot) && extra.some((name) => presence(shot, name, names) === "target");
      flag(one ? "single" : "cast", `${extra.join(" and ")} ${extra.length > 1 ? "are" : "is"} in the cast but ${one ? "the words fill the frame with one face" : "the words keep them out of the frame"}.`);
    }
    if (missing.length) {
      const speaks = missing.filter((name) => speakersOf(shot, names).some((who) => same(who, name)));
      const shown = missing.filter((name) => !speaks.includes(name));
      if (speaks.length) flag("speaker", `${speaks.join(" and ")} ${speaks.length > 1 ? "speak" : "speaks"} in the shot but ${speaks.length > 1 ? "are" : "is"} not in its cast.`);
      if (shown.length) flag(presence(shot, shown[0]!, names) === "seen" && unquoted(shot.endState ?? "").includes(shown[0]!) && !unquoted(`${shot.prompt} ${actionWords(shot)} ${shot.blocking ?? ""}`).includes(shown[0]!) ? "end" : "cast", `${shown.join(" and ")} ${shown.length > 1 ? "are" : "is"} in the shot's words but not in its cast.`);
    }
    if (ctx.people) {
      const strangers = listed.filter((name) => !names.some((row) => same(row, name)) && !speakersOf(shot, names).some((who) => same(who, name)));
      if (strangers.length) flag("people", `${strangers.join(" and ")} ${strangers.length > 1 ? "are" : "is"} in the cast but not one of the plan's people.`);
    }

    const over = OVER_SHOULDER.exec(shot.blocking ?? "");
    if (over) {
      const who = over[1]!;
      if (!names.some((name) => same(name, who))) flag("listener", `The listener "${who}" is not one of the plan's people.`);
      else if (fillsFrame(shot)) flag("single", `A listener was added to a shot whose words fill the frame with one face.`);
      else if (where.get(names.find((name) => same(name, who))!) && where.get(names.find((name) => same(name, who))!) !== over[2]) flag("listener", `${who} is put at the frame-${over[2]} edge but stands frame-${where.get(names.find((name) => same(name, who))!)}.`);
    }

    const size = oneSize(shot);
    if (run) { /* its angles say it */ }
    else if ((size.shotType ?? null) !== (shot.shotType ?? null)) flag("size", `The words open as a ${size.shotType} shot but the size is ${shot.shotType ?? "empty"}.`);
    else if ((size.framing ?? null) !== (shot.framing ?? null)) flag("size", `The framing (${shot.framing ?? "empty"}) is not the shot's size (${shot.shotType}).`);

    const misfit = run ? null : recipeMisfit(shot);
    if (misfit) flag("recipe", misfit);

    if (contacts(shot.endState ?? "") > Math.max(1, contacts(actionWords(shot)))) flag("end", "The end state has more contact than the motion.");

    if (!ctx.keepWords && !ctx.keepLengths) {
      const need = lineLength(shot, ctx);
      if (need > shot.durationSec) flag("speaker", `The line takes ${need} seconds and the shot lasts ${shot.durationSec}.`);
      if (ctx.limits && fitDurationToModel(shot.durationSec, ctx.limits) !== shot.durationSec) flag("timing", `${shot.durationSec} seconds is not a length the model makes.`);
    }
    const said = saidLength(`${ctx.keepWords ? "" : unquoted(shot.prompt)} ${unquoted(actionWords(shot))} ${shot.cameraMotion ?? ""}`);
    if (said > shot.durationSec) flag("timing", `Something is said to last ${said} seconds in a shot of ${shot.durationSec}.`);
  });
  for (const fault of spatialFaults(shots, spatialOf(names, ctx))) out.push({ shot: fault.shot, invariant: fault.kind, problem: fault.problem });
  return out.sort((a, b) => a.shot - b.shot);
}

/**
 * The plan with every broken invariant repaired, and what was done. A repair changes a field to match the words; where the
 * words themselves must change (a listener's line, a time that outlasts the shot) only the fields a path may rewrite are
 * touched, so a script keeps its words and its timing. Running it again changes nothing.
 */
export function coherentShots<T extends PlannedShot>(shots: readonly T[], ctx: CoherenceContext = {}): { shots: T[]; repairs: Incoherence[] } {
  const repairs: Incoherence[] = [];
  const names = planPeople(shots, ctx);
  // Where everyone stands comes first: a script's words are reported and never rewritten, so its sides are left as written.
  const placed = ctx.keepWords ? { shots: shots.map((shot) => ({ ...shot })), repairs: [] } : spatialRepair(shots, spatialOf(names, ctx));
  for (const row of placed.repairs) repairs.push({ shot: row.shot, invariant: row.kind, problem: row.problem });
  const next = placed.shots;
  next.forEach((shot, i) => {
    const done = (invariant: InvariantId, problem: string) => { repairs.push({ shot: i + 1, invariant, problem }); };

    // A listener's line a fix wrote: gone when the listener is nobody the plan knows or the frame is one face.
    const over = OVER_SHOULDER.exec(shot.blocking ?? "");
    if (over && (!names.some((name) => same(name, over[1]!)) || fillsFrame({ ...shot, blocking: (shot.blocking ?? "").replace(OVER_SHOULDER, "") }))) {
      shot.blocking = tidy((shot.blocking ?? "").replace(OVER_SHOULDER, " "));
      if (!shot.blocking) delete shot.blocking;
      shot.cast = castOf(shot).filter((name) => !same(name, over[1]!));
      done(names.some((name) => same(name, over[1]!)) ? "single" : "listener", `Took ${over[1]} out of the shot: ${names.some((name) => same(name, over[1]!)) ? "its words fill the frame with one face" : "they are not one of the plan's people"}.`);
    }

    const cast = castByWords(shot, names).filter((name) => !ctx.people || names.some((row) => same(row, name)) || speakersOf(shot, names).some((who) => same(who, name)));
    const listed = castOf(shot);
    if (cast.length !== listed.length || cast.some((name, k) => !same(name, listed[k] ?? ""))) {
      const out = listed.filter((name) => !cast.some((row) => same(row, name)));
      const added = cast.filter((name) => !listed.some((row) => same(row, name)));
      if (out.length || added.length || shot.cast !== undefined) shot.cast = cast;
      if (out.length) done(fillsFrame(shot) ? "single" : "cast", `Took ${out.join(" and ")} out of the cast: the words keep them out of the frame.`);
      if (added.length) done("cast", `Added ${added.join(" and ")} to the cast: the words show them.`);
    }

    const run = Boolean(shot.angles?.length);
    const size = oneSize(shot);
    if (!run && ((size.shotType ?? null) !== (shot.shotType ?? null) || (size.framing ?? null) !== (shot.framing ?? null))) {
      if (size.shotType) shot.shotType = size.shotType; else delete shot.shotType;
      if (size.framing) shot.framing = size.framing; else delete shot.framing;
      done("size", `Set the size to ${size.shotType ?? "none"}, as the words say.`);
    }

    const camera = oneCamera(shot);
    if (run) { /* each angle has its own camera */ }
    else if ((shot.cameraPreset ?? null) !== camera.cameraPreset || camera.still !== !fieldMoves(shot) || (!camera.still && SAYS_STILL.test(allWords(shot)))) {
      shot.cameraPreset = camera.cameraPreset;
      shot.cameraMotion = camera.cameraMotion;
      // A shot that moves does not also say "camera still" (a script's own words are left as written).
      if (!camera.still) { for (const piece of editable(shot, ctx)) { const text = pieceText(shot, piece); if (SAYS_STILL.test(text)) setPiece(shot, piece, tidy(text.replace(new RegExp(SAYS_STILL.source, "gi"), ""))); } settleBeats(shot); }
      done("camera", camera.still ? "Made the camera still, as the words say." : `Made the camera one move: ${camera.cameraMotion}.`);
    } else if (!shot.cameraMotion?.trim()) shot.cameraMotion = camera.cameraMotion;

    const misfit = run ? null : recipeMisfit(shot);
    if (misfit) { delete shot.recipe; done("recipe", `Took the recipe off: ${misfit.charAt(0).toLowerCase()}${misfit.slice(1)}`); }

    if (shot.endState && contacts(shot.endState) > Math.max(1, contacts(actionWords(shot)))) {
      const parts = shot.endState.replace(/[.\s]+$/, "").split(/[,;]\s+|\.\s+/);
      const first = parts.findIndex((part) => contacts(part) > 0);
      shot.endState = `${parts.slice(0, first + 1).join(", ")}.`;
      done("end", "Kept one contact in the end state, as in the motion.");
    }

    if (!ctx.keepWords && !ctx.keepLengths) {
      let length = shot.durationSec;
      if (ctx.limits) length = fitDurationToModel(length, ctx.limits);
      length = Math.max(length, lineLength(shot, ctx));
      if (length !== shot.durationSec) { done(length > shot.durationSec ? "speaker" : "timing", `Made the shot ${length} seconds.`); shot.durationSec = length; }
    }
    // Something said to last longer than the shot lasts as long as the shot.
    const shorten = (text: string) => text.replace(LASTS, (all, lead: string, count: string) => (secondsOf(count) > shot.durationSec ? `${lead} ${shot.durationSec} seconds` : all));
    let timed = false;
    for (const piece of editable(shot, ctx)) { const text = pieceText(shot, piece); if (shorten(text) !== text) { setPiece(shot, piece, shorten(text)); timed = true; } }
    if (shot.cameraMotion && shorten(shot.cameraMotion) !== shot.cameraMotion) { shot.cameraMotion = shorten(shot.cameraMotion); timed = true; }
    if (timed) done("timing", `Nothing lasts longer than the shot's ${shot.durationSec} seconds.`);
  });

  // A listener stands on their own side: read once every shot is otherwise settled.
  const walk = sidesByShot(next, spatialOf(names, ctx));
  next.forEach((shot, i) => {
    const where = walk[i]!.sides;
    const over = OVER_SHOULDER.exec(shot.blocking ?? "");
    const who = over ? names.find((name) => same(name, over[1]!)) : undefined;
    const side = who ? where.get(who) : undefined;
    if (over && side && side !== over[2]) {
      shot.blocking = shot.blocking!.replace(`frame-${over[2]} edge`, `frame-${side} edge`);
      repairs.push({ shot: i + 1, invariant: "listener", problem: `Put ${who} at the frame-${side} edge, where they stand.` });
    }
  });
  return { shots: next, repairs };
}

/** The line that puts a listener in a shot, in the one form the check reads back. */
export function overShoulderLine(listener: string, side: "left" | "right", speaks: boolean): string {
  return `Seen over ${listener}'s shoulder: ${listener} at the frame-${side} edge, back to the camera${speaks ? ", not speaking" : ""}.`;
}

/** A shot's words with nothing calling this person off screen, for a fix that puts them in the frame. */
export function withoutOffScreen(text: string, name: string): string {
  return tidy(text.replace(new RegExp(`((?<![\\p{L}])${escapeName(name)}(?![\\p{L}]))[\\s,(]*(?:who (?:is|stays|remains) |is |stays |remains |still )?(?:off-?screen|off-?camera|off[- ]frame|out of (?:the )?(?:frame|shot|view)|unseen)\\)?`, "giu"), "$1"));
}

/** A shot's words with nothing saying the camera is still, for a fix that gives it a move. */
export function withoutStillCamera(text: string): string {
  return tidy(text.replace(new RegExp(SAYS_STILL.source, "gi"), ""));
}
