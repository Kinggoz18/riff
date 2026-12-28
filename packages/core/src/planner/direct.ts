import { asksForLook, withoutPicturedLooks, type People } from "./people.js";
import { clipText } from "./clip.js";
import type { PlannedCharacter, PlannedShot } from "./parse.js";
import { recipeById } from "../blocking/recipes/index.js";
import type { ProjectScene } from "./world.js";
import { fitDurationToModel } from "./fit.js";
import { briefTone, presenterFormat, speechSeconds, type BriefTone } from "./templates.js";
import { sidesByShot, spatialFaults, type PlannedLayout } from "./spatial.js";
import { BEAT_SEC, beatSeconds } from "./beats.js";
import { withCheckedActions } from "./angles.js";
import type { Craft } from "./craft.js";
import { faceProblems, withFacesLearned } from "./faces.js";
import { styleCameras, styleProfile } from "../styles/profile.js";
import { actionWords, pieceText, setPiece, settleBeats, wordPieces, type WordPiece } from "./words.js";
import { cameraMoves, castByWords, coherentShots, FALL, fillsFrame, KNEES, overShoulderLine, planPeople, presence, speakersOf, withoutOffScreen, withoutStillCamera } from "./coherence.js";

/**
 * Direction checks: free checks that a plan is something a camera can film and an editor can cut, each with a free fix.
 * The planner is told the same rules (`DIRECTION_RULES`); these make sure they hold. The review, when it runs, rewrites
 * what a check flags; the fixes then run on its answer, so a plan is corrected even when the review is off or wrong.
 *
 * Nothing here is a limit of a model: a length a check asks for is fitted to what the video model makes.
 */

export type DirectionKind = "feeling" | "micro" | "portrait" | "alone" | "pace" | "slow" | "scene" | "sign" | "eyeline" | "touch" | "purpose" | "cast" | "twin" | "still" | "stunt" | "coherent" | "side" | "facing" | "look" | "clock" | "hook" | "delivery" | "face";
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
  /** The film's style pack: what its medium draws well, and how long an action takes to read in it. */
  stylePackId?: string | null;
  /** How a kind with a way of its own is shot (`craftFor`): its shots are runs of angles, and the rules of a single view are not theirs. */
  craft?: CraftRules | null;
};
/** What the checks read of such a kind. */
type CraftRules = Pick<Craft, "bigMoves" | "fast" | "delivery" | "plainFaces" | "faces">;

/**
 * One line for each thing the checks below hold a plan to, with its reason, so a planner can judge the case in front of it. How
 * a film is built (a moment to a shot, sizes, cuts, sides, lengths) is told once, in `storyboard.ts`, and not again here.
 */
const RULE = {
  lead: "Say how the camera frames and moves, never what films it: the camera is never in the picture.",
  feeling: "Show a feeling as something done with the body, a prop or the place (she folds the napkin twice and pockets it; he kicks the tyre), and never name it: a model cannot film defiance or raw emotion.",
  micro: "In this medium a face is played from across a room: one clear move in a shot (a head turn, a step, putting something down). Tears, trembling, twitches, swallows and lists of small facial moves come out wrong.",
  portrait: "Most shots show people doing something in the place, together or with a prop. At most one face close-up in every three shots, never two in a row, and nobody just stands and reacts.",
  slow: "Write slow or slowly only when the film wants slow motion: the video model plays it as slow motion.",
  sign: "Nothing written is shown, because the models misspell it: describe a sign, label or logo by its shape and colour (a red taco truck).",
  eyeline: "In every shot say where each person looks. Someone frame-right looks camera-left at the person frame-left, in their close shots too, and nobody looks into the lens unless they speak to the viewer.",
  touch: "A touch is one contact (a handshake, a hug, held hands) in a wide or medium shot with a still camera, never the detail of a close shot.",
  lens: "For someone who speaks to the camera, say how the line is delivered as a process (what sets it off, the body first, the face last and held back), with one or two small behaviours, such as a half laugh or a glance at what they hold.",
  clock: "Seconds belong to the shot's length and the camera move, never to what a person does (not: holds it for two seconds).",
  space: "People who talk face each other: whoever is frame-left looks, turns and steps camera-right, whoever is frame-right camera-left. A shot over someone's shoulder has that shoulder on their own side. Nobody changes side unless a shot shows them walk past the other or swap places, and the new sides then hold.",
  twin: "Nobody is an identical twin or a lookalike of someone else.",
  move: "A still camera suits a gag or a line. In a film of more than six shots, at least one in six has one simple camera move that follows an action (an entrance, a walk, a reveal).",
  stunt: "A whole-body stunt (a flip, a full spin, a drop to the knees, a collapse) warps in this medium: plan a smaller move, such as a half turn, a stagger or kneeling down, or give the shot the fall recipe.",
  cutStunt: "A whole-body move (a flip, a dive, a fall, a body thrown) warps in this medium where one view has to hold all of it. Cut it: the take-off in one angle, the turn from nearer in the next, the landing in a third.",
} as const;

