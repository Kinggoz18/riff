import { asksForLook, withoutPicturedLooks, type People } from "./people.js";
import { clipText } from "./clip.js";
import type { PlannedCharacter, PlannedShot } from "./parse.js";
import { recipeById } from "../blocking/recipes/index.js";
import type { ProjectScene } from "./world.js";
import { fitDurationToModel } from "./fit.js";
import { briefTone, presenterFormat, speechSeconds, type BriefTone } from "./templates.js";
import { sidesByShot, spatialFaults, type PlannedLayout } from "./spatial.js";
import { cameraMoves, castByWords, coherentShots, FALL, fillsFrame, KNEES, overShoulderLine, planPeople, presence, speakersOf, withoutOffScreen, withoutStillCamera } from "./coherence.js";

/**
 * Direction checks: free checks that a plan is something a camera can film and an editor can cut, each with a free fix.
 * The planner is told the same rules (`DIRECTION_RULES`); these make sure they hold. The review, when it runs, rewrites
 * what a check flags; the fixes then run on its answer, so a plan is corrected even when the review is off or wrong.
 *
 * Nothing here is a limit of a model: a length a check asks for is fitted to what the video model makes.
 */

export type DirectionKind = "feeling" | "micro" | "portrait" | "alone" | "pace" | "slow" | "scene" | "sign" | "eyeline" | "touch" | "purpose" | "cast" | "twin" | "still" | "stunt" | "coherent" | "side" | "facing" | "look" | "clock" | "hook" | "delivery";
/** `shot` starts at 1; 0 is a note about the whole plan. */
export type DirectionLint = { shot: number; problem: string; kind: DirectionKind };

export type DirectionContext = {
  /** The person's own words, read for tone and for what they asked to be slow. */
  brief: string;
  format?: string | null;
  genre?: string | null;
  /** A pasted script or long text: its words and its timing stay; only the fields Riff filled in are corrected. */
  keepWords?: boolean;
  /** A track sets the lengths (a music video). */
  keepLengths?: boolean;
  /** The video model's lengths, so a corrected length is one it makes. */
  limits?: { min: number | null; max: number | null; durations: readonly number[] } | null;
  /** Everyone the plan and the project already know, with their looks: a name outside this list that speaks is a new person. */
  people?: ReadonlyArray<{ name: string; look?: string }>;
  /** The layout the planner or the review wrote, and the shared scene's words: where everyone stands. */
  layout?: readonly PlannedLayout[] | null;
  scene?: { setting?: string; props?: string } | null;
  /** The short already has its place: a project scene, scene pictures, or two or more places. */
  hasScene?: boolean;
  /** Everyone the plan knows by every name, and who has a picture: a person with one keeps the look in it. */
  who?: People;
  /** Words a second the short's own voices speak at, once one is made: a spoken shot is sized to it. */
  pace?: number | null;
};

const RULE = {
  lead: " Direct it like a film a camera can shoot. Say how the camera frames and moves, never what films it: the camera is never in the picture.",
  feeling: " Actions, not feelings: never name a feeling or a thought (defiant, vulnerable, hopeful, raw emotion, processing the news); show it as one thing done with the body, a prop or the place (she folds the napkin twice and pockets it; he kicks the tyre).",
  micro: " No small face acting: no tears, trembling, glistening or reddening eyes, twitches, swallows or lists of small facial moves; one clear move per shot that reads from across a room (a head turn, a step, putting something down).",
  portrait: " Scenes, not portraits: most shots show people doing something in the place, together or with a prop; at most one face close-up in every three shots and never two in a row; nobody just stands and reacts.",
  pace: " Pace by content: a silent reaction lasts 2 to 3 seconds, an empty establishing shot 3 to 4, a spoken line as long as it takes to say plus a beat, and no shot outlasts its action; vary the lengths. Do not write slow or slowly unless the brief asks for it.",
  place: " One place: a short set in one place has one fixed layout (what stands frame-left, frame-right and behind), written once in the top-level scene and true in every shot, close shots included.",
  sign: " Nothing written is shown: no names, signs, logos, labels or lettering on anything, quoted or not; describe the object instead (a red taco truck).",
  eyeline: " Eyelines: in every shot say where each person looks, from the fixed screen direction: someone frame-right looks camera-left at the person frame-left, also in their close shots; nobody looks into the lens unless they speak to the viewer.",
  touch: " Touch stays wide and simple: a handshake, a hug or held hands is one contact in a wide or medium shot with a still camera, never the detail of a close shot.",
  lines: " Spoken lines sound said, not written: plain words, the way this person talks; the picture carries the feeling.",
  lens: " Someone who speaks to the camera is the exception to both: say how the line is delivered as a process (what sets it off, the body first, the face last and held back) and give them one or two small behaviours, such as a half laugh or a glance at what they hold.",
  clock: " No clock on a person: write what they do and how, in order; seconds belong to the shot's length and the camera move, never to an action (not: holds it for two seconds). Say where someone is once, not again in motion, blocking and endState.",
  purpose: " Every shot has a purpose: say it in purpose, and cut a shot that has none.",
  space: " Keep the line: everyone keeps the side of the frame the layout gives them in every shot of a place, wide or close, and stands on the side of the prop they belong to; people who talk face each other (whoever is frame-left looks, turns and steps camera-right, whoever is frame-right camera-left), also in their own close shots; a shot over someone's shoulder has that shoulder on their own side. Nobody changes side unless a shot shows them walk past the other or swap places, and the new sides then hold.",
  cast: " Everyone who speaks or is seen is a character: list them in characters with a look of their own and in the cast of every shot they are in, however late they enter. Nobody is an identical twin or a lookalike of someone else: give them a different look.",
  move: " A still camera suits a gag or a line, but a film of only still shots is a slideshow: in a short of more than six shots, at least one shot in six has one simple camera move that follows an action (an entrance, a walk, a reveal).",
  stunt: " No whole-body stunts: no full spins, flips or cartwheels, and nobody drops, collapses or falls unless the shot uses the fall recipe; plan a smaller move instead (a half turn, a stagger, kneeling down).",
} as const;

/**
 * What the planner is told, and every line has a check below. A format with a presenter, a product or a track keeps its own
 * framing and pace rules, so the lines about portraits, eyelines and pace are left to it.
 */
