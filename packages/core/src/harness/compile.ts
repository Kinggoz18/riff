import { namesOwnPlace } from "./place.js";
import type { StyleProfile } from "../styles/profile.js";
import { mannerOf, safeDelivery, saysHeardOff, withoutWhence } from "./delivery.js";
import { quotedIn, scriptedLine, shownIn } from "./dialogue.js";
import { namesOwnOutfit, outfitOf, ownOutfitLine } from "../planner/outfit.js";
import { notAPerson } from "../blocking/body-plan.js";
import { noRoomLine } from "../provider/reference-room.js";
import { voiceWordsFor, withoutPace } from "./voice-words.js";
import { saysElsewhere } from "../planner/as-written.js";
import { shotCraft } from "../planner/craft.js";
import { plannedLook } from "../planner/filmed-by.js";
import { placeOnly, withoutRuleLines } from "../planner/picture-rules.js";
import { namedCast, type ProjectMemory } from "./memory.js";
import { layoutClause, layoutPerformance, playbookOf, resolveProfile, type LayoutCast, type ModelProfile, type SchemaFeatures } from "./profiles/index.js";
import { SHOT_TYPES, type ShotSpec, type ShotType } from "./spec.js";
import { changedClipLine, changedStillLine } from "../planner/changed.js";
import { CAST_AVOID, CAST_LINE, HOLD_AVOID, HOLD_LOOK, HOLD_LOOK_BEFORE, OTHERS_TOO } from "../planner/names.js";

export const COMPILE_VERSION = 1;

const SHOT_TYPE_PHRASE: Record<ShotType, string> = {
  "extreme-wide": "Extreme wide shot.", wide: "Wide shot.", medium: "Medium shot.",
  "medium-close": "Medium close-up.", close: "Close-up.", "extreme-close": "Extreme close-up.",
};

/** Words that make footage look computer-made. Removed only when the shot asks for photoreal, and always shown in Sent. */
const RENDER_SPEAK = /\b(?:8k|4k|ultra[- ]?detailed|ultra[- ]?hd|hyper[- ]?realistic|masterpiece|highly detailed|best quality|trending on artstation)\b[,;]?\s*/gi;

/** Camera-real language added for photoreal shots. */
/** What a layout clip must not leak into the take. */
const LAYOUT_AVOID = ["grey stand-in shapes", "clay material", "proxy geometry"] as const;
/** A style that asks for clay is not told to avoid clay: an avoid term sharing a main word with the style's own words is left out. */
function styleAsksFor(styleWords: string | undefined, term: string): boolean {
  if (!styleWords?.trim()) return false;
  return term.split(/\s+/).some((word) => word.length > 3 && new RegExp(`\\b${word}`, "i").test(styleWords));
}

export const PHOTOREAL_PHRASE = "Shot like real footage: natural skin texture, available light, small imperfections, real motion blur.";
/** The same look for a picture: a photograph has no motion to blur. */
export const PHOTOREAL_STILL_PHRASE = "Shot like a real photograph: natural skin texture, available light, small imperfections.";
export const PHOTOREAL_NEGATIVE = ["plastic skin", "waxy", "airbrushed", "over-sharpened", "oversaturated", "CGI", "extra fingers", "warped text"];

/** A small list of real brand and celebrity names. They are flagged for the person, never removed and never added. */
const REAL_NAMES = /\b(?:nike|adidas|coca[- ]?cola|pepsi|disney|marvel|pixar|apple|iphone|tesla|taylor swift|beyonc[eé]|elon musk|donald trump|barack obama|lionel messi|cristiano ronaldo)\b/gi;

export interface CompileInput {
  /** The user's words, exactly as written. Never altered except by the photoreal render-speak removal, which is reported. */
  userText: string;
  spec?: Partial<ShotSpec>;
  modelId?: string | null;
  features?: SchemaFeatures;
  profile?: ModelProfile;
  memory?: ProjectMemory | null;
  /** People or items named in the shot, so `named` pins apply. */
  named?: string[];
  hasStartFrame?: boolean;
  /** A layout clip (3D blockout) carries the camera, framing and positions, so the words leave those out and say what the clip is for. */
  hasLayoutGuide?: boolean;
  /** Who is in the layout, so the words say how people move only when there are people (see `layoutCast`). */
  layoutCast?: LayoutCast;
  /** A stylized look (a style pack other than realistic) is chosen: the layout words then do not ask for real materials. */
  styled?: boolean;
  /** The chosen style's own words ("clay figures, soft studio light"): nothing they ask for is put in the avoid list. */
  styleWords?: string;
  /** What the film's style asks of this step (`styleProfile`): its motion words and what fights it. Absent is live action. */
  style?: Pick<StyleProfile, "medium" | "layoutMotion" | "clipMotion" | "avoid">;
  /** Which stand-in is whom ("the red capsule is Alex"), from the scene. Goes with the layout clause. */
  layoutSubjects?: string;
  /** A timeline that spans the whole clip, from the scene. */
  layoutTimeline?: string;
  /** The layout's own notes on what happens. Often a restatement of the words, so it goes early when space is short. */
  layoutNotes?: string;
  /** The contacts only, at their exact times (`describeBeats`). Kept with who the stand-ins are. */
  layoutBeats?: string;
  photoreal?: boolean;
  /** Skip every addition. Camera, look and style still apply later, as today. */
  sendAsWritten?: boolean;
  /** A picture, not a clip: one moment, so no camera move is added. */
  still?: boolean;
  /** The clip asks the model for its own sound, so a sound line is worth its characters. */
  audioOn?: boolean;
  /** Characters available for additions after the user's words, camera, look, style and legend. */
  room: number;
  /** Avatar look text that goes before the user's words. It is Riff's text, so Sent lists it as an addition. */
  prefix?: string;
  /** How many pictures the model takes. Cast beyond it is left out: named people first, then pinned ones. */
  refCap?: number | null;
  /** A product or object picture is attached that the project cast does not describe. */
  hasObjectPicture?: boolean;
  /**
   * What this request is to its project. "project": a plan's own shot; it gets the project's place, pinned cast and rules.
   * "tied": a take the person tied to the project; it gets the same, for what its own words leave open (a prompt that names
   * a place keeps that place alone). "own": a take that only happens to be made with a project open; it gets only what its
   * words or inputs chose (cast it names or lists, named places and props). Left out, it is "project", as every request was
   * before takes carried their own context.
   */
  scope?: "project" | "tied" | "own";
  /** The project's look notes and bible apply. False when the take overrides the look. */
  projectLook?: boolean;
  /**
   * Picture rules for a take made in Create (see `takeRuleLines`): added as listed additions, so the Sent view marks them, they
   * are the first to go when the model's prompt has no room, and "send as written" leaves them out.
   */
  rules?: readonly string[];
}

