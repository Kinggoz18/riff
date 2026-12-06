import { notAPerson } from "../blocking/body-plan.js";
import { samePerson } from "../planner/people.js";
import type { ProjectMemory } from "./memory.js";

/**
 * When the video model makes the speech, nothing but words tells it whose voice it is. So each speaker has one short
 * description of how they sound, the same on every line and in every shot: the cast's own voice words, else one Riff
 * picks once and saves on the cast.
 */

/** How a voice sounds, in two plain words. Enough to tell speakers apart; none says who the person is. */
export const VOICE_TIMBRES = ["warm, low", "clear, bright", "soft, even", "dry, steady", "husky, relaxed", "light, quick", "deep, calm", "crisp, lively"] as const;

const NARRATOR = /^(?:narrator|voice ?over|vo)$/i;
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
 * own description says. The same name always gets the same words.
 */
export function pickVoiceWords(who: { name: string; description?: string }, taken: readonly string[] = []): string {
  const about = `${who.name} ${who.description ?? ""}`;
  // A voice the description itself gives ("flat, metallic voice") is theirs: no timbre is drawn over it.
  const written = /(?:^|[.;:]\s*|\b(?:with|in|has|speaks in|speaks with)\s+)(?:an?\s+)?((?:[a-z-]+,?\s+(?:and\s+)?){1,4})voice\b/i.exec(who.description ?? "")?.[1]?.trim().replace(/,$/, "").toLowerCase();
  const being = notAPerson({ kind: "person", name: who.name, description: who.description });
  if (written) return [`a ${written} voice`, being ? "" : voiceAge(about), voiceAccent(about), `${VOICE_PACES[hash(`${who.name} pace`) % VOICE_PACES.length]!} pace`].filter(Boolean).join(", ");
  const whose = WOMAN.test(about) ? "woman's " : MAN.test(about) ? "man's " : "";
  const start = hash(who.name) % VOICE_TIMBRES.length;
  const free = VOICE_TIMBRES.map((_t, i) => VOICE_TIMBRES[(start + i) % VOICE_TIMBRES.length]!).find((timbre) => !taken.some((words) => words.toLowerCase().includes(timbre)));
  // Pitch and texture, whose voice, age, accent, pace: enough for a model with no voice input to hold one voice.
  return [`a ${free ?? VOICE_TIMBRES[start]!} ${whose}voice`, being ? "" : voiceAge(about), voiceAccent(about), `${VOICE_PACES[hash(`${who.name} pace`) % VOICE_PACES.length]!} pace`].filter(Boolean).join(", ");
}

/** How fast someone speaks, in one word. */
export const VOICE_PACES = ["unhurried", "even", "brisk"] as const;
/** The accent a voice is given when nothing written about the person names one. Named so the choice is in one place; the person can change the words on the cast. */
export const VOICE_ACCENT_FALLBACK = "General American accent";

function voiceAccent(about: string): string {
  const said = /\b([A-Z][a-z]+(?:[ -][A-Z][a-z]+)?|[a-z]+) accent\b/.exec(about);
  return said && !/^(?:an?|the|with|strong|slight|thick|light|heavy|soft)$/i.test(said[1]!) ? `${said[1]} accent` : VOICE_ACCENT_FALLBACK;
}

function voiceAge(about: string): string {
  const decade = /\b(?:(early|mid|late)[ -])?(\d0)s\b/i.exec(about);
  if (decade) return `${decade[1] ? `${decade[1].toLowerCase()} ` : ""}${decade[2]}s`;
  const years = /\b(\d{1,2})[- ]years?[- ]old\b/i.exec(about);
  if (years) return `${Math.floor(Number(years[1]) / 10) * 10}s`;
  if (/\b(?:teen\w*|young|youth\w*)\b/i.test(about)) return "young adult";
  if (/\b(?:elderly|old|aged|grandm\w*|grandf\w*|senior)\b/i.test(about)) return "older adult";
  if (/\bmiddle[- ]aged\b/i.test(about)) return "middle-aged";
  return "adult";
}

/** The voice words a speaker's lines carry: what is saved on the cast, else the pick for that name. A narrator has one too. */
export function voiceWordsFor(memory: ProjectMemory | null | undefined, who: string): string {
  const name = who.trim();
  if (!name) return "";
  if (NARRATOR.test(name)) return pickVoiceWords({ name: "narrator" });
  const person = memory?.cast.find((item) => speaks(item, name));
  const saved = person?.voice?.trim().replace(/[.\s]+$/, "");
  return saved || pickVoiceWords({ name: person?.name ?? name, description: person?.description });
}

/**
 * The memory with voice words saved for every speaker who has none, so they stay the same when another speaker joins.
 * Words the person or the plan wrote are never replaced. Returns the same memory when nothing was added.
 */
export function withVoiceWords(memory: ProjectMemory, speakers: readonly string[]): ProjectMemory {
  const taken = memory.cast.flatMap((item) => (item.voice?.trim() ? [item.voice] : []));
  let changed = false;
  const cast = memory.cast.map((item) => {
    if (item.voice?.trim() || !speakers.some((who) => speaks(item, who))) return item;
    const voice = pickVoiceWords({ name: item.name, description: item.description }, taken);
    taken.push(voice);
    changed = true;
    return { ...item, voice };
  });
  return changed ? { ...memory, cast, revision: memory.revision + 1 } : memory;
}