/**
 * What the planner is told about directing this film, line by line, and every line has a check below. A format with a
 * presenter or a track keeps its own framing and pace rules. A medium that draws its faces and its big moves well is not told
 * the limits of footage (`StyleProfile`). `oneShot` leaves out what counts a whole film's shots.
 */
export function directionLines(style: { format?: string | null; stylePackId?: string | null; /** How a kind with a way of its own is shot (`craftFor`): its own rules stand for the ones about a single, settled view. */ craft?: CraftRules | null } = {}, oneShot = false): string[] {
  if (style.craft) return [RULE.lead, RULE.feeling, RULE.clock, RULE.slow, RULE.sign, style.craft.bigMoves ? "" : style.craft.fast ? RULE.cutStunt : RULE.stunt, RULE.twin].filter(Boolean);
  const story = STORY_FORMATS.has(style.format ?? "");
  const medium = styleProfile(style.stylePackId);
  return [
    RULE.lead, RULE.feeling, medium.drawnFaces ? "" : RULE.micro, presenterFormat(style.format) ? RULE.lens : "", RULE.clock,
    story && !medium.drawnFaces && !oneShot ? RULE.portrait : "", style.format !== "music-video" ? RULE.slow : "", RULE.sign, story ? RULE.eyeline : "", RULE.space, RULE.touch,
    medium.bigMoves ? "" : RULE.stunt, story && !oneShot ? RULE.move : "", RULE.twin,
  ].filter(Boolean);
}

/** The same rules, in a line, for the fields the planner fills beside a pasted script, whose words stay as written. */
export function filmableFields(stylePackId?: string | null): string {
  const faces = styleProfile(stylePackId).drawnFaces ? "" : " no tears, trembling or lists of small facial moves;";
  return `In the fields you fill, write only what a camera can film: actions, not feelings;${faces} no words to be shown in the picture.`;
}

const STORY_FORMATS = new Set(["", "short-story"]);
/** Whether the rules of a story told in single views hold: who is seen alone, who looks where, how often the camera moves. */
const isStory = (ctx: DirectionContext) => STORY_FORMATS.has(ctx.format ?? "") && !ctx.craft;

const PARODY = /\b(?:parod(?:y|ies)|spoofs?|spoofing|satir\w+|send[- ]up|mockumentary|sitcom|comedy|comedic|(?!(?:family|only|early|daily|weekly|monthly) )\p{L}+ly comic|comic(?= (?!(?:books?|strips?|panels?|pages?|styles?|art|artists?|writers?|readers?|fans?|collect(?:ors?|ions?)|creators?|illustrat(?:ors?|ions?)|series|issues?|looks?|her(?:o|oes|oines?)|villains?|conventions?|shops?|covers?|he|she|they|we|you|i|it|his|her|my|their|about|of|in|on|at|by|that|which|with|from|and|or|is|was|are|comes?|where|who|to|for|as|called)\b)\p{L})|funny|hilarious|slapstick|farce|absurd\w*|deadpan|tongue[- ]in[- ]cheek|over[- ]the[- ]top|melodramatic|soap[- ]opera\w*|telenovela)\b|\blike an? (?:[\w-]+ ){0,3}?(?:drama|thriller|infomercial|heist film|war film|spy film|action film|horror film)\b/iu;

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