export function directionRules(style: { format?: string | null } = {}): string {
  const story = STORY_FORMATS.has(style.format ?? "");
  const paced = style.format !== "music-video";
  return [RULE.lead, RULE.feeling, RULE.micro, presenterFormat(style.format) ? RULE.lens : "", RULE.clock, story ? RULE.portrait : "", paced ? RULE.pace : "", RULE.place, RULE.sign, story ? RULE.eyeline : "", RULE.space, RULE.touch, RULE.stunt, story ? RULE.move : "", RULE.cast, RULE.lines, RULE.purpose].join("");
}

/** The same rule for the fields Riff fills in on a pasted script, whose words stay as written. */
export const FILMABLE_FIELDS = "In the fields you fill, write only what a camera can film: actions, not feelings; no tears, trembling or lists of small facial moves; no words to be shown in the picture.";

const STORY_FORMATS = new Set(["", "short-story"]);
const isStory = (ctx: DirectionContext) => STORY_FORMATS.has(ctx.format ?? "");

const PARODY = /\b(?:parod(?:y|ies)|spoofs?|spoofing|satir\w+|send[- ]up|mockumentary|sitcom|comedy|comedic|comic|funny|hilarious|slapstick|farce|absurd\w*|deadpan|tongue[- ]in[- ]cheek|over[- ]the[- ]top|melodramatic|soap[- ]opera\w*|telenovela)\b|\blike an? (?:[\w-]+ ){0,3}?(?:drama|thriller|infomercial|heist film|war film|spy film|action film|horror film)\b/i;

/** The genre a brief asks for by its tone, or null when it leaves the choice open. A parody is comedy played straight. */
export function briefGenre(brief: string): string | null {
  return PARODY.test(brief) ? "comedy" : null;
}

const FEELING = new RegExp(
  "\\b(?:anger|rage|fury|sadness|sorrow|grief|despair|regret|remorse|guilt|shame|hope|joy|relief|dread|anxiety|vulnerability|defiance|resolve|determination|longing|loneliness|tenderness|affection|resentment|bitterness|jealousy|envy|confusion|disbelief|shock|emotions?|understanding|realisation|realization|revelation|nostalgia|melancholy|heartbreak|betrayal|admiration|contentment|frustration|desperation|sympathy|empathy|compassion|sincerity|warmth|openness"
  + "|vulnerable|defiant|devastated|heartbroken|hopeful|regretful|remorseful|wistful|bittersweet|conflicted|overwhelmed|anguished|resigned|joyful|sorrowful|mournful"
  + "|tough exterior|weight (?:visibly )?lift\\w*|tension (?:releas\\w+|drain\\w+|melt\\w+)|(?:his|her|their) features|processing)\\b"
  + "|(?<!deadpan |blank |neutral |flat |straight )\\bexpressions?\\b",
  "i",
);
/** Feeling words that ride on an action: the word goes, the action stays. */
const FEELING_WORD = /\s*\b(?:defensively|defiantly|sadly|hopefully|ruefully|wistfully|tenderly|lovingly|bitterly|guiltily|desperately|sincerely|genuinely|vulnerably|longingly|mournfully|joyfully|genuine|sincere|rueful|raw)\b/i;
const FEELING_TAIL = new RegExp(`\\s+(?:with|in|from|through|out of)\\s+(?:[\\w'-]+\\s+){0,4}?(?:${FEELING.source}).*$`, "i");

const MICRO = /\b(?:tears?|teary|tearful|weeps?|weeping|sobs?|sobbing|glisten\w*|welling|misty|redden\w*|trembl\w*|quiver\w*|twitch\w*|nostrils?|swallows?|swallowing|gulps?|throat|micro-?expressions?|tension lines|wet eyes)\b|\bblinks? (?:rapidly|slowly|back)|\beyes? (?:soften\w*|brighten\w*|moisten\w*|searching|crinkl\w*|(?:are )?(?:open and )?wet)\b|\bjaw (?:muscles?|flex\w*)|\blips? (?:quiver\w*|trembl\w*)|\bcorners? of (?:his|her|their|the) mouth/i;
const FACE_PART = /\b(eyes?|eyebrows?|brows?|mouth|lips?|jaw|nostrils?|throat|cheeks?|chin)\b/i;

const SLOW = /\s*\b(?:very |ever so )?slow(?:ly)?\b(?![- ]mo)/i;
const ASKS_SLOW = /\b(?:slow\w*|calm\w*|gentle|gently|dream\w*|meditat\w*|serene|linger\w*|peaceful|quiet|still|tranquil)\b/i;

const CONTACT = /\b(?:hugs?|hugging|embrac\w+|handshake|shak(?:e|es|ing) hands|hold(?:s|ing)? hands|hands? (?:clasp\w*|meet|join\w*|stack\w*)|clasp\w*|kiss\w*|high[- ]fiv\w+|arms? around|joined hands|(?:rest|place|put|lay)s? (?:a |his |her |their )?hand on|covers? (?:hers|his))\b/i;

/** Every match of a pattern that is written to find the first. */
const every = (re: RegExp) => new RegExp(re.source, "gi");

const CLOSE_TYPES = new Set(["close", "extreme-close"]);
const CLOSE_FRAMINGS = new Set(["close-up", "extreme-close-up"]);
const WIDE_TYPES = new Set(["wide", "extreme-wide"]);
const OBJECT_FRAMINGS = new Set(["insert", "product"]);

const people = (shot: PlannedShot) => shot.cast ?? [];
const isClose = (shot: PlannedShot) => (shot.shotType ? CLOSE_TYPES.has(shot.shotType) : CLOSE_FRAMINGS.has(shot.framing ?? ""));
/** A close shot of a person. A product, an insert or a shot with nobody in it is not a portrait. */
const isFaceClose = (shot: PlannedShot) => isClose(shot) && !OBJECT_FRAMINGS.has(shot.framing ?? "") && (shot.cast === undefined || shot.cast.length > 0);

