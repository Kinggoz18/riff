import type { Json } from "../json.js";
import { joinSpoken } from "../harness/spoken.js";
import { collectEnum, inputProps, type JsonSchema, type OpenApiSchema } from "../provider/schema.js";

/**
 * What a speech model lets a line be directed with, read from its live schema: nothing here names a model. A field is found
 * by its name, then by what its own description says it is for. A model that lists none of these gets the words alone.
 */
export type SpeechControls = {
  /** The field the words go in. */
  text: string | null;
  /** The field a voice goes in, and the voices the schema itself names (a list, its examples, names in its description). */
  voice: string | null;
  voices: string[];
  /** The voice the model uses when none is sent, when its schema says. */
  defaultVoice: string | null;
  /** True when the schema fixes the voices to a list; false when any name may be typed. */
  voicesFixed: boolean;
  emotion: { field: string; values: string[] } | null;
  speed: NumberControl | null;
  pitch: NumberControl | null;
  /** A field that takes a sentence on how to speak. */
  instruction: string | null;
  /** A field for the words said just before, so a line follows on from the last. */
  previous: string | null;
  /** A field that takes a sound of the voice to speak in (a reference to clone), when the schema lists one. */
  sample: string | null;
  /** How this model writes a pause inside the words, when its own description documents one. */
  pause: ((seconds: number) => string) | null;
};

type NumberControl = { field: string; min: number | null; max: number | null; default: number | null; integer: boolean };

const isText = (prop: JsonSchema | undefined) => Boolean(prop) && prop!.type !== "boolean" && prop!.type !== "number" && prop!.type !== "integer" && prop!.type !== "array" && prop!.type !== "object";
const isNumber = (prop: JsonSchema | undefined) => prop?.type === "number" || prop?.type === "integer";
const describe = (prop: JsonSchema | undefined) => `${(prop as { title?: string } | undefined)?.title ?? ""} ${(prop as { description?: string } | undefined)?.description ?? ""}`;

function byName(props: Record<string, JsonSchema>, names: readonly string[], pattern: RegExp | null, ok: (prop: JsonSchema | undefined) => boolean, skip: ReadonlySet<string> = new Set()): string | null {
  for (const name of names) if (!skip.has(name) && ok(props[name])) return name;
  return pattern ? Object.keys(props).find((name) => !skip.has(name) && pattern.test(name) && ok(props[name])) ?? null : null;
}

function numberControl(props: Record<string, JsonSchema>, pattern: RegExp): NumberControl | null {
  const field = Object.keys(props).find((name) => pattern.test(name) && isNumber(props[name]));
  if (!field) return null;
  const prop = props[field] as { minimum?: unknown; maximum?: unknown; default?: unknown; type?: string };
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  return { field, min: n(prop.minimum), max: n(prop.maximum), default: n(prop.default), integer: prop.type === "integer" };
}