/** Small face acting, in words that mean nothing else: crying, a flared nostril, a hard swallow with nothing in it. */
const MICRO = /\b(?:teary|tearful|sobs?|sobbing|weeps?|weeping(?! (?:willow|fig))|nostrils?|micro-?expressions?|tension lines|wet eyes)\b|\b(?:in|into|through|back|sheds?|shedding|wip\w+|single|silent) (?:away |off |at )?(?:a |the |his |her |their |single |silent )*tears?\b(?! (?:the|a|an|it|them|open|off|up|apart|into|in (?:half|two))\b)|\btears? (?:well|roll|stream|track|run|fall|form|gather|glisten|spill|brim|slip|trac)\w*|\b(?:swallow(?:s|ing)?|gulp(?:s|ing)?)\b(?! (?:the|a|an|it|them|his|her|their|its|one|another|some|down|up|whole)\b)|\bthroat (?:tighten|bob|work|mov|catch|clos)\w*|\blump in (?:his|her|their) throat|\bblinks? (?:rapidly|slowly|back)|\beyes? (?:soften\w*|brighten\w*|moisten\w*|searching|crinkl\w*|(?:are )?(?:open and )?wet)\b|\bjaw (?:muscles?|flex\w*)|\bcorners? of (?:his|her|their|the) mouth/i;
/** The same words of a thing are plain action or weather: a recipe that tears, a misty river, a leaf that trembles. They count only on a person. */
const MICRO_ON_A_FACE = /\b(?:tears?|glisten\w*|welling|misty|redden\w*|trembl\w*|quiver\w*|twitch\w*)\b/i;
const ON_A_FACE = /\b(?:eyes?|eyelids?|lashes|cheeks?|face|lips?|mouth|chin|jaw|brows?|eyebrows?|voice|hands?|fingers?|fists?|grip|grasp|shoulders?)\b|\b(?:he|she|they)\s+(?:\w+ly\s+)?(?:trembl|quiver)/i;

/** The first small piece of face acting a text asks for, read a clause at a time; null when there is none. */
function smallActing(text: string): string | null {
  for (const clause of text.split(/[,;.!?|]\s+/)) {
    const found = MICRO.exec(clause) ?? (ON_A_FACE.test(clause) ? MICRO_ON_A_FACE.exec(clause) : null);
    if (found) return found[0].trim();
  }
  return null;
}
const FACE_PART = /\b(eyes?|eyebrows?|brows?|mouth|lips?|jaw|nostrils?|throat|cheeks?|chin)\b/i;

const SLOW = /\s*\b(?:very |ever so )?slow(?:ly)?\b(?![- ]mo|-[a-z])/i;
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

/** What a drawn, painted or clay face plays with. */
const DRAWN_FACE = /\b(?:face|faces|eyes?|brows?|eyebrows?|mouth|lips?|cheeks?|grins?|smiles?|frowns?|scowls?|expressions?)\b/i;
/** A clause that opens on what someone does, with nobody named: "folds its neck", never "hands on her hips". */
const ACTS = /^(?!(?:hands|arms|legs|knees|palms|fists|fingers|shoulders|eyes|lips|cheeks|brows|sleeves|wings|ears)\b)(?:[a-z]+ly )?[a-z]+s (?:the|a|an|his|her|their|its|it|him|them|into|onto|to|toward|at|on|off|up|down|back|away|out|over|from|across|one|both|\p{Lu})\b/u;
/** Who a clause is about, when it opens on them: a pronoun, a name, or "the" and one noun. */
const who = (clause: string): string => /^(?:He|She|It|They|(?!The\b|A\b|An\b|Then\b|And\b|His\b|Her\b|Their\b|Its\b)\p{Lu}[\p{L}'’-]+|The [\p{Ll}'’-]+)(?= )/u.exec(clause.trim())?.[0] ?? "";

/**
 * A text without its feeling and small-acting parts. A feeling that rides on an action loses only the feeling ("eyes fixed
 * forward with barely controlled anger" keeps "eyes fixed forward"); a part that is only a feeling or a small facial move
 * goes whole. Quoted lines are never touched. Returns null when nothing a camera can film would be left.
 */