/**
 * The lines of a shot cut between angles, as its words have them now. A person changes one where it stands, in the list: it is
 * still that speaker's, said the same way, and the plan's own words for it are gone.
 */
function linesNow(text: string, planned: ReadonlyArray<{ who: string; line: string; delivery?: string }>): Array<{ who: string; line: string; delivery?: string }> {
  const changed = quotedIn(text).filter((said) => !planned.some((row) => row.line.trim() === said));
  return planned.map((row) => { const now = text.includes(row.line) ? undefined : changed.shift(); return now ? { ...row, line: now } : row; });
}

/** Words that ask for several shots in one clip, whoever wrote them. */
const ASKS_FOR_CUTS = /\b(?:cuts? (?:to|between)|cutting between|intercut\w*|(?:hard|smash|jump|quick|fast|rapid|match|sharp)[- ]cuts?|montage|split[- ]screen)\b|\[\d[\d.:]*\s*-\s*\d[\d.:]*\s*s?\]|\bshot \d+\b/i;

/** Said whenever a product picture is attached, so the model keeps it as it is and the right size. */
export const PRODUCT_KEEP_LINE = "Keep the product in its attached picture exactly as it looks, at its real size, used as what it is.";

export interface Addition { id: string; text: string; reason: string }

export interface CompileResult {
  prompt: string;
  negative?: string;
  additions: Addition[];
  removed: Array<{ text: string; reason: string }>;
  dropped: Array<{ id: string; reason: string }>;
  /** Plain-language lines for the Sent tab. */
  notes: string[];
  /** Things for the person to look at; nothing is changed because of them. */
  flags: string[];
  /** Quoted lines for the Voice track when the model makes no sound itself. */
  voiceLines: Array<{ who: string; line: string }>;
  profileId: string;
  profileVersion: number;
  compileVersion: number;
  asWritten: boolean;
  /** Cast left out because the model takes too few pictures. Listed in Sent. */
  excludedCast: string[];
  /** Set when a person named in the words cannot fit. The caller stops before spending. */
  blocked?: string;
}

/** What a line is filed under where nobody was found to say it. */
const UNNAMED_SPEAKER = /^speaker$/i;

const SPANISH_ETC = /\b(?:el|la|los|las|una|para|con|pero|donde|est[aá]|le|des|une|avec|dans|est|ich|der|die|das|und|nicht|mit|uma|não|você|che|della|sono)\b/gi;

/** A cheap, deterministic guess. Non-Latin script, or several common non-English function words in a short text. */
export function looksNonEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 8) return false;
  const latin = text.match(/[A-Za-z]/g) ?? [];
  if (latin.length / letters.length < 0.6) return true;
  const hits = text.match(SPANISH_ETC) ?? [];
  const words = text.split(/\s+/).filter(Boolean).length;
  return hits.length >= 3 && hits.length / Math.max(1, words) > 0.18;
}

