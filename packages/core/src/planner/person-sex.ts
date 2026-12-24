import { notAPerson } from "../blocking/body-plan.js";
import { readForName } from "./everyday-names.js";
/**
 * A person in the cast always says whether they read as a woman, a man or neither. A look line with no such word
 * ("50s, fair skin, short grey hair, utility jacket") is drawn however the picture model guesses, and it guessed a man
 * for someone every shot calls "she". The planner is told to state it; this module checks it when a plan is made,
 * repairs a look that leaves it out from how the shots speak of the person, and makes the pronouns agree.
 */
export type Sex = "woman" | "man" | "neutral";

const WOMAN = /\b(?:woman|women|female|girl|lady|mother|mum|mom|grandmother|grandma|sister|daughter|wife|aunt|actress|waitress|queen|she|her)\b/i;
const MAN = /\b(?:man|men|male|boy|guy|gentleman|father|dad|grandfather|grandpa|brother|son|husband|uncle|actor|waiter|king|he|him|his)\b/i;
const NEUTRAL = /\b(?:non-?binary|androgynous|person|adult|child|kid|teenager|figure)\b/i;
const CHILD = /\b(?:child|kid|girl|boy|toddler|\d-year-old|1[0-5]-year-old|pre-?teen)\b/i;

/** Someone spoken of by what they are and not by name: "an old man", "her sister". */
const ROLE = {
  woman: /\b(?:woman|women|girls?|lady|ladies|mother|mum|mom|grandmother|grandma|sisters?|daughters?|wife|aunt|actress|waitress|queen)\b/i,
  man: /\b(?:man|men|boys?|guys?|gentleman|gentlemen|father|dad|grandfather|grandpa|brothers?|sons?|husband|uncle|actor|waiter|king)\b/i,
} as const;

/** What a look line says the person reads as, or null when it leaves it out. */
export function statedSex(look: string): Sex | null {
  const woman = WOMAN.test(look), man = MAN.test(look);
  if (woman !== man) return woman ? "woman" : "man";
  return !woman && NEUTRAL.test(look) ? "neutral" : null;
}

/** Text with spoken lines taken out: what people say is theirs, and says nothing about who a shot shows. */
const unspoken = (text: string) => text.replace(/"[^"]*"|“[^”]*”/g, (said) => " ".repeat(said.length));

const SHE = /\b(?:she|her|hers|herself)\b/gi;
const HE = /\b(?:he|him|his|himself)\b/gi;

