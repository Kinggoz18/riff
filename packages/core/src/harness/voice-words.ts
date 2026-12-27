import { notAPerson } from "../blocking/body-plan.js";
import { clipText } from "../planner/clip.js";
import { samePerson } from "../planner/people.js";
import type { ProjectMemory } from "./memory.js";
import { writtenLanguage } from "./spoken.js";

/**
 * When the video model makes the speech, nothing but words tells it whose voice it is. So each speaker has one short
 * description of how they sound, the same on every line and in every shot: the cast's own voice words, else one Riff
 * picks once and saves on the cast.
 */

/** How a voice sounds, in two plain words. Enough to tell speakers apart; none says who the person is. */
export const VOICE_TIMBRES = ["warm, low", "clear, bright", "soft, even", "dry, steady", "husky, relaxed", "light, quick", "deep, calm", "crisp, lively"] as const;

const NARRATOR = /^(?:narrator|voice ?over|vo)$/i;
/** Somebody small, by what they are called or are: "a little one", "girl, 9". What they carry says nothing of them: "a woman with a child's drawing". */
const CHILD = /\b(?:child|kid|girl|boy|toddler|infant|baby|little (?:one|brother|sister))\b(?!-)/i;
/** Whoever these say it of is grown: "a girl in her twenties", "the delivery boy". */
const GROWN = /\b(?:teens|twenties|thirties|forties|fifties|sixties|seventies|eighties|nineties|(?:delivery|pool|bell|cabin|office|shop|stable|show|call|cover|bus|bar) ?(?:boy|girl))\b/i;
const whatTheyAre = (description = "") => description.split(/[,:;.(]|\s(?:with|in|on|of|who|whose|holding|carrying|wearing|and)\s/i)[0]!;
const WOMAN = /\b(?:woman|women|female|girl|lady|she|her|mother|mum|mom|sister|daughter|wife|grandmother|aunt|actress)\b/i;
const MAN = /\b(?:man|men|male|boy|guy|he|his|him|father|dad|brother|son|husband|grandfather|uncle)\b/i;

/** The cast member who says a line: the plan's rule for names, and the character name on the person's picture. */
const speaks = (item: ProjectMemory["cast"][number], who: string) => item.kind !== "product" && (samePerson(item.name, who) || item.references.some((ref) => Boolean(ref.character) && samePerson(ref.character!, who)));

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text.trim().toLowerCase()) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * One description for a speaker with none written: a timbre no other speaker has yet, and whose voice it is when their
 * own description says. The same name always gets the same words. `lines` are what they say: the accent follows their language.
 */
export function pickVoiceWords(who: { name: string; description?: string }, taken: readonly string[] = [], lines: readonly string[] = []): string {
  const about = `${who.name} ${who.description ?? ""}`;
  // A voice the description itself gives ("flat, metallic voice") is theirs: no timbre is drawn over it.
  const written = /(?:^|[.;:]\s*|\b(?:with|in|has|speaks in|speaks with)\s+)(?:an?\s+)?((?:[a-z-]+,?\s+(?:and\s+)?){1,4})voice\b/i.exec(who.description ?? "")?.[1]?.trim().replace(/,$/, "").toLowerCase();
  const being = notAPerson({ kind: "person", name: who.name, description: who.description });
  if (written) return [`a ${written} voice`, being ? "" : voiceAge(who), voiceAccent(about, lines), `${VOICE_PACES[hash(`${who.name} pace`) % VOICE_PACES.length]!} pace`].filter(Boolean).join(", ");
  const age = voiceAge(who), small = age === "child";
  const whose = WOMAN.test(about) ? (small ? "girl's " : "woman's ") : MAN.test(about) ? (small ? "boy's " : "man's ") : "";
  const start = hash(who.name) % VOICE_TIMBRES.length;
  const free = VOICE_TIMBRES.map((_t, i) => VOICE_TIMBRES[(start + i) % VOICE_TIMBRES.length]!).find((timbre) => !taken.some((words) => words.toLowerCase().includes(timbre)));
  // Pitch and texture, whose voice, age, accent, pace: enough for a model with no voice input to hold one voice.
  return [`a ${free ?? VOICE_TIMBRES[start]!} ${whose}voice`, being && !small ? "" : age, voiceAccent(about, lines), `${VOICE_PACES[hash(`${who.name} pace`) % VOICE_PACES.length]!} pace`].filter(Boolean).join(", ");
}

/** How fast someone speaks, in one word. */
export const VOICE_PACES = ["unhurried", "even", "brisk"] as const;
const DRAWN_PACE = new RegExp(`, (?:${VOICE_PACES.join("|")}) pace$`);
/** The same words without a pace Riff drew: where a kind of film has its own way of talking, "unhurried" fights every line of it. */
export const withoutPace = (words: string): string => words.replace(DRAWN_PACE, "");
/** The accent a voice is given when nothing written about the person names one and their lines are in Latin letters. Named so the choice is in one place; the person can change the words on the cast. */
export const VOICE_ACCENT_FALLBACK = "General American accent";