/** A whole word or phrase, any case. */
const wordPattern = (word: string) => new RegExp(`(?<![\\p{L}\\p{N}])${word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "giu");

/** A name as a whole word, any case. */
/** Lines about where the shot is: each is said once. */
const SAID_ONCE = /^(?:shot-setting|world-scene|place-|prop-)/;
const SMALL_WORDS = new Set(["the", "and", "with", "from", "into", "onto", "over", "under", "near", "that", "this", "their", "there", "its", "for", "are", "has", "have", "was", "but", "not", "all", "one", "two", "her", "his", "they", "them", "then", "than", "set", "setting", "scene"]);
const contentWords = (value: string) => [...new Set((value.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((word) => word.length > 2 && !SMALL_WORDS.has(word)))];

/** Whether everything a line says is already said by the rest: nine in ten of its words that carry meaning are there. */
export function repeats(line: string, rest: string): boolean {
  const words = contentWords(line);
  if (words.length < 3) return false;
  const said = new Set(contentWords(rest));
  return words.filter((word) => said.has(word)).length / words.length >= 0.9;
}

/**
 * The one place a shot is set in. A place whose name sits inside another matching name ("Kitchen" in "Small kitchen") is
 * the same place said less exactly, so the more exact one stands. Of two different places the shot's own setting wins,
 * then the one its words name first.
 */
export function onePlace<T extends { name: string }>(places: readonly T[], setting: string, words: string): T[] {
  const hits = places.filter((place) => wordIn(`${setting} ${words}`, place.name));
  const exact = hits.filter((place) => !hits.some((other) => other !== place && other.name.trim().length > place.name.trim().length && wordIn(other.name, place.name)));
  if (exact.length < 2) return exact;
  const inSetting = exact.filter((place) => wordIn(setting, place.name));
  const pool = inSetting.length ? inSetting : exact;
  const at = (place: T) => { const i = `${setting} ${words}`.toLowerCase().indexOf(place.name.trim().toLowerCase()); return i < 0 ? Infinity : i; };
  return [pool.reduce((best, place) => (at(place) < at(best) ? place : best))];
}

const wordIn = (text: string, name: string) => Boolean(name.trim()) && new RegExp(`(?<![\\p{L}\\p{N}])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "iu").test(text);
/** The last word of a thing's name ("Sky-fortress": "fortress"; "Abyss Pearl": "Pearl"), when it is long enough to stand for it. */
const shortName = (name: string) => { const last = name.trim().split(/[\s-]+/).at(-1) ?? ""; return last.length >= 4 && last.toLowerCase() !== name.trim().toLowerCase() ? last : ""; };
/**
 * The words without what they say of the light and the mood. "Hard shadow" in a place's light named four "Limbo shadows", and
 * the picture of a scene they are not in was drawn with them standing in it.
 */
export const withoutLight = (text: string) => text.replace(/\b(?:Scene lighting|Lighting|Mood): [^.\n]*\.?/gi, " ");
/** A name's last word, one or many: "baby tortoises" and the Tortoise end alike. */
const lastWord = (name: string) => (name.trim().split(/[\s-]+/).at(-1) ?? "").toLowerCase().replace(/s$/, "");
/** What light, weather, drink and dust come in: a beam of light, a glass of water and a sheet of rain are no thing of the film. */
const OF_STUFF = "(?:(?!(?:the|an?|his|her|their|its|this|that)\\b)\\p{L}+[ -]){0,2}?(light|sunlight|moonlight|lamplight|sunshine|water|rain|snow|ice|hail|fog|mist|steam|smoke|fire|flames?|sparks?|dust|sand|ash|air|wind|blood|sound|wine|beer|milk|tea|coffee|juice)(?![\\p{L}\\p{N}])";
/** The words without a thing's short name where it says how much there is of something else, unless that is what the thing is made of. */
const inThatSense = (text: string, short: string, thing: string) => text.replace(new RegExp(`(?<![\\p{L}\\p{N}])${short.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/s$/i, "")}s? of ${OF_STUFF}`, "giu"), (found, stuff: string) => (wordIn(thing, stuff) ? found : " "));
/**
 * Whether words name a kept thing: by its whole name, or by its last word (singular or plural) when no other kept thing
 * ends in the same word, nor anybody in the cast by name or by what they are (`cast`): told what the baby tortoises look like
 * wherever the Tortoise was, a model drew them there. A film says "the sky-fortress" once and "the fortress" after; matched by the whole name only, its
 * look was left out of every later shot and the fortress was drawn as a stone castle.
 */
/** Parts of a body: "the black hand" is not every hand in the film, and "nobody has an arm or a hand too many" names no thing. */
const OF_A_BODY = /^(?:arms?|backs?|beards?|bod(?:y|ies)|brows?|chests?|claws?|ears?|elbows?|eyes?|faces?|feet|fingers?|fists?|foot|hair|hands?|heads?|heels?|horns?|jaws?|knees?|legs?|manes?|mouths?|necks?|noses?|palms?|paws?|shoulders?|skin|tails?|teeth|tongues?|tooth|wings?|wrists?)$/i;
export function namesThing(said: string, prop: { name: string; look?: string }, props: ReadonlyArray<{ name: string }>, cast: ReadonlyArray<{ name: string; seen?: { short?: string } | undefined }> = []): boolean {
  if (wordIn(said, prop.name)) return true;
  const short = shortName(prop.name), text = short ? inThatSense(said, short, `${prop.name} ${prop.look ?? ""}`) : said;
  if (!short || OF_A_BODY.test(short) || props.some((other) => other !== prop && other.name !== prop.name && shortName(other.name).toLowerCase() === short.toLowerCase()) || cast.some((row) => [row.name, row.seen?.short ?? ""].some((name) => name.trim() && lastWord(name) === lastWord(short)))) return false;
  return wordIn(text, short) || (/s$/i.test(short) ? wordIn(text, short.replace(/s$/i, "")) : wordIn(text, `${short}s`));
}

const has = (text: string, phrase: string) => text.toLowerCase().includes(phrase.toLowerCase().replace(/\.$/, ""));

/**
 * Deterministic and cheap. Order: the shot's own fields, then memory, then the profile.
 * When the additions do not fit `room`, they drop in a fixed order (World rules, then realism, then shot type);
 * the user's words are never cut. A frozen take never calls this again: it reuses the saved result.
 */