/** Whether a shot's words speak of this person and no one else in the cast, so its pronouns are theirs. */
function onlyOf(prompt: string, name: string, others: readonly string[]): boolean {
  const has = (who: string) => new RegExp(`\\b${who.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(readForName(prompt, who, [name, ...others]));
  return has(name) && !others.some((other) => other.toLowerCase() !== name.toLowerCase() && has(other));
}

/** What the shots call a person, from the shots that show only them. Null when they say neither or both equally. */
export function sexInShots(name: string, others: readonly string[], prompts: readonly string[]): Sex | null {
  let she = 0, he = 0;
  for (const prompt of prompts) {
    if (!onlyOf(prompt, name, others)) continue;
    const words = unspoken(prompt);
    she += words.match(SHE)?.length ?? 0;
    he += words.match(HE)?.length ?? 0;
  }
  return she === he ? null : she > he ? "woman" : "man";
}

/** The word a look line opens with for someone it did not place. */
export function sexWord(sex: Sex, look: string): string {
  const child = CHILD.test(look);
  return sex === "woman" ? (child ? "girl" : "woman") : sex === "man" ? (child ? "boy" : "man") : "person";
}

/** A look line that states what the person reads as: unchanged when it already does, else the word goes first. */
export function withStatedSex(look: string, sex: Sex): string {
  if (statedSex(look)) return look;
  const rest = look.trim().replace(/^[,;\s]+/, "");
  return rest ? `${sexWord(sex, look)}, ${rest}` : sexWord(sex, look);
}

const keepCase = (from: string, to: string) => (from[0] === from[0]!.toUpperCase() ? to[0]!.toUpperCase() + to.slice(1) : to);
/** Words after "her" that mean "her" was an object ("saw her at the door"), not a possessive ("her bag"). */
const NOT_OWNED = /^(?:to|as|and|or|in|on|at|with|from|while|then|before|after|by|for|into|onto|over|under|up|down|out|off|away|back|but|when|where|who|that|a|an|the|is|was|until|through|across)$/i;

/** A shot's words with every pronoun for its one person agreeing with what their look says. Spoken lines are not touched. */
export function agreePronouns(prompt: string, sex: Sex): string {
  if (sex === "neutral") return prompt;
  const spoken: string[] = [];
  const held = prompt.replace(/"[^"]*"|“[^”]*”/g, (said) => { spoken.push(said); return `\u0000${spoken.length - 1}\u0000`; });
  const fixed = sex === "woman"
    ? held.replace(/\bhimself\b/gi, (w) => keepCase(w, "herself")).replace(/\bhe\b/gi, (w) => keepCase(w, "she")).replace(/\b(?:him|his)\b/gi, (w) => keepCase(w, "her"))
    : held.replace(/\bherself\b/gi, (w) => keepCase(w, "himself")).replace(/\bshe\b/gi, (w) => keepCase(w, "he")).replace(/\bhers\b/gi, (w) => keepCase(w, "his"))
        .replace(/\bher\b(?:(\s+)([A-Za-z'-]+))?/gi, (all, gap: string | undefined, next: string | undefined) => `${keepCase(all, next && !NOT_OWNED.test(next) ? "his" : "him")}${gap ?? ""}${next ?? ""}`);
  return fixed.replace(/\u0000(\d+)\u0000/g, (_all, i: string) => spoken[Number(i)]!);
}

/** Whether "she" (or "he") could stand for this person: their look says so, or they are a person whose look does not say. */
function couldBe(look: string, sex: Sex): boolean {
  const stated = statedSex(look);
  return stated === sex || (stated === null && !notAPerson({ kind: "person", name: "", description: look }));
}

/**
 * One action line (a beat) with its pronouns agreeing with its subject, the first person it names, when nobody else could
 * own them. A planner wrote "Grim rolls out of her landing" for a dog-man; a clip model given the wrong pronoun has a second
 * person to account for. `people` is everyone the shot shows and `words` its description: "Maya keeps watching him as he
 * turns" speaks of the man beside her, and made to agree with Maya it said the opposite.
 */
export function agreeBeatPronouns(beat: string, people: ReadonlyArray<{ name: string; look: string }>, words = ""): string {
  const at = (name: string) => readForName(unspoken(beat), name, people.map((row) => row.name)).search(new RegExp(`\\b${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i"));
  const subject = people.filter((row) => row.name.trim() && at(row.name) >= 0).sort((a, b) => at(a.name) - at(b.name))[0];
  const sex = subject ? statedSex(subject.look) : null;
  if (!subject || !sex || sex === "neutral" || !pronounsDisagree(beat, sex)) return beat;
  const other = sex === "woman" ? "man" : "woman";
  if (people.some((row) => row !== subject && couldBe(row.look, other)) || ROLE[other].test(unspoken(`${words} ${beat}`))) return beat;
  return agreePronouns(beat, sex);
}

/** Whether a shot's pronouns for its one person disagree with what their look says. */
export function pronounsDisagree(prompt: string, sex: Sex): boolean {
  if (sex === "neutral") return false;
  const words = unspoken(prompt);
  return (words.match(sex === "woman" ? HE : SHE)?.length ?? 0) > 0;
}

export type SettledPeople<P, S> = { people: P[]; shots: S[]; /** Whose look had the word added. */ stated: string[]; /** Shots (from 1) whose pronouns were made to agree. */ agreed: number[] };

/**
 * The plan-time check and repair. Every person's look states what they read as: a look that leaves it out takes it from
 * how the shots that show only them speak of them, and with no such evidence says "person", an explicit neutral, never a
 * guess from the name. Then each shot that shows one person alone uses the pronouns their look calls for, unless its cast or
 * its words have someone else who could own them. `fixed` people (someone the person added, or who has a picture) keep their
 * words: only people the plan wrote are repaired.
 */
export function settlePeople<P extends { name: string; look: string; fixed?: boolean }, S extends { prompt: string; cast?: string[] }>(people: readonly P[], shots: readonly S[]): SettledPeople<P, S> {
  const names = people.map((row) => row.name);
  const prompts = shots.map((shot) => shot.prompt);
  const stated: string[] = [];
  const settled = people.map((person) => {
    // A robot, a wolf or a dog-man is not a woman, a man or a person: its look already says what it is.
    if (person.fixed || statedSex(person.look) || notAPerson({ kind: "person", name: "", description: person.look })) return person;
    stated.push(person.name);
    return { ...person, look: withStatedSex(person.look, sexInShots(person.name, names, prompts) ?? "neutral") };
  });
  const agreed: number[] = [];
  const out = shots.map((shot, i) => {
    const alone = settled.filter((person) => onlyOf(shot.prompt, person.name, names));
    const sex = alone.length === 1 ? statedSex(alone[0]!.look) : null;
    if (!sex || !pronounsDisagree(shot.prompt, sex)) return shot;
    const other = sex === "woman" ? "man" : "woman";
    const listed = settled.filter((person) => person !== alone[0] && shot.cast?.some((name) => name.trim().toLowerCase() === person.name.trim().toLowerCase()));
    if (listed.some((person) => couldBe(person.look, other)) || ROLE[other].test(unspoken(shot.prompt))) return shot;
    agreed.push(i + 1);
    return { ...shot, prompt: agreePronouns(shot.prompt, sex) };
  });
  return { people: settled, shots: out, stated, agreed };
}

/** What the planner is told, so a look is written right the first time. */
export const SEX_RULE = "Start each look with what the person reads as (woman, man, girl, boy, or person when neither), and use the matching pronouns for them in every shot. A character who is not a person (a robot, an animal, a living object) starts with the word creature, then what it is and how its body is built (stands upright, on four legs, floats), never with woman, man or person.";