/**
 * The accent for lines nobody gave one for. A line in another language said with an American accent is two orders at once, so
 * it gets a native speaker of its own language, or no accent where its letters do not say which language it is.
 */
function accentOf(lines: readonly string[]): string {
  const language = writtenLanguage(lines.join(" "));
  return language === null ? VOICE_ACCENT_FALLBACK : language === "other" ? "" : `native ${language} speaker`;
}

/** Words Riff picked, with the accent it chose: `a deep, calm voice, adult, General American accent, even pace`. */
const PICKED = new RegExp(`^(an? [^.;]+ voice(?:, [^,]+)?), (?:${VOICE_ACCENT_FALLBACK}|native \\w+ speaker), ((?:${VOICE_PACES.join("|")}) pace)$`);

function voiceAccent(about: string, lines: readonly string[]): string {
  const said = /\b([A-Z][a-z]+(?:[ -][A-Z][a-z]+)?|[a-z]+) accent\b/.exec(about);
  return said && !/^(?:an?|the|with|strong|slight|thick|light|heavy|soft)$/i.test(said[1]!) ? `${said[1]} accent` : accentOf(lines);
}

function voiceAge(who: { name: string; description?: string }): string {
  const about = `${who.name} ${who.description ?? ""}`;
  const decade = /\b(?:(early|mid|late)[ -])?(\d0)s\b/i.exec(about);
  if (decade) return `${decade[1] ? `${decade[1].toLowerCase()} ` : ""}${decade[2]}s`;
  const years = /\b(\d{1,2})[- ]years?[- ]old\b/i.exec(about) ?? /\b(?:aged?|girl,|boy,|child,|kid,|woman,|man,|person,) (\d{1,2})\b/i.exec(about);
  if (years) return Number(years[1]) < 13 ? "child" : Number(years[1]) < 20 ? "young adult" : `${Math.floor(Number(years[1]) / 10) * 10}s`;
  if (/\bteen\w*\b/i.test(about)) return "young adult";
  if (!GROWN.test(about) && (CHILD.test(who.name) || CHILD.test(whatTheyAre(who.description)))) return "child";
  if (/\b(?:young|youth\w*)\b/i.test(about)) return "young adult";
  if (/\b(?:elderly|old|aged|grandm\w*|grandf\w*|senior)\b/i.test(about)) return "older adult";
  if (/\bmiddle[- ]aged\b/i.test(about)) return "middle-aged";
  return "adult";
}

/**
 * The voice words a speaker's lines carry: what is saved on the cast, else the pick for that name. A narrator has one too.
 * One person can speak English in one film and Japanese in the next, so an accent Riff chose follows `lines`; one a person
 * or the plan wrote stays. Somebody nobody cast, whose note on the line says what voice it is said in (`how`), has that voice and
 * no other: a baby's "a tiny, high voice" was sent beside a voice drawn by lot, a grown man's.
 */
export function voiceWordsFor(memory: ProjectMemory | null | undefined, who: string, lines: readonly string[] = [], how = ""): string {
  const name = who.trim();
  if (!name) return "";
  if (NARRATOR.test(name)) return pickVoiceWords({ name: "narrator" }, [], lines);
  const person = memory?.cast.find((item) => speaks(item, name));
  const saved = person?.voice?.trim().replace(/[.\s]+$/, "");
  if (saved) return lines.length ? saved.replace(PICKED, (_all, voice: string, pace: string) => [voice, accentOf(lines), pace].filter(Boolean).join(", ")) : saved;
  if (SAYS_A_VOICE.test(how)) return "";
  return pickVoiceWords({ name: person?.name ?? name, description: person?.description }, [], lines);
}

/** As much as a plan writes of one voice. */
const VOICE_WORDS_MAX = 120;
/** A voice and nothing else: "a soft, high and perfectly polite voice", never "a heavy coat and a deep voice". */
const A_VOICE = String.raw`(?=an? (?:(?!an?\b|the\b)[\p{L}'’-]+,? ){0,9}?voice\b)`;
const SAYS_A_VOICE = new RegExp(String.raw`(?:^|[,;]\s*|\bin )${A_VOICE}`, "iu");
/** "FRIDA has a soft, high voice, unhurried", "Tom's voice is low and dry", "MARA: a warm voice, sixties". Nothing anybody says is one. */
const SOUNDS_LIKE = new RegExp(String.raw`^\s*(?:[-*•]\s*)?(\p{Lu}[\p{L}\p{N} .'’-]{0,40}?)(?:['’]s voice (?:is|sounds)\s+|\s+(?:has|speaks (?:in|with))\s+${A_VOICE}|\s*[:–-]\s+${A_VOICE})([^"“”]+)$`, "u");