export function compileShot(input: CompileInput): CompileResult {
  const profile = input.profile ?? resolveProfile(input.modelId, input.features);
  const spec = input.spec ?? {};
  const base: CompileResult = {
    prompt: input.userText, additions: [], removed: [], dropped: [], notes: [], flags: [], voiceLines: [],
    profileId: profile.id, profileVersion: profile.version, compileVersion: COMPILE_VERSION, asWritten: false, excludedCast: [],
  };
  const prefix = (input.prefix ?? "").trim();
  if (prefix) base.prompt = `${prefix} ${input.userText}`.trim();

  const flagged = [...new Set((input.userText.match(REAL_NAMES) ?? []).map((m) => m.toLowerCase()))];
  for (const name of flagged) base.flags.push(`"${name}" is a real brand or person. Some models reject it.`);

  if (looksNonEnglish(input.userText)) base.flags.push("Your words are not in English. Most models follow English best. Any quoted dialogue stays exactly as you wrote it. Improve can offer an English version.");

  if (input.sendAsWritten) return { ...base, asWritten: true, notes: ["Sent as written."] };

  let text = input.userText;
  if (input.photoreal) {
    const cleaned = text.replace(RENDER_SPEAK, (m) => { base.removed.push({ text: m.trim().replace(/[,;]$/, ""), reason: "Makes footage look computer-made" }); return ""; });
    if (cleaned !== text) text = cleaned.replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1").trim();
  }

  const candidates: Addition[] = [];
  const startsFromPicture = input.hasStartFrame === true;
  const layoutGuide = input.hasLayoutGuide === true;
  if (layoutGuide) {
    candidates.push({ id: "layout-guide", text: layoutClause(profile.layout, input.styled === true), reason: "Layout clip guide" });
    if (input.layoutSubjects?.trim()) candidates.push({ id: "layout-subjects", text: input.layoutSubjects.trim(), reason: "Who each stand-in is" });
    if (input.layoutBeats?.trim()) candidates.push({ id: "layout-beats", text: input.layoutBeats.trim(), reason: "Each contact and when it lands" });
    const performance = layoutPerformance(input.layoutCast, input.style?.layoutMotion);
    if (performance) candidates.push({ id: "layout-performance", text: performance, reason: "How the people move" });
    if (input.layoutTimeline?.trim()) candidates.push({ id: "layout-timeline", text: input.layoutTimeline.trim(), reason: "Timeline of the layout" });
    if (input.layoutNotes?.trim()) candidates.push({ id: "layout-notes", text: /[.!?]$/.test(input.layoutNotes.trim()) ? input.layoutNotes.trim() : `${input.layoutNotes.trim()}.`, reason: "What the layout shows" });
    base.notes.push("The layout clip carries the camera, framing and positions, so camera, lens and shot-type words were left out.");
  }
  if (spec.shotType && !startsFromPicture && !layoutGuide && !has(text, SHOT_TYPE_PHRASE[spec.shotType]) && !SHOT_TYPES.some((t) => has(text, t.replace("-", " ")))) {
    candidates.push({ id: "shot-type", text: SHOT_TYPE_PHRASE[spec.shotType], reason: "Shot type from your shot settings" });
  }
  // A shot cut between angles says its camera and its view in each of them.
  if (!layoutGuide && !input.still && !spec.angles?.length && spec.camera?.motion && spec.camera.motion !== "static" && !spec.camera.presetId && !has(text, spec.camera.motion)) {
    candidates.push({ id: "camera", text: `Camera: ${spec.camera.motion}.`, reason: "Camera motion from your shot settings" });
  }
  if (!layoutGuide && spec.camera?.lens && !has(text, spec.camera.lens)) {
    candidates.push({ id: "lens", text: `${spec.camera.lens} lens.`, reason: "Lens from your shot settings" });
  }
  if (!layoutGuide && !spec.angles?.length && spec.camera?.viewpoint && !has(text, spec.camera.viewpoint)) {
    candidates.push({ id: "viewpoint", text: `${spec.camera.viewpoint[0]!.toUpperCase()}${spec.camera.viewpoint.slice(1)} view.`, reason: "Viewpoint from your shot settings" });
  }
  // How much longer the words are once a script's lines say who speaks and how: that much less is left for the rest.
  let longer = 0;
  // Quoted speech is often drawn as captions by a model that makes sound; the negative field keeps them out of the picture.
  const speechAvoid: string[] = [];
  // A line saved with nobody to say it is whoever the words name beside it.
  const lines = (spec.angles?.length ? linesNow(text, spec.sound?.dialogue ?? []) : spec.sound?.dialogue ?? []).map((row) => (UNNAMED_SPEAKER.test(row.who.trim()) ? { ...row, who: scriptedLine(text, row.line)?.name ?? row.who } : row));
  if (lines.length) {
    if (profile.nativeAudio) {
      // Whose voice it is rides with each speaker's first line in the shot, in the same words in every shot.
      const voiced = new Set<string>();
      const written = text.length, ownTalk = Boolean(shotCraft(spec)?.delivery);
      for (const d of lines) {
        // A script sets a line its own way ("JUNO: Leave it alone."). It is sent as every other line is, in its own place, with
        // whose voice it is and how it is said: left as the script has it, the model was told neither.
        const set = scriptedLine(text, d.line);
        const key = d.who.trim().toLowerCase();
        const drawn = voiced.has(key) ? "" : voiceWordsFor(input.memory, d.who, lines.filter((row) => row.who.trim().toLowerCase() === key).map((row) => row.line), lines.filter((row) => row.who.trim().toLowerCase() === key).map((row) => row.delivery ?? "").join("; "));
        const words = ownTalk ? withoutPace(drawn) : drawn;
        voiced.add(key);
        const voice = words ? ` (${words})` : "";
        // A narrator is heard, not seen: said as a voice off screen, or a model that makes sound draws someone talking to camera.
        // How the line is said rides with it, so the voice, the mouth and the body are one performance.
        // The manner of the whole line only: a word singled out in the note is said oddly by a model that makes speech.
        // Thrown over a fight, a line has no room for being told twice how it is said: the writer's own word on it is enough.
        const manner = withoutWhence(spec.angles?.length && set?.manner ? set.manner : mannerOf(set?.manner, d.delivery)), off = set?.offScreen || saysHeardOff(d.delivery);
        const say = (voice: string, how: string) => (/^(?:narrator|voice ?over|vo)$/i.test(d.who.trim()) ? `A narrator's voice${voice}, heard off screen, says${how}: "${d.line}"` : off ? `${d.who}'s voice${voice}, heard off screen, says${how}: "${d.line}"` : `${d.who}${voice} says${how}: "${d.line}"`);
        const line = say(voice, manner ? `, ${manner}` : "");
        if (set) {
          // The voice and the manner need room of their own, and so does "says": with none left, the line stays as the script has it.
          const fits = (words: string) => words.length - set.length <= input.room - (text.length - written);
          const sent = [line, say("", "")].find(fits);
          if (sent) text = `${text.slice(0, set.at)}${sent}${text.slice(set.at + set.length)}`;
        } else if (!text.includes(d.line)) candidates.push({ id: `dialogue-${candidates.length}`, text: line, reason: "Dialogue kept exactly as written" });
      }
      longer = text.length - written;
      speechAvoid.push("subtitles", "captions");
    } else {
      // A script's own lines leave the words: a model that does not speak would draw them.
      for (const d of lines) { const set = scriptedLine(text, d.line); if (set) text = `${text.slice(0, set.at)}${text.slice(set.at + set.length)}`.replace(/[ \t]{2,}/g, " ").replace(/\n{2,}/g, "\n").trim(); }
      // And so does what is said of a voice nobody hears.
      if (spec.angles?.length) text = text.replace(/ The voice carries on over the next (?:\d+ )?angles?\./g, "");
      // The voice is added later and lip synced, so the picture still needs the speaker talking, not standing silent.
      const speakers = [...new Set(lines.map((d) => d.who.trim()).filter((who) => who && !/^(?:narrator|speaker|voice ?over|vo)$/i.test(who)))];
      // A still has no voice to sync, so it gets no talking cue.
      if (!input.still && speakers.length && !/\b(?:says?|said|speaks?|talks?|tells?|asks?|answers?|replies|whispers?|shouts?)\b/i.test(text)) {
        // The voice is made apart from the clip, so the clip is told how the line is said: the body then acts the delivery.
        const how = [...new Set(lines.filter((d) => !/^(?:narrator|speaker|voice ?over|vo)$/i.test(d.who.trim())).map((d) => safeDelivery(d.delivery)).filter(Boolean))].join("; ");
        candidates.push({ id: "speaking", text: `${speakers.join(" and ")} ${speakers.length > 1 ? "talk" : "talks"}, mouth moving with the words${how ? `, ${how}` : ""}.`, reason: "Who is talking, for the lip sync" });
      }
      for (const d of lines) base.voiceLines.push({ who: d.who, line: d.line });
      base.notes.push("This model makes no sound, so the spoken lines go to the Voice track instead of the picture.");
    }
  }
  if (profile.nativeAudio && input.audioOn && spec.sound?.sfx?.length) {
    const heard = spec.sound.sfx.map((row) => row.trim().replace(/[.\s]+$/, "")).filter(Boolean).join(", ");
    if (heard && !has(text, heard)) candidates.push({ id: "sound", text: `Sound: ${heard}.`, reason: "What is heard besides speech" });
  }
  if (spec.setting && !has(text, spec.setting)) candidates.push({ id: "shot-setting", text: `Setting: ${spec.setting.replace(/[.\s]+$/, "")}${spec.light ? `, ${spec.light.replace(/[.\s]+$/, "")}` : ""}.`, reason: "This shot's place" });
  if (!layoutGuide && !input.still && input.style?.clipMotion) candidates.push({ id: "style-motion", text: input.style.clipMotion, reason: "How things move in this style" });
  // A model that cuts a clip into shots by itself is asked to keep a planned shot of one view in one, unless its words ask for a cut.
  const { oneTake } = playbookOf(profile);
  if (oneTake && input.scope === "project" && !layoutGuide && !input.still && (spec.angles?.length ?? 0) < 2 && !ASKS_FOR_CUTS.test(text)) candidates.push({ id: "one-take", text: oneTake, reason: "This model cuts a clip by itself unless it is told not to" });
  if (input.photoreal) candidates.push({ id: "photoreal", text: input.still ? PHOTOREAL_STILL_PHRASE : PHOTOREAL_PHRASE, reason: "Photoreal look is on" });
  const memory = input.memory;
  if (memory) {
    // Whoever is only spoken of, or only heard, is not in the picture, and nothing is said of how they look.
    const shownWords = shownIn(input.userText);
    const namedNow = [...new Set([...(input.named ?? []), ...(spec.subjects ?? []).flatMap(subject => { const item = memory.cast.find(item => item.id === subject.castId); return item ? [item.name] : []; }), ...namedCast(shownWords, memory)])];
    const named = new Set(namedNow.map((n) => n.toLowerCase()));
    // Cast: named people first, then pinned ones. Past the model's picture limit the rest are listed as left out.
    const byName = (c: { name: string }) => named.has(c.name.toLowerCase());
    const tied = input.scope !== "own";
    // Who the take itself chose, by name in its words or in its cast list: the reason shown for a pinned person differs.
    const chosen = new Set([...(spec.subjects ?? []).flatMap((subject) => { const item = memory.cast.find((row) => row.id === subject.castId); return item ? [item.name.toLowerCase()] : []; }), ...namedCast(shownWords, memory).map((n) => n.toLowerCase())]);
    // A take on its own gets no pinned cast: pinned means "in every shot of this project's plan", not "in everything made here".
    const used = [...memory.cast.filter((c) => byName(c)), ...(tied ? memory.cast.filter((c) => !byName(c) && c.pin === "always") : [])];
    let room = typeof input.refCap === "number" && input.refCap >= 0 ? input.refCap : Infinity;
    const withPicture = used.filter((c) => c.references.length);
    const kept = new Set<string>();
    // Each member needs room for its face; the worker fits the rest of their pictures to the model, faces first.
    for (const c of withPicture) {
      if (room >= 1) { kept.add(c.id); room -= 1; }
    }
    for (const c of withPicture) {
      if (kept.has(c.id)) continue;
      base.excludedCast.push(c.name);
      if (byName(c)) base.blocked = noRoomLine(c.name, input.refCap ?? 0);
    }
    if (base.excludedCast.length) base.notes.push(`Left out to fit the model's picture limit: ${base.excludedCast.join(", ")}.`);
    const changes = (c: (typeof used)[number]) => c.kind !== "product" && c.kind !== "object" && !notAPerson({ kind: c.kind, name: c.name, description: c.description });
    const dressed = (c: (typeof used)[number]) => ({ name: c.name, wears: [c.description, c.wardrobe].filter(Boolean).join(", ") });
    for (const c of used) {
      if (c.missing || (withPicture.includes(c) && !kept.has(c.id))) continue;
      if (!withPicture.includes(c)) base.notes.push(`No picture for ${c.name}, so the model only reads the description.`);
      // Whoever does not look as their picture has them here is told as they look now, and nothing of how they look elsewhere.
      const subject = spec.subjects?.find((row) => (row.castId ? row.castId === c.id : row.label.trim().toLowerCase() === c.name.trim().toLowerCase())), changed = subject?.changed?.trim() ? { label: c.name, look: subject.changed } : null;
      if (changed) { const line = input.still ? changedStillLine(changed) : changedClipLine(changed, subject?.turns); if (!has(text, line) && !has(text, changed.look)) candidates.push({ id: `cast-${c.id}`, text: line, reason: "How they look in this shot" }); continue; }
      // A clip cut between angles meets its people in one frame only, so it is told what their pictures show.
      const line = (spec.angles?.length && !input.still && c.seen ? c.seen.look : c.description).trim().replace(/\.$/, "");
      if (line && !has(text, line)) candidates.push({ id: `cast-${c.id}`, text: subject?.turns && !input.still ? changedClipLine({ label: c.name, look: line }, subject.turns) : `${c.name}: ${line}.`, reason: chosen.has(c.name.toLowerCase()) || c.pin !== "always" ? "This project's cast: named or picked in this take" : "This project's cast: pinned to every shot" });
      // The saved outfit is the default, not an override: someone who swims, washes, sleeps, trains or is at a formal occasion
      // wears what that calls for, named by the shot or, failing that, here. Whoever stands by keeps their own clothes.
      // Swimwear, sleepwear and the like are a person's: a robot, a creature or an animal keeps its own look in the pool.
      const need = changes(c) ? outfitOf(text, dressed(c), used.filter(changes).map(dressed)) : null;
      if (need && !namesOwnOutfit(text, need)) candidates.push({ id: `cast-wear-${c.id}`, text: ownOutfitLine([c.name], need), reason: "What this shot calls for, in place of their usual clothes" });
      else if (!need && c.wardrobe && !has(text, c.wardrobe)) candidates.push({ id: `cast-wear-${c.id}`, text: `${c.name} wears ${c.wardrobe.replace(/[.\s]+$/, "")}.`, reason: "What they wear" });
      if (c.kind === "product" && withPicture.includes(c)) candidates.push({ id: `cast-keep-${c.id}`, text: `Keep ${c.name.replace(/^The\b/, "the")} exactly as in its picture, at its real size, used as what it is.`, reason: "Product kept as pictured" });
    }
    const projectLook = input.projectLook !== false;
    if (projectLook && memory.look.notes.trim() && !has(text, memory.look.notes)) candidates.push({ id: "project-look", text: memory.look.notes, reason: "This project's look notes" });
    // A look the plan wrote is sent as this film's style takes it, whenever it was saved. The person's own look is sent as written.
    const bible = memory.look.bible && memory.look.bibleBy === "plan" ? plannedLook(memory.look.bible, memory.look.stylePackId) : memory.look.bible;
    const lookParts = bible ? ([["palette", bible.palette], ["lens", bible.lens], ["light", bible.light], ["texture", bible.texture], ["grade", bible.grade]] as const).filter(([, v]) => v.trim()) : [];
    if (projectLook && lookParts.length) candidates.push({ id: "look-bible", text: `Look: ${lookParts.map(([k, v]) => `${k} ${v.replace(/[.\s]+$/, "")}`).join("; ")}.`, reason: "The short's look" });
    // A place the shot is set in or names: how it is dressed, the time and the weather, the same in every shot of it.
    for (const place of onePlace(memory.places ?? [], spec.setting ?? "", input.userText)) {
      const detail = [place.dressing, place.time, place.weather].map((v) => v.replace(/[.\s]+$/, "")).filter(Boolean).join(", ");
      if (detail && !has(text, detail)) candidates.push({ id: `place-${place.name.toLowerCase()}`, text: `${place.name}: ${detail}.`, reason: "The place, as written once" });
    }
    const shown = withoutLight(withoutRuleLines(input.userText));
    for (const prop of memory.props ?? []) {
      if (namesThing(shown, prop, memory.props ?? [], memory.cast) && !has(text, prop.look)) candidates.push({ id: `prop-${prop.name.toLowerCase()}`, text: `${prop.name}: ${prop.look.replace(/[.\s]+$/, "")}.`, reason: "A prop that keeps its look" });
    }
    // A shot set in one of several places carries its own setting; the project's one place would contradict it.
    // A still's scene line says the place only: a scene that places the cast asked for them in every picture of it.
    const worldScene = memory.scene?.setting ? (input.still ? placeOnly(memory.scene.setting, memory.cast.filter((c) => c.kind === "person" || c.kind === "creature").map((c) => c.name)) : memory.scene.setting) : "";
    // The project's place is for what the request leaves open: a take on its own never gets it, and one that names its own
    // place keeps that place alone (two places in one prompt came back as two pictures in one frame).
    if (tied && !spec.setting && worldScene && !has(text, worldScene) && !(input.scope === "tied" && namesOwnPlace(input.userText)) && !saysElsewhere(input.userText, `${worldScene} ${memory.scene?.props ?? ""}`)) candidates.push({ id: "world-scene", text: worldScene, reason: "This project's place" });
    for (const rule of memory.rules) {
      if ((tied && rule.pin === "always") || [...named].some((n) => rule.text.toLowerCase().includes(n))) {
        if (!has(text, rule.text)) candidates.push({ id: `rule-${rule.id}`, text: `${rule.text.replace(/\.$/, "")}.`, reason: "A rule of this project" });
      }
      const m = rule.text.match(/^\s*(?:no|never|without|avoid)\s+(.{3,})$/i);
      if (m) {
        const thing = m[1]!.replace(/[.\s]+$/, "").toLowerCase();
        if (input.userText.toLowerCase().includes(thing)) base.flags.push(`Your words mention "${thing}" but a World rule says "${rule.text.replace(/\.$/, "")}". Your words win; nothing was changed.`);
      }
    }
  }

  for (const [i, line] of (input.rules ?? []).entries()) if (line.trim() && !has(text, line)) candidates.push({ id: `rule-picture-${i}`, text: line.trim(), reason: "A picture rule: people, objects and surfaces make sense" });
  if (input.hasObjectPicture && !candidates.some((a) => a.id.startsWith("cast-keep-"))) candidates.push({ id: "cast-keep-object", text: PRODUCT_KEEP_LINE, reason: "Product kept as pictured" });
  // One shot says one thing once: a place line that only repeats the words or another line goes before anything is
  // dropped to fit, so a line that says something new (the realism line) is never lost to a repeat.
  for (const line of [...candidates]) {
    if (!SAID_ONCE.test(line.id)) continue;
    const rest = [text, ...candidates.filter((other) => other !== line && !base.dropped.some((d) => d.id === other.id)).map((other) => other.text)].join(" ");
    if (!repeats(line.text, rest)) continue;
    candidates.splice(candidates.indexOf(line), 1);
    base.dropped.push({ id: line.id, reason: "Left out: the shot already says this" });
  }
  const repeated = base.dropped.length;
  // Fit. When over, drop in this order: rules, realism, shot type and the rest, the setting, and last who people and products are.
  // A layout's timeline goes first (the clip itself shows the timing), then how people move; who each stand-in is stays longest.
  const dropOrder = additionRank;
  let kept = [...candidates];
  // What is added starts a sentence of its own: "washes on paper" and "baby tortoises: ..." were read as paper tortoises.
  const stop = text.trim() && candidates.some((a) => a.id !== "one-take") && !/\p{P}\s*$/u.test(text) ? "." : "";
  const size = (list: Addition[]) => list.reduce((n, a) => n + a.text.length + 1, stop.length);
  while (kept.length && size(kept) > Math.max(0, input.room - longer)) {
    const idx = kept.reduce((best, a, i) => (dropOrder(a) < dropOrder(kept[best]!) || (dropOrder(a) === dropOrder(kept[best]!) && i > best) ? i : best), 0);
    const [gone] = kept.splice(idx, 1);
    base.dropped.push({ id: gone!.id, reason: `Dropped to fit ${text.length + size(kept)} of the model's characters` });
  }
  // Dropping goes a whole line at a time, so space can be left over: put back what still fits, most important first.
  for (const d of base.dropped.slice(repeated).reverse()) {
    const gone = candidates.find((a) => a.id === d.id)!;
    if (size(kept) + gone.text.length + 1 > Math.max(0, input.room - longer)) continue;
    kept = candidates.filter((a) => kept.includes(a) || a === gone);
    base.dropped = base.dropped.filter((x) => x !== d);
  }
  kept = kept.filter((a) => a.text.trim());
  // Words this model's playbook says break it: swapped in Riff's own lines, only flagged in the person's words.
  const avoidWords = playbookOf(profile).avoid;
  if (avoidWords.length) {
    kept = kept.map((a) => ({ ...a, text: avoidWords.reduce((out, row) => out.replace(wordPattern(row.word), row.use), a.text) }));
    for (const row of avoidWords) if (wordPattern(row.word).test(input.userText)) base.flags.push(`"${row.word}" tends to go wrong on ${profile.label}. "${row.use}" usually works better. Your words were not changed.`);
  }
  base.additions = kept;
  // What a clip is comes before what is in it: a maker asks for it on the first line.
  const isOne = (a: Addition) => a.id === "one-take";
  base.prompt = [prefix, ...kept.filter(isOne).map((a) => a.text), kept.some((a) => !isOne(a)) ? `${text.trimEnd()}${stop}` : text, ...kept.filter((a) => !isOne(a)).map((a) => a.text)].filter(Boolean).join(" ");
  if (prefix) base.additions = [{ id: "look-prefix", text: prefix, reason: "Avatar look" }, ...base.additions];
  for (const a of kept) base.notes.push(`${a.reason}.`);
  for (const r of base.removed) base.notes.push(`Removed "${r.text}": ${r.reason.toLowerCase()}.`);
  for (const d of base.dropped) base.notes.push(d.reason + ".");

  // The cast and hold-the-look lines say what is in frame; what they keep out goes here, never as "no ..." in the words.
  const castAvoid = [...(CAST_LINE.test(text) && !text.includes(OTHERS_TOO) ? CAST_AVOID : []), ...(text.includes(HOLD_LOOK) || text.includes(HOLD_LOOK_BEFORE) ? HOLD_AVOID : [])];
  const avoid = [...(spec.avoid ?? []), ...speechAvoid, ...castAvoid, ...(input.photoreal ? PHOTOREAL_NEGATIVE : []), ...(layoutGuide ? LAYOUT_AVOID.filter((term) => !styleAsksFor(input.styleWords, term)) : []), ...(input.style?.avoid ?? []).filter((term) => !styleAsksFor(input.styleWords, term))];
  if (avoid.length) {
    if (profile.negativeField) base.negative = [...new Set(avoid)].join(", ");
    else base.notes.push("This model has no negative field, so the avoid list is not sent.");
  }
  if (startsFromPicture) base.notes.push("Starts from your picture, so the prompt describes motion and change, not what the picture already shows.");
  return base;
}