/** A pause mark a model documents in its own words: `<#0.5#>`, an SSML break, or `[pause]`. */
function pauseMark(text: string): ((seconds: number) => string) | null {
  if (/<#\s*[\dx.]+\s*#>/i.test(text)) return (seconds) => `<#${seconds}#>`;
  if (/<break\s+time=/i.test(text)) return (seconds) => `<break time="${seconds}s"/>`;
  if (/\[pause\]/i.test(text)) return () => "[pause]";
  return null;
}

/** Voice names a description gives as examples: quoted, in backticks, or after "such as" or "e.g.". */
function namedInDescription(text: string): string[] {
  const quoted = [...text.matchAll(/[`'"“]([A-Za-z][\w() -]{2,60})[`'"”]/g)].map((m) => m[1]!.trim());
  const after = /(?:such as|e\.g\.,?|for example,?|options?:|voices?:)\s*([^.;\n]{3,400})/i.exec(text)?.[1] ?? "";
  // A bracket that only closes the sentence around the examples ("(e.g. A, B)") is not part of the last name.
  const listed = after.split(/,|\bor\b|\band\b/).map((row) => row.trim().replace(/^[`'"“]|[`'"”.]$/g, "")).map((row) => (row.endsWith(")") && !row.includes("(") ? row.slice(0, -1) : row)).filter((row) => /^[A-Za-z][\w()-]*(?:[ _-][\w()-]+){0,3}$/.test(row) && /[A-Z_\d-]/.test(row));
  return [...new Set([...quoted, ...listed])].filter((row) => !/\s{2,}/.test(row));
}

export function speechControls(schema: OpenApiSchema | null | undefined): SpeechControls {
  const props = inputProps(schema);
  const text = byName(props, ["text", "prompt", "input", "script"], /text|script/i, isText);
  // A sound of the voice to match: a link field named for a reference, a sample, a speaker or a clone.
  const sample = byName(props, ["reference_audio_url", "ref_audio_url", "reference_audio", "voice_sample_url", "voice_sample", "speaker_wav", "speaker_audio", "prompt_audio_url", "audio_url", "voice_url"],
    /(?:ref|reference|sample|clone|prompt|speaker)\w*_(?:audio|wav|voice)|(?:audio|voice)\w*_(?:ref|reference|sample|clone|prompt)|^voice_url$/i, isText, new Set(text ? [text] : []));
  const voice = byName(props, ["voice_id", "voice", "voice_name", "speaker"], /voice|speaker/i, isText, new Set([text, sample].filter((row): row is string => Boolean(row))));
  const voiceProp = voice ? props[voice] : undefined;
  const listed = voiceProp ? collectEnum(voiceProp).filter((v): v is string => typeof v === "string") : [];
  const examples = Array.isArray((voiceProp as { examples?: unknown } | undefined)?.examples) ? ((voiceProp as { examples: unknown[] }).examples.filter((v): v is string => typeof v === "string")) : [];
  const defaultVoice = typeof (voiceProp as { default?: unknown } | undefined)?.default === "string" && (voiceProp as { default: string }).default.trim() ? (voiceProp as { default: string }).default.trim() : null;
  const voices = listed.length ? listed : [...new Set([...examples, ...namedInDescription(describe(voiceProp)), ...(defaultVoice ? [defaultVoice] : [])])];
  const used = new Set([text, voice, sample].filter((row): row is string => Boolean(row)));
  const emotionField = Object.keys(props).find((name) => !used.has(name) && /emotion|mood|tone|style/i.test(name) && collectEnum(props[name]).length > 1);
  const instruction = byName(props, ["instructions", "instruction", "style_prompt", "voice_description", "description"], /instruct|style|direction/i, (prop) => isText(prop) && collectEnum(prop).length === 0, new Set([...used, ...(emotionField ? [emotionField] : [])]));
  const previous = byName(props, ["previous_text", "context", "previous"], /previous|context/i, isText, used);
  return {
    sample,
    text, voice, voices: voices.slice(0, 400), defaultVoice, voicesFixed: listed.length > 0,
    emotion: emotionField ? { field: emotionField, values: collectEnum(props[emotionField]).filter((v): v is string => typeof v === "string") } : null,
    speed: numberControl(props, /speed|rate|pace/i),
    pitch: numberControl(props, /pitch/i),
    instruction, previous,
    pause: pauseMark(text ? describe(props[text]) : ""),
  };
}

/** Plain words for how a line is said, grouped by the feeling a speech model may list under any of these names. */
const EMOTIONS: ReadonlyArray<{ names: readonly string[]; words: RegExp }> = [
  { names: ["happy", "cheerful", "joyful", "excited"], words: /\b(?:happy|cheer\w*|bright\w*|amus\w*|laugh\w*|delight\w*|upbeat|excit\w*|enthusias\w*|playful|grin\w*|smil\w*|energetic|breathless|buzzing|thrilled|warm\w*)\b/i },
  { names: ["surprised", "surprise", "amazed"], words: /\b(?:surpris\w*|astonish\w*|amaz\w*|disbelie\w*|stunned|wide-eyed)\b/i },
  { names: ["sad", "sorrowful"], words: /\b(?:sad\w*|sorrow\w*|mourn\w*|griev\w*|heavy|downcast|wistful|tearful)\b/i },
  { names: ["angry", "anger"], words: /\b(?:angr\w*|furious|sharp\w*|snapp\w*|bitter\w*|hard-edged|seeth\w*|irritat\w*)\b/i },
  { names: ["fearful", "fear", "afraid", "scared"], words: /\b(?:fear\w*|afraid|scared|nervous\w*|shak\w*|panick?\w*|tense|urgent whisper)\b/i },
  { names: ["disgusted", "disgust"], words: /\b(?:disgust\w*|revolted|sneer\w*)\b/i },
  { names: ["calm", "serene", "gentle", "soft"], words: /\b(?:calm\w*|soft\w*|gentl\w*|unhurried|soothing|hushed|low and (?:slow|even)|quiet\w*|measured)\b/i },
  { names: ["neutral", "flat", "plain"], words: /\b(?:neutral|flat|deadpan|plain|matter[- ]of[- ]fact|dry)\b/i },
];

const FAST = /\b(?:fast\w*|quick\w*|rapid\w*|rush\w*|breathless|hurr\w*|brisk\w*|barely pausing|racing|urgent\w*)\b/i;
const SLOW = /\b(?:slow\w*|unhurried|drawn out|measured|linger\w*|deliberate\w*|easy pace)\b/i;
const HIGHER = /\b(?:higher|rising pitch|high[- ]pitched)\b/i;
const LOWER = /\b(?:lower(?:ed)? (?:voice|pitch|register)|drops? (?:the|her|his|their) voice|low[- ]pitched)\b/i;

/** A step of a quarter of the room on that side of the model's own default, inside its own limits. */
function nudged(control: NumberControl, up: boolean): number | null {
  const start = control.default ?? (control.min !== null && control.max !== null ? (control.min + control.max) / 2 : null);
  const edge = up ? control.max : control.min;
  if (start === null || edge === null || edge === start) return null;
  const value = start + (edge - start) * 0.25;
  return control.integer ? Math.round(value) : Math.round(value * 100) / 100;
}

/** How long a pause written into the words lasts. Riff's own choice: a breath, not a limit of any model. */
export const LINE_PAUSE_SEC = 0.4;

/** The words with the model's own pause mark after an ellipsis or a dash that the line already holds. No word changes. */
export function withPauseMarks(text: string, pause: SpeechControls["pause"]): string {
  if (!pause) return text;
  return text.replace(/(\.\.\.|…|\s[—–]|\s-\s)(\s*)(?=\S)/g, (_all, mark: string, space: string) => `${mark}${pause(LINE_PAUSE_SEC)}${space}`);
}

/** How a line is said, and by what kind of voice, as the fields this model lists. Only fields its schema names are set. */
export function deliveryInput(controls: SpeechControls, how: { delivery?: string; voiceNote?: string; before?: string }): { [key: string]: Json } {
  const out: { [key: string]: Json } = {};
  const delivery = (how.delivery ?? "").trim();
  if (controls.emotion && delivery) {
    const values = new Map(controls.emotion.values.map((value) => [value.toLowerCase(), value]));
    for (const row of EMOTIONS) {
      if (!row.words.test(delivery)) continue;
      const hit = row.names.map((name) => values.get(name)).find(Boolean);
      if (hit) { out[controls.emotion.field] = hit; break; }
    }
  }
  if (controls.speed && delivery && FAST.test(delivery) !== SLOW.test(delivery)) {
    const value = nudged(controls.speed, FAST.test(delivery));
    if (value !== null) out[controls.speed.field] = value;
  }
  if (controls.pitch && delivery && HIGHER.test(delivery) !== LOWER.test(delivery)) {
    const value = nudged(controls.pitch, HIGHER.test(delivery));
    if (value !== null) out[controls.pitch.field] = value;
  }
  const said = [how.voiceNote, delivery].map((row) => (row ?? "").trim().replace(/[.\s]+$/, "")).filter(Boolean);
  if (controls.instruction && said.length) out[controls.instruction] = `${said.join(". ")}.`;
  if (controls.previous && how.before?.trim()) out[controls.previous] = how.before.trim();
  return out;
}

/** A voice a person can be given: its id for the model, and plain words on what it sounds like. */
export type VoiceChoice = { id: string; traits: string };

/**
 * A speech model family's own notes: a small named set of its voices for when its schema takes any name and lists none.
 * Each id was read from the family's published voice list. The schema's own list always comes first.
 */
const SPEECH_PLAYBOOKS: ReadonlyArray<{ match: RegExp; voices: readonly VoiceChoice[] }> = [
  {
    match: /speech-0\d/i,
    voices: [
      { id: "English_CalmWoman", traits: "woman, adult, calm, even" },
      { id: "English_ConfidentWoman", traits: "woman, adult, confident, bright" },
      { id: "English_PlayfulGirl", traits: "woman, young, playful, quick, energetic" },
      { id: "English_Graceful_Lady", traits: "woman, mature, graceful, warm" },
      { id: "English_Kind-heartedGirl", traits: "woman, young, kind, soft" },
      { id: "English_Wiselady", traits: "woman, older, wise, measured" },
      { id: "English_Trustworth_Man", traits: "man, adult, steady, trustworthy" },
      { id: "English_DecentYoungMan", traits: "man, young, friendly, light" },
      { id: "English_ManWithDeepVoice", traits: "man, adult, deep, low" },
      { id: "English_Jovialman", traits: "man, adult, jovial, energetic, warm" },
      { id: "English_PatientMan", traits: "man, older, patient, calm" },
      { id: "English_ReservedYoungMan", traits: "man, young, reserved, quiet" },
      { id: "English_FriendlyPerson", traits: "friendly, neutral, conversational" },
      { id: "English_CaptivatingStoryteller", traits: "narrator, storyteller, warm, measured" },
      { id: "English_Steadymentor", traits: "narrator, mentor, steady, clear" },
    ],
  },
];

/** A voice id as words: `English_CalmWoman` reads as "english calm woman". */
function idWords(id: string): string {
  return id.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_()-]+/g, " ").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * The voices on offer for a speech model: its schema's own, else its family's named set, else none (a name is typed).
 * `typed` says whether a name outside the list may be used.
 */
export function voiceChoices(schema: OpenApiSchema | null | undefined, modelId: string | null | undefined): { voices: VoiceChoice[]; typed: boolean; defaultVoice: string | null; takesVoice: boolean } {
  const controls = speechControls(schema);
  const own = controls.voices.map((id) => ({ id, traits: idWords(id) }));
  // Names a schema only gives as examples are not its list: where the family has a named set, that set comes first.
  const book = SPEECH_PLAYBOOKS.find((row) => modelId && row.match.test(modelId))?.voices ?? [];
  const named = controls.voicesFixed || !book.length ? own : [...book, ...own.filter((row) => !book.some((voice) => voice.id === row.id))];
  return { voices: controls.voice ? named : [], typed: Boolean(controls.voice) && !controls.voicesFixed, defaultVoice: controls.defaultVoice, takesVoice: Boolean(controls.voice) };
}

const WOMAN = /\b(?:woman|women|female|girl|lady|she|her|mother|mom|mum|wife|daughter|sister|aunt|grandmother|queen|actress|waitress)\b/i;
const MAN = /\b(?:man|men|male|boy|guy|gentleman|he|him|his|father|dad|husband|son|brother|uncle|grandfather|king|bloke)\b/i;
const YOUNG = /\b(?:young|teen\w*|twent\w*|girl|boy|student|kid|child|youth)\b/i;
const OLD = /\b(?:old|older|elder\w*|senior|grey[- ]haired|gray[- ]haired|white[- ]haired|sixt\w*|sevent\w*|eight\w*|grand(?:mother|father)|mature|wise)\b/i;

/** How well a voice suits a speaker: what its words share with theirs. A voice of the other sex scores far below. */
function suits(voice: VoiceChoice, who: { about: string; narrator?: boolean }): number {
  const traits = `${voice.traits} ${idWords(voice.id)}`;
  let score = 0;
  const [she, he] = [WOMAN.test(who.about), MAN.test(who.about)];
  if (she !== he) score += (she ? WOMAN : MAN).test(traits) ? 6 : (she ? MAN : WOMAN).test(traits) ? -12 : 0;
  if (YOUNG.test(who.about) !== OLD.test(who.about)) score += (YOUNG.test(who.about) ? YOUNG : OLD).test(traits) ? 2 : (YOUNG.test(who.about) ? OLD : YOUNG).test(traits) ? -2 : 0;
  if (/\bnarrat\w*|storytell\w*|announcer|anchor|mentor\b/i.test(traits)) score += who.narrator ? 8 : -3;
  const wanted = new Set((who.about.toLowerCase().match(/[a-z]{4,}/g) ?? []));
  for (const word of traits.match(/[a-z]{4,}/g) ?? []) if (wanted.has(word)) score += 1;
  return score;
}

export type VoiceAsk = { key: string; about: string; narrator?: boolean; voiceId?: string };

/**
 * A voice for every speaker. Someone who already has one keeps it. Each of the rest gets the voice on offer that suits
 * them best and that nobody else has; when there are more speakers than voices the extra ones are named in `shared`,
 * and when the model offers none they are named in `unset`, so nothing falls to a default without saying so.
 */
export function assignVoices(speakers: readonly VoiceAsk[], voices: readonly VoiceChoice[]): { voiceOf: Map<string, string>; shared: string[]; unset: string[] } {
  const voiceOf = new Map<string, string>();
  const taken = new Set<string>();
  for (const row of speakers) if (row.voiceId?.trim()) { voiceOf.set(row.key, row.voiceId.trim()); taken.add(row.voiceId.trim()); }
  const shared: string[] = [], unset: string[] = [];
  for (const row of speakers) {
    if (voiceOf.has(row.key)) continue;
    if (!voices.length) { unset.push(row.key); continue; }
    const free = voices.filter((voice) => !taken.has(voice.id));
    const pool = free.length ? free : voices;
    if (!free.length) shared.push(row.key);
    const best = pool.reduce((top, voice) => (suits(voice, row) > suits(top, row) ? voice : top));
    voiceOf.set(row.key, best.id);
    taken.add(best.id);
  }
  return { voiceOf, shared, unset };
}

/** A breath before a line and after it, inside its shot. Riff's own choice, not a limit of any model. */
export const LINE_BREATH_MS = 350;
/** The gap between two lines in one shot. */
export const LINE_GAP_MS = 150;

/**
 * Where a shot's speech starts inside its clip: after a breath when the clip has room for one either side, else centred,
 * never before the clip starts.
 */
export function lineStartMs(clipMs: number, speechMs: number): number {
  if (!(clipMs > 0) || !(speechMs > 0)) return 0;
  const spare = clipMs - speechMs;
  return spare >= LINE_BREATH_MS * 2 ? LINE_BREATH_MS : Math.max(0, Math.round(spare / 2));
}

/** What a shot keeps when it is made after its voices: the speech, the gaps between lines and a breath either side. */
export function voicedMs(voiceMs: readonly number[]): number {
  const speech = voiceMs.reduce((sum, ms) => sum + ms, 0) + LINE_GAP_MS * Math.max(0, voiceMs.length - 1);
  return speech > 0 ? speech + LINE_BREATH_MS * 2 : 0;
}

/** The length such a shot is made at: what it keeps, in whole seconds. The cut trims the rest (`voicedMs`). */
export function voicedSeconds(voiceMs: readonly number[]): number {
  return Math.ceil(voicedMs(voiceMs) / 1000);
}

const CLAUSE_END = /[,;:—–、，；：]$/;
/**
 * A long line in parts that can each be said in `maxSec`: split at sentence ends first, then at clause ends (a comma, a
 * semicolon, a dash, or before "and", "but", "because", "so", "which"), never in the middle of a clause. A clause that
 * is too long on its own stays whole: a shot that runs long is better than a thought cut in two.
 */
export function speakableParts(line: string, fits: (text: string) => boolean): string[] {
  const text = line.trim().replace(/\s+/g, " ");
  if (!text || fits(text)) return text ? [text] : [];
  const sentences = text.match(/[^.!?…。！？]+(?:[.!?…。！？]+["”'」』]?|$)/g)?.map((row) => row.trim()).filter(Boolean) ?? [text];
  const units = sentences.flatMap((sentence) => (fits(sentence) ? [sentence] : clauses(sentence)));
  const parts: string[] = [];
  for (const unit of units) {
    const last = parts[parts.length - 1];
    if (last !== undefined && fits(joinSpoken(last, unit))) parts[parts.length - 1] = joinSpoken(last, unit);
    else parts.push(unit);
  }
  return parts;
}

function clauses(sentence: string): string[] {
  const out: string[] = [];
  let current = "";
  for (const word of sentence.split(" ").flatMap((token) => token.split(/(?<=[、，；：])/))) {
    const joins = /^(?:and|but|because|so|which|while|although|then)$/i.test(word) && current.split(" ").length >= 4;
    if (joins) { out.push(current); current = word; continue; }
    current = current ? `${current} ${word}` : word;
    if (CLAUSE_END.test(word)) { out.push(current); current = ""; }
  }
  if (current) out.push(current);
  return out.map((row) => row.trim()).filter(Boolean);
}