/** "IVO is an old fisherman": whoever a sentence of a script's note is about, for the ones after it that say only "his voice". */
const ABOUT = /^\s*(?:[-*•]\s*)?(?:The |An? )?(\p{Lu}[\p{L}\p{N}.'’-]*(?: \p{Lu}[\p{L}\p{N}.'’-]*){0,2}) (?:is|was|has|wears|looks|comes)\b/u;
const THEIR_VOICE = /^\s*(?:His|Her|Its|Their) voice (?:is|sounds) ([^"“”]+)$/u;
/** Where such a sentence goes on to something else: "a low, dry croak, and he tells the story". */
const GOES_ON = /,? (?:and|but|as|when|while|because) (?:he|she|it|they|his|her|its|their|nobody|everybody)\b.*$/iu;

/** "Low, warm and slow", as it stands after "his voice is". Beside a name and nothing more it reads as how they look, so it is told as a voice. */
const NO_SOUND = /^(?:gone|back|lost|everything|nothing|enough|silent|heard|there|here|his|hers|theirs|mine|yours)$/i;
const ONLY_QUALITIES = /^(?!an? )\p{L}[\p{L}-]*(?:(?:, and |, but |, | and | but | )\p{L}[\p{L}-]*){0,5}$/iu;
const JOINED_ON = /\b(?:an?|like|as|of|in|with|without|from|to|than|then|when|for|at|on|by|that|which|his|her|their|the|almost|nearly|barely|hardly|always|never|suddenly|sometimes|not|no)\b/i;
const asVoice = (said: string) => (ONLY_QUALITIES.test(said) && !JOINED_ON.test(said) && !/\bvoice\b/i.test(said) ? `${/^[aeiou]/i.test(said) ? "an" : "a"} ${said} voice` : said);

/**
 * How a script says its people sound, in the writer's own words, a line or a sentence to each. The planner is asked for the voice
 * of whoever it invents; somebody who came with pictures of their own was given one Riff drew by lot, whatever the script said.
 */
export function writtenVoices(note: string): Array<{ who: string; voice: string }> {
  // Runs of spaces are made one first, line by line, so a note padded with them is read at once.
  return note.split("\n").flatMap((line) => {
    // "His voice" is somebody's only while the line has told of one person: after a daughter, a husband or a city it could be anybody's.
    let about = "";
    const told = new Set<string>();
    return line.replace(/\s+/g, " ").split(/(?<=[.!?]) /).flatMap((row) => {
      const found = SOUNDS_LIKE.exec(row), theirs = found ? null : THEIR_VOICE.exec(row);
      const named = found?.[1] ?? ABOUT.exec(row)?.[1];
      if (named) told.add((about = named).toLowerCase());
      const said = found?.[2] ?? (told.size === 1 ? theirs?.[1]?.replace(GOES_ON, "") : undefined);
      return said && !NO_SOUND.test(said.replace(/[,;.\s]+$/, "")) ? [{ who: about.trim(), voice: asVoice(clipText(said.trim(), VOICE_WORDS_MAX).replace(/[,;.\s]+$/, "")) }] : [];
    });
  });
}

/** Whether these words are ones Riff drew, which the writer's own replace. */
const drawnByRiff = (voice: string) => VOICE_TIMBRES.some((timbre) => voice.startsWith(`a ${timbre} `)) && DRAWN_PACE.test(voice);

/**
 * The memory with voice words saved for every speaker who has none, so they stay the same when another speaker joins: what the
 * script says of them (`written`), else a pick. Words the person or the plan wrote are never replaced. Returns the same memory
 * when nothing was added. `said` is the film's lines, so each voice is saved in the language it speaks.
 */
export function withVoiceWords(memory: ProjectMemory, speakers: readonly string[], said: ReadonlyArray<{ who: string; line: string }> = [], written: ReadonlyArray<{ who: string; voice: string }> = []): ProjectMemory {
  const taken = memory.cast.flatMap((item) => (item.voice?.trim() ? [item.voice] : []));
  let changed = false;
  const cast = memory.cast.map((item) => {
    const own = written.find((row) => speaks(item, row.who))?.voice;
    if (own && own !== item.voice && (!item.voice?.trim() || drawnByRiff(item.voice))) { taken.push(own); changed = true; return { ...item, voice: own }; }
    if (item.voice?.trim() || !speakers.some((who) => speaks(item, who))) return item;
    const voice = pickVoiceWords({ name: item.name, description: item.description }, taken, said.filter((row) => speaks(item, row.who)).map((row) => row.line));
    taken.push(voice);
    changed = true;
    return { ...item, voice };
  });
  return changed ? { ...memory, cast, revision: memory.revision + 1 } : memory;
}