export interface FrozenCompile {
  /** Effective project or take Look at creation. Later edits never redraw an approved take. */
  look?: import("./memory.js").LookMemory;
  prompt: string;
  negative?: string;
  notes: string[];
  dropped: string[];
  flags: string[];
  removed?: string[];
  /** The additions as text, so Sent can underline them against the user's words. */
  added?: string[];
  /** Why each addition was made, in the same order as `added`: where it came from, so nothing is added unseen. */
  why?: string[];
  /** The additions that may go if the prompt is too long when it is sent, most important first (the avatar look stays). */
  droppable?: string[];
  profileId: string;
  profileVersion: number;
  compileVersion: number;
  asWritten: boolean;
  /** Spoken lines for the Voice track, when the model makes no sound itself. */
  voice?: Array<{ who: string; line: string }>;
  /** What the critic checks this take against: the shot's spec and the world rules in force. */
  check?: { spec: Partial<ShotSpec>; rules: string[]; realism?: boolean; /** The product the take must keep, when a product picture is attached. */ product?: string };
  /** Cast left out to fit the model's picture limit. */
  excludedCast?: string[];
}

/**
 * How long a line the compiler added is kept when the prompt is too long: the lowest goes first. One order for the
 * compiler's own fit and for the last step before a clip is sent (`clipDroppable`).
 */