/** Text between quotation marks: a phrase that does not start or end inside a word, so an apostrophe never opens one. */
const QUOTED = /(?<![A-Za-z])(['"“‘])([^\n]{1,60}?)['"”’](?![A-Za-z])/;
const SPOKEN_BEFORE = /(?:\b(?:says?|said|asks?|asked|shouts?|yells?|whispers?|repl(?:y|ies)|answers?|mutters?|calls?(?: out)?|sings?|announces?|declares?|adds?|cries|line|voice ?over)|:)\s*,?\s*$/i;
const SIGN_WORD = /\b(?:sign\w*|logo\w*|label\w*|banner|neon|billboard|poster|placard|lettering|letters|painted|printed|written|stencil\w*|emblazoned|name ?tag|badge|decal|reads?|reading|marked|titled)\b/i;
const SIGN_LEAD = /\s*\b(?:with|reading|that reads|which reads|that says|saying|labelled|labeled|marked|titled)\s*$/i;
const SIGN_TRAIL = /^\s*(?:hand-)?(?:painted|printed|written|stencill?ed|lettered|emblazoned|spelled out)(?:\s+in\s+[\w\s-]{1,20}?(?:letters|lettering|paint|script|neon))?(?:\s+(?:on|across|along|above|over)\s+(?:the|its|his|her|their)\s+(?:[\w-]+\s){0,2}?[\w-]+)?/i;

type Shown = { start: number; end: number };
/** Quoted words a shot asks to be shown in the picture (a sign, a painted name), never a spoken line. */
function shownWords(text: string): Shown[] {
  const out: Shown[] = [];
  for (const m of text.matchAll(every(QUOTED))) {
    const at = m.index!;
    const before = text.slice(Math.max(0, at - 40), at);
    if (SPOKEN_BEFORE.test(before)) continue;
    const after = text.slice(at + m[0].length, at + m[0].length + 30);
    const lead = SIGN_LEAD.exec(before);
    const trail = SIGN_TRAIL.exec(after);
    const sentenceBefore = before.slice(before.search(/[^.!?]*$/));
    if (!lead && !trail && !SIGN_WORD.test(sentenceBefore) && !SIGN_WORD.test(after.split(/[.!?]/)[0]!)) continue;
    out.push({ start: at - (lead ? lead[0].length : 0), end: at + m[0].length + (trail ? trail[0].length : 0) });
  }
  return out;
}

/** A shot's words without the lettering it asks to be shown. Spoken lines stay exactly as written. */
export function withoutShownWords(text: string): string {
  const found = shownWords(text);
  if (!found.length) return text;
  let out = text;
  for (const row of [...found].reverse()) out = out.slice(0, row.start) + out.slice(row.end);
  return tidy(out);
}

const tidy = (text: string) => text.replace(/[ \t]{2,}/g, " ").replace(/\s+([.,;!?])/g, "$1").replace(/,(?:\s*,)+/g, ",").replace(/([.!?])\s*[,;]/g, "$1").replace(/^[\s,;]+/, "").trim();
const upperFirst = (text: string) => (text ? text[0]!.toUpperCase() + text.slice(1) : text);

/**
 * A text without its feeling and small-acting parts. A feeling that rides on an action loses only the feeling ("eyes fixed
 * forward with barely controlled anger" keeps "eyes fixed forward"); a part that is only a feeling or a small facial move
 * goes whole. Quoted lines are never touched. Returns null when nothing a camera can film would be left.
 */
function filmable(text: string): string | null {
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const kept: string[] = [];
  for (const sentence of sentences) {
    if (/["“”]/.test(sentence)) { kept.push(sentence); continue; }
    const end = /[.!?]+$/.exec(sentence)?.[0] ?? ".";
    const clauses = sentence.replace(/[.!?]+$/, "").split(/[,;]\s+/);
    const good: string[] = [];
    for (const raw of clauses) {
      let clause = raw;
      if (FEELING.test(clause) || FEELING_WORD.test(clause)) clause = clause.replace(FEELING_TAIL, "").replace(every(FEELING_WORD), "");
      clause = clause.trim();
      // A word taken out never leaves a joining word hanging ("warmly and", "with").
      clause = clause.replace(/\s+(?:and|or|but|yet|with|while|as|in|of|to)\s*$/i, "").replace(/^(?:and|or|but|with)\s*$/i, "").replace(/\b(and|or)\s+(?=(?:and|or)\b)/gi, "").trim();
      if (!clause || FEELING.test(clause) || MICRO.test(clause)) continue;
      good.push(clause);
    }
    // A sentence that opens on "then ..." after its start was cut reads as a fragment: the "then" goes.
    if (good.length) kept.push(`${upperFirst(good.join(", ").replace(/^(?:and |then |and then )/i, ""))}${end}`);
  }
  const out = tidy(kept.join(" "));
  return out.replace(/[^A-Za-z]/g, "").length >= 12 ? out : null;
}

/** A clock on what a person does: "for two seconds", "after three seconds", "at the 2-second mark". */
const CLOCK = /\s*,?\s*\b(?:(?:for|after|over|within|during) (?:the (?:first|next|last|final) )?(?:about |around |roughly |a full |another )?(?:\d+(?:\.\d+)?|a|one|two|three|four|five|six|seven|eight|nine|ten|half a|a few|several|a couple of)(?: more)?[- ](?:seconds?|secs?)|at the (?:\d+(?:\.\d+)?|one|two|three|four|five|six)[- ]second mark)\b/i;
/** A clause that times the camera or the shot keeps its seconds. */
const CAMERA_CLAUSE = /\b(?:camera|shot|frame|push(?:es)?[- ]in|pull(?:s)?[- ]back|doll(?:y|ies)|pans?|tilts?|zooms?|tracks?|tracking|cranes?|orbits?|holds? on|cut(?:s)? to)\b/i;

/** The text with every clock on a person taken out; a clause about the camera keeps its timing. */
function withoutClock(text: string): string {
  return tidy(text.split(/(?<=[.;!?])\s+/).map((sentence) => sentence.split(/(?<=,)\s+/).map((clause) => (/["“”]/.test(clause) || CAMERA_CLAUSE.test(clause) ? clause : clause.replace(every(CLOCK), ""))).join(" ")).join(" "));
}
const hasClock = (text: string) => text.split(/(?<=[.;!?,])\s+/).some((clause) => !/["“”]/.test(clause) && !CAMERA_CLAUSE.test(clause) && CLOCK.test(clause));

const NARRATOR_NAME = /^narrator$/i;
/**
 * Someone speaks to the viewer through the lens: an on-screen person has a line in a presenter format. Their delivery
 * and small behaviour are the shot, so they stay.
 */
function toLens(shot: PlannedShot, ctx: DirectionContext): boolean {
  const spoken = (shot.dialogue ?? []).some((row) => row.line.trim() && !NARRATOR_NAME.test(row.who.trim()));
  if (!spoken) return false;
  // A story has its own rule for the lens (nobody looks into it), so only a presenter format has such shots.
  return presenterFormat(ctx.format);
}

const TONE_WORDS: Record<Exclude<BriefTone, null>, string> = { fast: "quick and bright, barely pausing", calm: "unhurried and low" };
/** A delivery for a line the planner left without one: from the brief's tone, else the shot's own mood, else plain speech. */
function deliveryFor(shot: PlannedShot, ctx: DirectionContext): string {
  const tone = briefTone(ctx.brief);
  if (tone) return TONE_WORDS[tone];
  const mood = (shot.mood ?? "").trim().toLowerCase();
  return mood ? `${mood}, at an easy pace` : "plain and conversational, at an easy pace";
}

const faceParts = (text: string) => new Set([...text.matchAll(every(FACE_PART))].map((m) => m[1]!.toLowerCase().replace(/s$/, ""))).size;
const unquoted = (text: string) => text.replace(/["“][^"”\n]*["”]/g, " ");
const WORD_FIELDS = ["prompt", "motion", "blocking", "endState", "visual"] as const;
type WordField = (typeof WORD_FIELDS)[number];
/** On a script the prompt is the person's own words. */
const fieldsOf = (ctx: DirectionContext): readonly WordField[] => (ctx.keepWords ? WORD_FIELDS.filter((key) => key !== "prompt") : WORD_FIELDS);
const wordsOf = (shot: PlannedShot, ctx: DirectionContext) => fieldsOf(ctx).map((key) => unquoted(shot[key] ?? "")).join(" ");

/** A script asks for what it asks for; a track, a thriller and a brief that says so keep their slow moves. */
const keepsSlow = (ctx: DirectionContext) => Boolean(ctx.keepWords) || Boolean(ctx.keepLengths) || ctx.format === "music-video" || ctx.genre === "thriller" || ASKS_SLOW.test(ctx.brief);

const LENS_LOOK = /\b(?:facing|faces|looking|looks|stares?|staring)\s+(?:straight |directly )?(?:at |into |to |toward |towards )?(?:the )?(?:camera|lens)\b(?![- ](?:left|right))/i;

/** Who a person alone in a shot is talking to or looking at, and which way that is. Null when the plan does not say. */
function eyeline(shot: PlannedShot, where: Map<string, "left" | "right">): { other: string; want: "left" | "right" } | null {
  const cast = people(shot);
  if (cast.length !== 1) return null;
  const me = cast[0]!;
  const mine = where.get(me);
  const other = [...where.entries()].find(([name, side]) => name !== me && side !== mine);
  return other ? { other: other[0], want: other[1] } : null;
}

function eyelineProblem(shot: PlannedShot, where: Map<string, "left" | "right">): string | null {
  const line = eyeline(shot, where);
  if (!line) return null;
  const text = [shot.prompt, shot.blocking ?? "", shot.endState ?? ""].join(" ");
  // A look the wrong way across the frame is the spatial plan's to judge (the "facing" invariant); this is the look into the lens.
  return LENS_LOOK.test(text) ? `Looks into the lens; ${people(shot)[0]} should look camera-${line.want}, toward ${line.other}.` : null;
}

/** The length a shot's content asks for, or null when the checks have no view. Fitted to the model by the caller. */
function contentLength(shot: PlannedShot, pace?: number | null): number | null {
  const speech = speechSeconds(shot.dialogue ?? [], pace);
  if (speech) return speech + 1;
  if (isFaceClose(shot)) return 3;
  if (!people(shot).length && shot.cast !== undefined) return shot.shotType && WIDE_TYPES.has(shot.shotType) ? 4 : null;
  return 5;
}

function pacedLength(shot: PlannedShot, ctx: DirectionContext): number {
  const wanted = contentLength(shot, ctx.pace);
  if (wanted === null || wanted >= shot.durationSec) return shot.durationSec;
  const fitted = ctx.limits ? fitDurationToModel(wanted, ctx.limits) : wanted;
  return Math.min(shot.durationSec, fitted);
}

/** Face close-ups beyond one in three: a close shot of a person with another in the two shots before it. */
function extraPortraits(shots: readonly PlannedShot[]): number[] {
  const kept: number[] = [];
  const extra: number[] = [];
  shots.forEach((shot, i) => {
    if (!isFaceClose(shot)) return;
    if (kept.some((k) => i - k <= 2)) extra.push(i); else kept.push(i);
  });
  return extra;
}

function aloneCount(shots: readonly PlannedShot[]): { alone: number[]; withPeople: number; names: Set<string> } {
  const names = new Set(shots.flatMap((shot) => people(shot)));
  const withPeople = shots.filter((shot) => people(shot).length > 0).length;
  const alone = shots.flatMap((shot, i) => (people(shot).length === 1 ? [i] : []));
  return { alone, withPeople, names };
}

const escapeName = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** People who speak but whom nobody listed: not among the known people and in no shot's cast. */
function strangers(shots: readonly PlannedShot[], ctx: DirectionContext): string[] {
  const known = new Set([...(ctx.people ?? []).map((row) => row.name), ...shots.flatMap((shot) => people(shot))].map((name) => name.trim().toLowerCase()));
  const out: string[] = [];
  for (const shot of shots) for (const who of speakersOf(shot)) if (!known.has(who.toLowerCase()) && !out.some((name) => name.toLowerCase() === who.toLowerCase())) out.push(who);
  return out;
}

const TWIN = /\b(?:identical (?:to|twin)|lookalike|look-alike|doppelg[aä]nger|spitting image|the double of|same face as|looks? exactly like)\b/i;
const TWIN_OF = /\s*,?\s*(?:who (?:is|looks) )?(?:identical to|the spitting image of|looking exactly like|who looks exactly like|a (?:lookalike|look-alike) of|the double of|with the same face as) (\p{Lu}[\p{L}'-]*)(?: in (?:appearance|every way))?/u;

const SPIN = /\b(?:rotat\w+|spins?|spinning|twirls?|turns?|whirls?|pirouettes?)\b[^,.;]*?\b(?:360|full[- ](?:circle|turn|spin|rotation)|complete (?:turn|spin|rotation|circle)|all the way (?:a)?round)\b[^,.;]*/i;
const FLIP = /\b(?:backflips?|cartwheels?|somersaults?|handstands?|flips? (?:over|through the air))\b/i;

/** A whole-body move a video model warps, or null. A fall staged by the fall recipe is the one way a fall is planned. */
function stunt(shot: PlannedShot, ctx: DirectionContext): string | null {
  const text = wordsOf(shot, ctx);
  if (SPIN.test(text)) return "A full spin: plan a half turn instead.";
  if (FLIP.test(text)) return "A flip or cartwheel: plan a smaller move.";
  if (shot.recipe === "fall") return null;
  if (KNEES.test(text)) return "Drops to the knees: have them kneel down, or stage it with the fall recipe.";
  if (FALL.test(text)) return "A fall or collapse: stage it with the fall recipe, or plan a smaller move.";
  return null;
}

const ACTION = /\b(?:walks?|steps?|strides?|runs?|jogs?|enters?|approach\w*|crosses|leans? (?:out|forward)|opens?|slides? open|arrives?|climbs?|carries|pushes|drives|rides)\b/i;

/** How many more shots need a camera move: one in six, in a short of more than six, for a story. */
function stillShort(shots: readonly PlannedShot[], ctx: DirectionContext): number {
  if (!isStory(ctx) || ctx.keepWords || ctx.keepLengths || shots.length <= 6) return 0;
  return Math.max(0, Math.floor(shots.length / 6) - shots.filter(cameraMoves).length);
}

/** Why a shot is in the film, from its line or its action, when nobody wrote one. */
function purposeOf(shot: PlannedShot): string {
  const line = shot.dialogue?.[0];
  const text = (line ? `${line.who}: ${line.line}` : (shot.motion ?? shot.prompt).split(/(?<=[.!?])\s+/)[0] ?? "").replace(/\s+/g, " ").trim();
  return clipText(text, 80);
}

/** Every problem the direction checks find, in shot order. A check that cannot be told from the plan says nothing. */
export function directionLints(shots: readonly PlannedShot[], ctx: DirectionContext): DirectionLint[] {
  const out: DirectionLint[] = [];
  const story = isStory(ctx);
  const unlisted = ctx.keepWords ? [] : strangers(shots, ctx);
  const names = [...planPeople(shots, ctx), ...unlisted];
  // Who is in each frame is read from the words, so a cast a fix or the planner padded does not change a count.
  const view = shots.map((shot) => ({ ...shot, cast: castByWords(shot, names) }));
  const walk = sidesByShot(view, { names, layout: ctx.layout, scene: ctx.scene });
  const extra = story ? new Set(extraPortraits(view)) : new Set<number>();
  shots.forEach((shot, i) => {
    const n = i + 1;
    const words = wordsOf(shot, ctx);
    const lens = toLens(shot, ctx);
    const feeling = lens ? null : FEELING.exec(words) ?? FEELING_WORD.exec(words);
    if (feeling) out.push({ shot: n, kind: "feeling", problem: `Names a feeling ("${feeling[0].trim()}") instead of something done: write one action with the body, a prop or the place.` });
    const micro = lens ? null : MICRO.exec(words);
    if (fieldsOf(ctx).some((key) => shot[key] && hasClock(shot[key]!))) out.push({ shot: n, kind: "clock", problem: "Puts a clock on what a person does: say what they do and how, in order; the shot's length carries the timing." });
    if (shot.dialogue?.some((row) => row.line.trim() && !row.delivery?.trim())) out.push({ shot: n, kind: "delivery", problem: "A spoken line does not say how it is delivered." });
    if (micro) out.push({ shot: n, kind: "micro", problem: `Asks for small face acting ("${micro[0].trim()}"): use one clear move that reads from across a room.` });
    else if (!lens && faceParts(unquoted(shot.motion ?? "")) >= 3) out.push({ shot: n, kind: "micro", problem: "Lists several small facial moves: keep one clear move." });
    if (!ctx.keepWords && shownWords(shot.prompt).length) out.push({ shot: n, kind: "sign", problem: "Asks for words to be shown in the picture: describe the object instead." });
    if (!keepsSlow(ctx) && SLOW.test(`${words} ${shot.cameraMotion ?? ""}`)) out.push({ shot: n, kind: "slow", problem: "Says slow or slowly, which the brief did not ask for." });
    if (extra.has(i)) out.push({ shot: n, kind: "portrait", problem: "Another face close-up: at most one in three shots. Show the person doing something in the place, or both people." });
    const contacts = [...unquoted(`${shot.prompt} ${shot.motion ?? ""}`).matchAll(every(CONTACT))].length;
    const moves = [...unquoted(shot.motion ?? "").matchAll(every(CONTACT))].length;
    if (contacts && isClose(shot)) out.push({ shot: n, kind: "touch", problem: "People touch in a close shot: stage the contact in a wide or medium shot." });
    else if (moves > 1) out.push({ shot: n, kind: "touch", problem: "Several touches in one shot: keep one simple contact." });
    if (story) { const problem = eyelineProblem(view[i]!, walk[i]!.sides); if (problem) out.push({ shot: n, kind: "eyeline", problem }); }
    const stunted = stunt(shot, ctx);
    if (stunted) out.push({ shot: n, kind: "stunt", problem: stunted });
    if (!ctx.keepWords) {
      if (TWIN.test(unquoted(`${shot.prompt} ${shot.motion ?? ""}`))) out.push({ shot: n, kind: "twin", problem: "Asks for someone identical to another person, which a model cannot keep: give them a look of their own." });
      const missing = view[i]!.cast.filter((name) => !people(shot).some((row) => row.toLowerCase() === name.toLowerCase()));
      if (missing.length) out.push({ shot: n, kind: "cast", problem: `${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} in this shot but not in its cast.` });
      const kept = people(shot).filter((name) => !view[i]!.cast.some((row) => row.toLowerCase() === name.toLowerCase()));
      if (kept.length) out.push({ shot: n, kind: "cast", problem: `${kept.join(" and ")} ${kept.length > 1 ? "are" : "is"} in the cast, but the words keep ${kept.length > 1 ? "them" : "them"} out of the frame.` });
    }
    if (!ctx.keepWords && !ctx.keepLengths && pacedLength(shot, ctx) < shot.durationSec) out.push({ shot: n, kind: "pace", problem: `Runs ${shot.durationSec} seconds, longer than what happens in it: about ${pacedLength(shot, ctx)}.` });
  });
  // Where everyone stands, against the place's spatial plan: said to the review in its own words.
  for (const fault of spatialFaults(shots, { names, layout: ctx.layout, scene: ctx.scene })) out.push({ shot: fault.shot, kind: fault.kind === "facing" ? "facing" : "side", problem: fault.problem });
  if (story) {
    const { alone, withPeople, names } = aloneCount(view);
    if (names.size >= 2 && alone.length > withPeople / 2) out.push({ shot: 0, kind: "alone", problem: `${alone.length} of ${withPeople} shots show one person alone (shots ${alone.map((i) => i + 1).join(", ")}): put the listener in frame from behind, or show both people.` });
  }
  // A format watched in a feed opens on the voice: its first line is in its first shot.
  if (presenterFormat(ctx.format) && !ctx.keepWords && shots.length > 1 && !shots[0]!.dialogue?.some((row) => row.line.trim()) && shots.slice(1).some((shot) => shot.dialogue?.some((row) => row.line.trim()))) out.push({ shot: 1, kind: "hook", problem: "The first shot is silent: the hook is the first spoken line, said in the first shot within its first second." });
  if (!ctx.hasScene && new Set(shots.flatMap((shot) => (shot.location ? [shot.location.toLowerCase()] : []))).size < 2) out.push({ shot: 0, kind: "scene", problem: "No shared place was written: give the scene (the place, its light and the fixed layout)." });
  if (unlisted.length) out.push({ shot: 0, kind: "cast", problem: `${unlisted.join(" and ")} ${unlisted.length > 1 ? "speak" : "speaks"} but ${unlisted.length > 1 ? "are" : "is"} not among the characters: add ${unlisted.length > 1 ? "them" : "them"} to characters with a look of their own.` });
  const still = stillShort(shots, ctx);
  if (still) out.push({ shot: 0, kind: "still", problem: `Too few shots move the camera (${shots.filter(cameraMoves).length} of ${shots.length}): give ${still} more one simple move that follows an action.` });
  if (!ctx.keepWords) {
    const blank = shots.flatMap((shot, i) => (shot.purpose?.trim() ? [] : [i + 1]));
    if (blank.length) out.push({ shot: 0, kind: "purpose", problem: `No purpose on ${blank.length === shots.length ? "any shot" : `shots ${blank.join(", ")}`}: say in a few words why each is in the film, and cut a shot that has none.` });
  }
  return out;
}

const toMedium = (text: string) => text
  .replace(/'s face in (?:an? )?(?:extreme |tight )?close[- ]?up/gi, " in a medium shot")
  .replace(/'s face fills (?:the )?frame/gi, " in a medium shot")
  .replace(/\b(?:extreme |tight )?close[- ]?up\b/gi, "medium shot");

/**
 * The plan with every problem a free fix can settle, settled. What is left for `directionLints` afterwards needs words only a
 * person or the review can write. No shot is added or dropped, and spoken lines are never changed.
 */
export function directShots<T extends PlannedShot>(shots: readonly T[], ctx: DirectionContext): { shots: T[]; fixes: DirectionLint[]; /** People the plan uses but never listed, each with a look. */ characters: PlannedCharacter[] } {
  const fixes: DirectionLint[] = [];
  const story = isStory(ctx);
  const fields = fieldsOf(ctx);
  const next = shots.map((shot) => ({ ...shot }));
  const note = (i: number, kind: DirectionKind, problem: string) => { fixes.push({ shot: i + 1, kind, problem }); };

  next.forEach((shot, i) => {
    let signs = false;
    for (const key of fields) {
      const clean = shot[key] ? withoutShownWords(shot[key]!) : "";
      if (shot[key] && clean !== shot[key]) { shot[key] = clean; signs = true; }
    }
    if (signs) note(i, "sign", "Took out words that were to be shown in the picture.");
    // A person the user gave a picture looks like it: words that dress or restyle them go, unless the brief asked for a
    // change. A script's words are the writer's and stay.
    if (ctx.who && !ctx.keepWords && !asksForLook(ctx.brief)) {
      const plain = withoutPicturedLooks(shot, ctx.who);
      if (plain) { Object.assign(shot, plain); note(i, "look", "Took out clothes and looks for a person with a picture: the picture sets them."); }
    }
    // A clock on what a person does goes; the camera and the shot keep their seconds.
    {
      let timed = false;
      for (const key of fields) {
        const text = shot[key];
        if (!text || !hasClock(text)) continue;
        const clean = withoutClock(text);
        if (clean && clean !== text) { shot[key] = upperFirst(clean); timed = true; }
      }
      if (timed) note(i, "clock", "Took the seconds off what a person does: the shot's length and the camera carry the timing.");
    }
    // Every spoken line says how it is said. The line itself is never touched.
    if (shot.dialogue?.some((row) => row.line.trim() && !row.delivery?.trim())) {
      shot.dialogue = shot.dialogue.map((row) => (row.line.trim() && !row.delivery?.trim() ? { ...row, delivery: deliveryFor(shot, ctx) } : row));
      note(i, "delivery", "Said how each line is delivered.");
    }
    for (const key of toLens(shot, ctx) ? [] : fields) {
      const text = shot[key];
      if (!text) continue;
      const bare = unquoted(text);
      if (!FEELING.test(bare) && !FEELING_WORD.test(bare) && !MICRO.test(bare)) continue;
      const kind: DirectionKind = MICRO.test(bare) ? "micro" : "feeling";
      const clean = filmable(text);
      if (clean) shot[key] = clean;
      else if (key === "prompt") continue;
      else delete shot[key];
      note(i, kind, kind === "micro" ? "Took out small face acting." : "Took out feeling words.");
    }
    if (!toLens(shot, ctx) && shot.motion && faceParts(unquoted(shot.motion)) >= 3) {
      shot.motion = `${shot.motion.split(/[,;]\s+|\.\s+/)[0]!.replace(/[.\s]+$/, "")}.`;
      note(i, "micro", "Kept one move in place of several small facial ones.");
    }
    if (!keepsSlow(ctx)) {
      let changed = false;
      for (const key of fields) {
        const text = shot[key];
        if (!text || !SLOW.test(unquoted(text))) continue;
        shot[key] = upperFirst(tidy(text.replace(/(["“][^"”\n]*["”])|\s*\b(?:very |ever so )?slow(?:ly)?\b(?![- ]mo)/gi, (all, quote: string | undefined) => quote ?? "")));
        changed = true;
      }
      if (shot.cameraMotion && SLOW.test(shot.cameraMotion)) { shot.cameraMotion = tidy(shot.cameraMotion.replace(every(SLOW), "")); changed = true; }
      if (changed) note(i, "slow", "Took out slow and slowly.");
    }
  });

  // Everyone who speaks or is seen is in the cast, and a person nobody listed becomes a character with a look of their own.
  const characters: PlannedCharacter[] = [];
  if (!ctx.keepWords) {
    const looks = new Map((ctx.people ?? []).map((row) => [row.name.toLowerCase(), row.look ?? ""]));
    for (const name of strangers(next, ctx)) {
      let look = "";
      for (const [i, shot] of next.entries()) {
        const twin = presence(shot, name) === "seen" ? TWIN_OF.exec(shot.prompt) : null;
        if (twin) {
          // A twin is a second person who resembles the first: their look starts from it, and the word "identical" goes.
          look = looks.get(twin[1]!.toLowerCase()) ?? "";
          shot.prompt = tidy(shot.prompt.replace(TWIN_OF, ""));
          note(i, "twin", `Gave ${name} a look of their own instead of an identical twin.`);
        }
        const worn = presence(shot, name) === "seen" ? new RegExp(`\\b${escapeName(name)}\\b[^.;]*?\\b(wearing [^,.;]+)`).exec(shot.prompt)?.[1] : undefined;
        if (worn && !look.includes(worn)) look = [look, worn].filter(Boolean).join(", ");
        if (look && (twin || worn)) break;
      }
      characters.push({ name, look: look.slice(0, 200) });
    }
  }
  // From here every shot says one thing: its cast is who its words show, its camera is one camera, its size is the size its
  // words open with. The fixes below count people and moves, so they must count what is really there.
  const known = { keepWords: ctx.keepWords, keepLengths: ctx.keepLengths, limits: ctx.limits, layout: ctx.layout, scene: ctx.scene, ...(ctx.people ? { people: [...ctx.people, ...characters] } : {}) };
  const names = [...planPeople(next, ctx), ...characters.map((row) => row.name)];
  {
    const settled = coherentShots(next, known);
    settled.shots.forEach((shot, i) => { next[i] = shot; });
    for (const row of settled.repairs) note(row.shot - 1, row.invariant === "cast" || row.invariant === "single" || row.invariant === "people" ? "cast" : "coherent", row.problem);
  }

  next.forEach((shot, i) => {
    if (!stunt(shot, ctx)) return;
    let changed = false;
    for (const key of fields) {
      const text = shot[key];
      if (!text) continue;
      let out = text.replace(every(SPIN), "turns halfway and back");
      if (shot.recipe !== "fall") out = out.replace(new RegExp(KNEES.source, "giu"), (_all, name: string | undefined, whose: string | undefined) => (name ? `${name} kneels down` : whose ? `${whose === "her" ? "She" : whose === "his" ? "He" : "They"} kneels down`.replace("They kneels", "They kneel") : "kneels down"));
      if (out !== text) { shot[key] = tidy(out); changed = true; }
    }
    // What is left is a real fall: the fall recipe is how one is staged.
    if (stunt(shot, ctx) && !shot.recipe && FALL.test(wordsOf(shot, ctx)) && recipeById("fall")) { shot.recipe = "fall"; changed = true; }
    if (changed) note(i, "stunt", "Made a whole-body stunt a smaller move, or staged it as a fall.");
  });

  if (story) {
    for (const i of extraPortraits(next)) {
      const shot = next[i]!;
      // Words that fill the frame with a face and cannot be rewritten (a script's, or a phrasing the rewrite does not know)
      // leave the shot as it is: a medium shot whose words are a close-up would say two things.
      const pulled = { ...shot, ...Object.fromEntries(fields.flatMap((key) => (shot[key] ? [[key, toMedium(shot[key]!)]] : []))) };
      if (ctx.keepWords || fillsFrame(pulled)) continue;
      Object.assign(shot, pulled, { shotType: "medium", ...(shot.framing ? { framing: "medium" } : {}), ...(shot.lens === "85mm" ? { lens: "50mm" } : {}) });
      note(i, "portrait", "Pulled back from a face close-up to a medium shot.");
    }
  }

  next.forEach((shot, i) => {
    const text = unquoted(`${shot.prompt} ${shot.motion ?? ""}`);
    if (isClose(shot) && CONTACT.test(text) && !ctx.keepWords) {
      const pulled = { ...shot, ...Object.fromEntries(fields.flatMap((key) => (shot[key] ? [[key, toMedium(shot[key]!)]] : []))) };
      if (!fillsFrame(pulled)) {
        Object.assign(shot, pulled, { shotType: "medium", ...(shot.framing ? { framing: "medium" } : {}) });
        note(i, "touch", "Moved the contact out of a close shot.");
      }
    }
    if (shot.motion && [...unquoted(shot.motion).matchAll(every(CONTACT))].length > 1) {
      const parts = shot.motion.replace(/[.\s]+$/, "").split(/[,;]\s+|\.\s+/);
      const first = parts.findIndex((part) => CONTACT.test(part));
      shot.motion = `${parts.slice(0, first + 1).join(", ")}.`;
      note(i, "touch", "Kept one contact in place of several.");
    }
  });

  if (story) {
    const walk = sidesByShot(next, { names, layout: ctx.layout, scene: ctx.scene });
    next.forEach((shot, i) => {
      const where = walk[i]!.sides;
      const line = eyeline(shot, where);
      if (!line || !eyelineProblem(shot, where)) return;
      const turn = (text: string) => text
        .replace(new RegExp(LENS_LOOK.source, "gi"), (all) => `${all.split(/\s+/)[0]} camera-${line.want}`);
      for (const key of ["prompt", "blocking", "endState"] as const) if (shot[key] && (key !== "prompt" || !ctx.keepWords)) shot[key] = turn(shot[key]!);
      note(i, "eyeline", `Turned the look camera-${line.want}, toward ${line.other}.`);
    });

    // A speaker alone in frame, again and again, is a row of portraits: the listener joins from behind, mouth unseen.
    const count = aloneCount(next);
    if (count.names.size >= 2) {
      let over = count.alone.length - Math.floor(count.withPeople / 2);
      // Speakers first, every other one so the coverage alternates; then silent shots, when the speakers are not enough.
      // Never a close shot or one whose words fill the frame with a face: a second person there would contradict the words.
      const fits = (i: number) => !isClose(next[i]!) && !fillsFrame(next[i]!) && !OBJECT_FRAMINGS.has(next[i]!.framing ?? "") && Boolean(eyeline(next[i]!, walk[i]!.sides));
      const can = count.alone.filter((i) => next[i]!.dialogue?.length && fits(i));
      const quiet = count.alone.filter((i) => !next[i]!.dialogue?.length && fits(i));
      const order = [...can.filter((_, k) => k % 2 === 1), ...can.filter((_, k) => k % 2 === 0), ...quiet];
      for (const i of order) {
        if (over <= 0) break;
        const shot = next[i]!;
        const { other, want } = eyeline(shot, walk[i]!.sides)!;
        // The listener is written into the shot, not only listed: the words say where they are, and no longer say off screen.
        for (const key of fields) if (shot[key]) shot[key] = withoutOffScreen(shot[key]!, other);
        if (ctx.keepWords && presence(shot, other) === "off") continue;
        shot.cast = [...people(shot), other];
        shot.blocking = `${(shot.blocking ?? "").replace(/[.\s]+$/, "")}${shot.blocking ? ". " : ""}${overShoulderLine(other, want, Boolean(shot.dialogue?.length))}`;
        note(i, "alone", `Put ${other} in frame from behind, so the shot is not one person alone.`);
        over -= 1;
      }
    }
  }

  if (!ctx.keepWords && !ctx.keepLengths) {
    next.forEach((shot, i) => {
      const length = pacedLength(shot, ctx);
      if (length >= shot.durationSec) return;
      note(i, "pace", `Shortened from ${shot.durationSec} to ${length} seconds.`);
      // A move written to last the old length ("push-in over 8 seconds") is shortened with the shot by the coherence step.
      shot.durationSec = length;
    });
  }
  // A short of only still shots gets a move where something already travels: silent shots first, spread through the film.
  let need = stillShort(next, ctx);
  if (need) {
    // A locked-off recipe is only the planner's note that the camera was still; any other recipe stages the shot and is kept.
    const can = next.flatMap((shot, i) => (!cameraMoves(shot) && (!shot.recipe || shot.recipe === "locked-off") && !isClose(shot) && !fillsFrame(shot) && ACTION.test(unquoted(`${shot.motion ?? ""} ${shot.prompt}`)) ? [i] : []));
    const picked: number[] = next.flatMap((shot, i) => (cameraMoves(shot) ? [i] : []));
    for (const gap of [3, 1]) for (const quiet of [true, false]) for (const i of can) {
      if (need <= 0) break;
      if (Boolean(next[i]!.dialogue?.length) === quiet || picked.some((k) => Math.abs(k - i) < gap)) continue;
      const shot = next[i]!;
      shot.cameraPreset = "push-in";
      shot.cameraMotion = `gentle push in with the action over ${shot.durationSec} seconds`;
      // The shot's own words no longer say the camera is still, and the still recipe goes with them.
      for (const key of fields) if (shot[key]) shot[key] = withoutStillCamera(shot[key]!);
      if (shot.recipe === "locked-off") delete shot.recipe;
      picked.push(i); need -= 1;
      note(i, "still", "Gave the camera one simple move that follows the action.");
    }
  }

  next.forEach((shot, i) => {
    if (shot.purpose?.trim()) return;
    const purpose = purposeOf(shot);
    if (purpose) { shot.purpose = purpose; note(i, "purpose", "Wrote the shot's purpose from its line or action."); }
  });
  // Last: every invariant is checked on every shot once more, and whatever a fix above left saying two things is repaired.
  const settled = coherentShots(next, known);
  for (const row of settled.repairs) note(row.shot - 1, "coherent", row.problem);
  return { shots: settled.shots, fixes, characters };
}

const LIGHT_CLAUSE = /\b(?:light\w*|golden hour|sunset|sunrise|dusk|dawn|shadows?|glow\w*|lit\b|overcast|moonli\w+|neon)\b/i;

/**
 * The one place a short is set in, read from its establishing shot when the planner wrote none: the first wide shot's words,
 * the place in one phrase and the light in another. People, and anything written to be shown, are left out.
 */
export function sceneFromShots(shots: readonly PlannedShot[]): ProjectScene | null {
  const lead = shots.find((shot) => (shot.shotType && WIDE_TYPES.has(shot.shotType)) || shot.framing === "establishing" || shot.framing === "wide") ?? shots[0];
  if (!lead) return null;
  const names = new Set(shots.flatMap((shot) => people(shot)));
  const clauses = withoutShownWords(lead.prompt).split(/(?<=[.!?])\s+/)[0]!.replace(/[.!?]+$/, "").split(/,\s+/)
    .map((clause) => clause.replace(/^(?:an? )?(?:extreme )?(?:wide|establishing|long)(?: shot)?(?: of| on| over)?\s+/i, "").trim())
    .filter((clause) => clause && ![...names].some((name) => new RegExp(`\\b${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(clause)));
  let setting = "";
  let lighting = "";
  for (const clause of clauses) {
    if (LIGHT_CLAUSE.test(clause)) { if (!lighting && clause.length <= 80) lighting = clause; continue; }
    const joined = setting ? `${setting}, ${clause}` : clause;
    if (joined.length > 160) break;
    setting = joined;
  }
  if (!setting) return null;
  return { setting: upperFirst(setting), lighting: lighting || lead.lighting.replace(/-/g, " "), props: "", colours: "", camera: "" };
}