function filmable(text: string, opts: { /** A medium that draws its faces keeps what they do. */ faces?: boolean; /** The fewest letters worth keeping. */ least?: number } = {}): string | null {
  const sentences = text.split(/(?<=[.!?])\s+/).filter(Boolean);
  const kept: string[] = [];
  for (const sentence of sentences) {
    if (/["“”]/.test(sentence)) { kept.push(sentence); continue; }
    const end = /[.!?]+$/.exec(sentence)?.[0] ?? ".";
    const clauses = sentence.replace(/[.!?]+$/, "").split(/[,;]\s+/);
    const good: string[] = [];
    let left = "";
    for (const raw of clauses) {
      let clause = raw;
      // A drawn face plays what a real one cannot, in plain sight: "her face drops from a grin to shock" is its action.
      if (opts.faces && DRAWN_FACE.test(clause)) { good.push(clause); continue; }
      if (FEELING.test(clause) || FEELING_WORD.test(clause)) clause = clause.replace(FEELING_TAIL, "").replace(every(FEELING_WORD), "");
      clause = clause.trim();
      // A word taken out never leaves a joining word hanging ("warmly and", "with").
      clause = clause.replace(/\s+(?:and|or|but|yet|with|while|as|in|of|to)\s*$/i, "").replace(/^(?:and|or|but|with)\s*$/i, "").replace(/\b(and|or)\s+(?=(?:and|or)\b)/gi, "").trim();
      if (!clause || FEELING.test(clause) || (!opts.faces && smallActing(clause) !== null)) { if (!good.length && !left) left = who(raw); continue; }
      // The words that went were the ones that said who: "It gulps, then folds its neck" keeps its "It".
      const rest = clause.replace(/^(?:and then |and |then )/i, "");
      good.push(!good.length && left && ACTS.test(rest) ? `${left} ${rest}` : clause);
    }
    // A sentence that opens on "then ..." after its start was cut reads as a fragment: the "then" goes.
    if (good.length) kept.push(`${upperFirst(good.join(", ").replace(/^(?:and |then |and then )/i, ""))}${end}`);
  }
  const out = tidy(kept.join(" "));
  return out.replace(/[^A-Za-z]/g, "").length >= (opts.least ?? 12) ? out : null;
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
  if (ctx.craft?.delivery) return ctx.craft.delivery;
  const mood = (shot.mood ?? "").trim().toLowerCase();
  return mood ? `${mood}, at an easy pace` : "plain and conversational, at an easy pace";
}

const faceParts = (text: string) => new Set([...text.matchAll(every(FACE_PART))].map((m) => m[1]!.toLowerCase().replace(/s$/, ""))).size;
const unquoted = (text: string) => text.replace(/["“][^"”\n]*["”]/g, " ");
/** Every piece of a shot the checks read and may rewrite. On a script the prompt is the person's own words. */
const piecesOf = (shot: PlannedShot, ctx: DirectionContext): WordPiece[] => wordPieces(shot).filter((piece) => pieceText(shot, piece) && (piece !== "prompt" || !ctx.keepWords));
const wordsOf = (shot: PlannedShot, ctx: DirectionContext) => piecesOf(shot, ctx).map((piece) => unquoted(pieceText(shot, piece))).join(" ");
/** Rewrites every piece a fix may touch. True when anything changed. A piece whose rewrite is null is taken out, except the prompt. */
function rewrite(shot: PlannedShot, ctx: DirectionContext, change: (text: string, piece: WordPiece) => string | null): boolean {
  let changed = false;
  for (const piece of piecesOf(shot, ctx)) {
    const text = pieceText(shot, piece);
    const next = change(text, piece);
    if (next === text || (next === null && piece === "prompt")) continue;
    setPiece(shot, piece, next ?? "");
    changed = true;
  }
  if (changed) settleBeats(shot);
  return changed;
}

/** A script asks for what it asks for; a track, a thriller, a brief that says so and a medium that moves gently keep their slow moves. */
const keepsSlow = (ctx: DirectionContext) => Boolean(ctx.keepWords) || Boolean(ctx.keepLengths) || ctx.format === "music-video" || ctx.genre === "thriller" || styleProfile(ctx.stylePackId).beatSec > BEAT_SEC || ASKS_SLOW.test(ctx.brief);
/** A clause where someone moves slowly. A slow camera move is only a camera move, and keeps its pace. */
const slowClause = (clause: string) => !/["“”]/.test(clause) && !CAMERA_CLAUSE.test(clause) && SLOW.test(clause);
const saysSlow = (text: string) => text.split(/(?<=[.;!?,])\s+/).some(slowClause);
const withoutSlow = (text: string) => upperFirst(tidy(text.split(/(?<=[.;!?,])\s+/).map((clause) => (slowClause(clause) ? clause.replace(every(SLOW), "") : clause)).join(" ")));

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

/**
 * The length a shot's content asks for, or null when the checks have no view. Fitted to the model by the caller. A picture is
 * held as long as its medium holds one: a clay film's silent moment is longer than a phone clip's, and a shot with several
 * actions lasts as long as they take to read.
 */
function contentLength(shot: PlannedShot, ctx: DirectionContext): number | null {
  const beat = styleProfile(ctx.stylePackId).beatSec;
  const held = (seconds: number) => Math.round((seconds * beat) / BEAT_SEC);
  const acts = beatSeconds(shot.beats, beat);
  const speech = speechSeconds(shot.dialogue ?? [], ctx.pace);
  if (speech) return Math.max(speech + 1, acts);
  if (isFaceClose(shot)) return Math.max(held(3), acts);
  if (!people(shot).length && shot.cast !== undefined) return shot.shotType && WIDE_TYPES.has(shot.shotType) ? Math.max(held(4), acts) : null;
  return Math.max(held(5), acts && acts + 1);
}

/** A shot longer than what happens in it, brought down to that. A film that is meant to be slow holds its pictures as planned, and a run of angles is as long as they are. */
function pacedLength(shot: PlannedShot, ctx: DirectionContext): number {
  const wanted = keepsSlow(ctx) || shot.angles?.length ? null : contentLength(shot, ctx);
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

/**
 * Of the shots where someone speaks, the ones that show the speaker alone: a conversation filmed one face at a time. A shot
 * where nobody speaks is no part of it: someone landing, running or fighting alone in frame is how action is shown.
 */
function aloneCount(shots: readonly PlannedShot[]): { alone: number[]; withPeople: number; names: Set<string> } {
  const names = new Set(shots.flatMap((shot) => people(shot)));
  const talking = shots.flatMap((shot, i) => (people(shot).length > 0 && shot.dialogue?.some((row) => row.line.trim()) ? [i] : []));
  return { alone: talking.filter((i) => people(shots[i]!).length === 1), withPeople: talking.length, names };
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

/** A whole-body move this medium warps, or null. A fall staged by the fall recipe is the one way a fall is planned, except in a kind that is made of such moves and cuts them. */
function stunt(shot: PlannedShot, ctx: DirectionContext): string | null {
  if (styleProfile(ctx.stylePackId).bigMoves || ctx.craft?.bigMoves || ctx.craft?.fast) return null;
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
  const text = (line ? `${line.who}: ${line.line}` : (actionWords(shot) || shot.prompt).split(/(?<=[.!?])\s+/)[0] ?? "").replace(/\s+/g, " ").trim();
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
  const drawnFaces = styleProfile(ctx.stylePackId).drawnFaces || Boolean(ctx.craft && !ctx.craft.plainFaces);
  const extra = story && !drawnFaces ? new Set(extraPortraits(view)) : new Set<number>();
  shots.forEach((shot, i) => {
    const n = i + 1;
    const words = wordsOf(shot, ctx);
    const action = unquoted(actionWords(shot));
    const lens = toLens(shot, ctx);
    const feeling = lens ? null : FEELING.exec(words) ?? FEELING_WORD.exec(words);
    if (feeling) out.push({ shot: n, kind: "feeling", problem: `Names a feeling ("${feeling[0].trim()}") instead of something done: write one action with the body, a prop or the place.` });
    const micro = lens || drawnFaces ? null : smallActing(words);
    if (piecesOf(shot, ctx).some((piece) => hasClock(pieceText(shot, piece)))) out.push({ shot: n, kind: "clock", problem: "Puts a clock on what a person does: say what they do and how, in order; the shot's length carries the timing." });
    if (shot.dialogue?.some((row) => row.line.trim() && !row.delivery?.trim())) out.push({ shot: n, kind: "delivery", problem: "A spoken line does not say how it is delivered." });
    if (micro) out.push({ shot: n, kind: "micro", problem: `Asks for small face acting ("${micro}"): use one clear move that reads from across a room.` });
    else if (!lens && !drawnFaces && faceParts(action) >= 3) out.push({ shot: n, kind: "micro", problem: "Lists several small facial moves: keep one clear move." });
    if (!ctx.keepWords && shownWords(shot.prompt).length) out.push({ shot: n, kind: "sign", problem: "Asks for words to be shown in the picture: describe the object instead." });
    if (!keepsSlow(ctx) && piecesOf(shot, ctx).some((piece) => saysSlow(pieceText(shot, piece)))) out.push({ shot: n, kind: "slow", problem: "Has someone move slowly, which the brief did not ask for: it plays as slow motion." });
    if (extra.has(i)) out.push({ shot: n, kind: "portrait", problem: "Another face close-up: at most one in three shots. Show the person doing something in the place, or both people." });
    const contacts = shot.angles?.length ? 0 : [...`${unquoted(shot.prompt)} ${action}`.matchAll(every(CONTACT))].length;
    const moves = shot.angles?.length ? 0 : [...action.matchAll(every(CONTACT))].length;
    if (contacts && isClose(shot)) out.push({ shot: n, kind: "touch", problem: "People touch in a close shot: stage the contact in a wide or medium shot." });
    else if (moves > 1) out.push({ shot: n, kind: "touch", problem: "Several touches in one shot: keep one simple contact." });
    if (story) { const problem = eyelineProblem(view[i]!, walk[i]!.sides); if (problem) out.push({ shot: n, kind: "eyeline", problem }); }
    const stunted = stunt(shot, ctx);
    if (stunted) out.push({ shot: n, kind: "stunt", problem: stunted });
    if (!ctx.keepWords) {
      if (TWIN.test(`${unquoted(shot.prompt)} ${action}`)) out.push({ shot: n, kind: "twin", problem: "Asks for someone identical to another person, which a model cannot keep: give them a look of their own." });
      const missing = view[i]!.cast.filter((name) => !people(shot).some((row) => row.toLowerCase() === name.toLowerCase()));
      if (missing.length) out.push({ shot: n, kind: "cast", problem: `${missing.join(" and ")} ${missing.length > 1 ? "are" : "is"} in this shot but not in its cast.` });
      const kept = people(shot).filter((name) => !view[i]!.cast.some((row) => row.toLowerCase() === name.toLowerCase()));
      if (kept.length) out.push({ shot: n, kind: "cast", problem: `${kept.join(" and ")} ${kept.length > 1 ? "are" : "is"} in the cast, but the words keep ${kept.length > 1 ? "them" : "them"} out of the frame.` });
    }
    if (!ctx.keepWords && !ctx.keepLengths && pacedLength(shot, ctx) < shot.durationSec) out.push({ shot: n, kind: "pace", problem: `Runs ${shot.durationSec} seconds, longer than what happens in it: about ${pacedLength(shot, ctx)}.` });
  });
  // Whose faces are seen, against what the film's kind and its video model hold.
  if (ctx.craft?.faces) for (const row of faceProblems(shots, ctx.craft.faces)) out.push({ ...row, kind: "face" });
  // Where everyone stands, against the place's spatial plan: said to the review in its own words.
  for (const fault of spatialFaults(shots, { names, layout: ctx.layout, scene: ctx.scene })) out.push({ shot: fault.shot, kind: fault.kind === "facing" ? "facing" : "side", problem: fault.problem });
  // Who a script's shots show is the writer's to say.
  if (story && !ctx.keepWords) {
    const { alone, withPeople, names } = aloneCount(view);
    if (names.size >= 2 && alone.length > withPeople / 2) out.push({ shot: 0, kind: "alone", problem: `${alone.length} of ${withPeople} talking shots show the speaker alone (shots ${alone.map((i) => i + 1).join(", ")}): put the listener in frame from behind, or show both people.` });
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
  const drawnFaces = styleProfile(ctx.stylePackId).drawnFaces || Boolean(ctx.craft && !ctx.craft.plainFaces);
  const next = shots.map((shot) => ({ ...shot }));
  const note = (i: number, kind: DirectionKind, problem: string) => { fixes.push({ shot: i + 1, kind, problem }); };

  next.forEach((shot, i) => {
    if (rewrite(shot, ctx, withoutShownWords)) note(i, "sign", "Took out words that were to be shown in the picture.");
    // A person the user gave a picture looks like it: words that dress or restyle them go, unless the brief asked for a
    // change. A script's words are the writer's and stay.
    if (ctx.who && !ctx.keepWords && !asksForLook(ctx.brief)) {
      const plain = withoutPicturedLooks(shot, ctx.who);
      if (plain) { Object.assign(shot, plain); note(i, "look", "Took out clothes and looks for a person with a picture: the picture sets them."); }
    }
    // A clock on what a person does goes; the camera and the shot keep their seconds.
    if (rewrite(shot, ctx, (text) => (hasClock(text) ? upperFirst(withoutClock(text)) || text : text))) note(i, "clock", "Took the seconds off what a person does: the shot's length and the camera carry the timing.");
    // Every spoken line says how it is said. The line itself is never touched.
    if (shot.dialogue?.some((row) => row.line.trim() && !row.delivery?.trim())) {
      shot.dialogue = shot.dialogue.map((row) => (row.line.trim() && !row.delivery?.trim() ? { ...row, delivery: deliveryFor(shot, ctx) } : row));
      note(i, "delivery", "Said how each line is delivered.");
    }
    if (!toLens(shot, ctx)) {
      rewrite(shot, ctx, (text, piece) => {
        const bare = unquoted(text);
        const small = !drawnFaces && smallActing(bare) !== null;
        if (!small && !FEELING.test(bare) && !FEELING_WORD.test(bare)) return text;
        const clean = filmable(text, { faces: drawnFaces, ...(piece.startsWith("beat:") ? { least: 6 } : {}) });
        if (clean === text) return text;
        if (clean !== null || piece !== "prompt") note(i, small ? "micro" : "feeling", small ? "Took out small face acting." : "Took out feeling words.");
        return clean;
      });
      // An action that is a list of small facial moves keeps the first.
      if (!drawnFaces && rewrite(shot, ctx, (text, piece) => ((piece === "motion" || piece.startsWith("beat:")) && faceParts(unquoted(text)) >= 3 ? `${text.split(/[,;]\s+|\.\s+/)[0]!.replace(/[.\s]+$/, "")}.` : text))) note(i, "micro", "Kept one move in place of several small facial ones.");
    }
    if (!keepsSlow(ctx) && rewrite(shot, ctx, (text) => (saysSlow(text) ? withoutSlow(text) : text))) note(i, "slow", "Took out slow and slowly from what people do.");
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
      characters.push({ name, look: clipText(look, 200) });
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
    let changed = rewrite(shot, ctx, (text) => {
      const out = text.replace(every(SPIN), "turns halfway and back");
      if (shot.recipe === "fall") return tidy(out);
      return tidy(out.replace(new RegExp(KNEES.source, "giu"), (_all, name: string | undefined, whose: string | undefined) => (name ? `${name} kneels down` : whose ? `${whose === "her" ? "She" : whose === "his" ? "He" : "They"} kneels down`.replace("They kneels", "They kneel") : "kneels down")));
    });
    // What is left is a real fall: the fall recipe is how one is staged.
    if (stunt(shot, ctx) && !shot.recipe && FALL.test(wordsOf(shot, ctx)) && recipeById("fall")) { shot.recipe = "fall"; changed = true; }
    if (changed) note(i, "stunt", "Made a whole-body stunt a smaller move, or staged it as a fall.");
  });

  if (story && !drawnFaces) {
    for (const i of extraPortraits(next)) {
      const shot = next[i]!;
      // Words that fill the frame with a face and cannot be rewritten (a script's, or a phrasing the rewrite does not know)
      // leave the shot as it is: a medium shot whose words are a close-up would say two things.
      const pulled = { ...shot };
      rewrite(pulled, ctx, toMedium);
      if (ctx.keepWords || fillsFrame(pulled)) continue;
      Object.assign(shot, pulled, { shotType: "medium", ...(shot.framing ? { framing: "medium" } : {}), ...(shot.lens === "85mm" ? { lens: "50mm" } : {}) });
      note(i, "portrait", "Pulled back from a face close-up to a medium shot.");
    }
  }

  next.forEach((shot, i) => {
    if (shot.angles?.length) return;
    const text = unquoted(`${shot.prompt} ${actionWords(shot)}`);
    if (isClose(shot) && CONTACT.test(text) && !ctx.keepWords) {
      const pulled = { ...shot };
      rewrite(pulled, ctx, toMedium);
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
    // The same for a shot's actions: the first contact stays, and so does every action that is not another one.
    if (shot.beats && shot.beats.filter((beat) => CONTACT.test(unquoted(beat))).length > 1) {
      const first = shot.beats.findIndex((beat) => CONTACT.test(unquoted(beat)));
      shot.beats = shot.beats.filter((beat, k) => k === first || !CONTACT.test(unquoted(beat)));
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
    // In a script who is there is the writer's to say, and its speakers may be anywhere (on the phone, in another room).
    const count = aloneCount(next);
    if (count.names.size >= 2 && !ctx.keepWords) {
      let over = count.alone.length - Math.floor(count.withPeople / 2);
      // Every other one first, so the coverage alternates.
      // Never a close shot or one whose words fill the frame with a face: a second person there would contradict the words.
      const fits = (i: number) => !isClose(next[i]!) && !fillsFrame(next[i]!) && !OBJECT_FRAMINGS.has(next[i]!.framing ?? "") && Boolean(eyeline(next[i]!, walk[i]!.sides));
      const can = count.alone.filter(fits);
      const order = [...can.filter((_, k) => k % 2 === 1), ...can.filter((_, k) => k % 2 === 0)];
      for (const i of order) {
        if (over <= 0) break;
        const shot = next[i]!;
        const { other, want } = eyeline(shot, walk[i]!.sides)!;
        // The listener is written into the shot, not only listed: the words say where they are, and no longer say off screen.
        rewrite(shot, ctx, (text) => withoutOffScreen(text, other));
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
  // A short of only still shots gets a move where something already travels: silent shots first, spread through the film. A
  // style whose camera cannot go closer (pixel art) is left to the planner, whose sideways move has to follow the travel.
  let need = styleCameras(ctx.stylePackId, ["push-in"]).length ? stillShort(next, ctx) : 0;
  if (need) {
    // A locked-off recipe is only the planner's note that the camera was still; any other recipe stages the shot and is kept.
    const can = next.flatMap((shot, i) => (!cameraMoves(shot) && (!shot.recipe || shot.recipe === "locked-off") && !isClose(shot) && !fillsFrame(shot) && ACTION.test(unquoted(`${actionWords(shot)} ${shot.prompt}`)) ? [i] : []));
    const picked: number[] = next.flatMap((shot, i) => (cameraMoves(shot) ? [i] : []));
    for (const gap of [3, 1]) for (const quiet of [true, false]) for (const i of can) {
      if (need <= 0) break;
      if (Boolean(next[i]!.dialogue?.length) === quiet || picked.some((k) => Math.abs(k - i) < gap)) continue;
      const shot = next[i]!;
      shot.cameraPreset = "push-in";
      shot.cameraMotion = `gentle push in with the action over ${shot.durationSec} seconds`;
      // The shot's own words no longer say the camera is still, and the still recipe goes with them.
      rewrite(shot, ctx, withoutStillCamera);
      if (shot.recipe === "locked-off") delete shot.recipe;
      picked.push(i); need -= 1;
      note(i, "still", "Gave the camera one simple move that follows the action.");
    }
  }

  // A face the shot shows later is in its first angle too, whose picture is the only one its clip is given. One that carries on has
  // no picture of its own: it starts on whatever the shot before ends on.
  if (ctx.craft?.faces) next.forEach((shot, i) => {
    const learned = i > 0 && shot.cut === "continue" ? shot : withFacesLearned(shot);
    if (learned === shot) return;
    next[i] = learned;
    note(i, "face", "Let every face the shot shows be seen in its first frame, from the side.");
  });

  next.forEach((shot, i) => {
    if (shot.purpose?.trim()) return;
    const purpose = purposeOf(shot);
    if (purpose) { shot.purpose = purpose; note(i, "purpose", "Wrote the shot's purpose from its line or action."); }
  });
  // Last: every invariant is checked on every shot once more, and whatever a fix above left saying two things is repaired.
  const settled = coherentShots(next, known);
  for (const row of settled.repairs) note(row.shot - 1, "coherent", row.problem);
  // What the checks corrected in a run's actions is corrected in its angles, which are what its clip is told.
  return { shots: settled.shots.map(withCheckedActions), fixes, characters };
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