export function additionRank(a: { id: string }): number {
  return (a.id.startsWith("rule-") ? 0 : a.id === "photoreal" || a.id === "sound" || a.id === "layout-timeline" || a.id === "layout-notes" ? 1 : a.id === "layout-performance" || a.id === "style-motion" || a.id === "one-take" ? 5 : a.id.startsWith("cast-") || a.id === "layout-guide" ? 4 : a.id === "shot-setting" || a.id === "world-scene" || a.id.startsWith("place-") || a.id === "layout-subjects" || a.id === "layout-beats" ? 3 : 2);
}

/** The compiled output frozen into a take's payload so Sent can show it and no later change alters the take. */
export function freezeCompile(r: CompileResult, check?: FrozenCompile["check"]): FrozenCompile {
  return {
    ...(check ? { check } : {}),
    prompt: r.prompt, ...(r.negative ? { negative: r.negative } : {}), notes: r.notes, dropped: r.dropped.map((d) => d.id), flags: r.flags,
    removed: r.removed.map((x) => x.text), added: r.additions.map((a) => a.text), why: r.additions.map((a) => a.reason),
    droppable: r.additions.map((a, i) => ({ a, i })).filter((row) => row.a.id !== "look-prefix").sort((x, y) => additionRank(y.a) - additionRank(x.a) || x.i - y.i).map((row) => row.a.text),
    ...(r.voiceLines.length ? { voice: r.voiceLines } : {}),
    ...(r.excludedCast.length ? { excludedCast: r.excludedCast } : {}),
    profileId: r.profileId, profileVersion: r.profileVersion, compileVersion: r.compileVersion, asWritten: r.asWritten,
  };
}
