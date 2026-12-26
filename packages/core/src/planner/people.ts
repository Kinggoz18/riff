import type { PlannedShot } from "./parse.js";
import { pieceText, setPiece, settleBeats, wordPieces } from "./words.js";

/**
 * One person, one name; and a person with a picture looks like it.
 *
 * A person reaches a plan under several names: the project cast's name, the name of the picture attached for them, the
 * character name on that picture, the picture's place in the request ("Image 1"), and the planner's own spelling
 * ("Presenter" for "The presenter"). Everything that reads a saved plan compares names: the cast list that attaches pictures,
 * the voices and the lip sync, the picture rules, the coherence and direction checks. So a plan says each person by one
 * name, the project cast's, and this file is the one place that decides which.
 *
 * A person the user gave a picture (an upload, a Library picture, an avatar) looks exactly like it. A plan never dresses or
 * restyles them in its own words unless the person's brief asks for a change: the picture model and the video model would
 * otherwise be sent two looks at once.
 */

export type PlanPerson = { name: string; aliases?: readonly string[]; pictured?: boolean };
export type Person = { name: string; aliases: string[]; pictured: boolean };

/** The key two spellings of one person share: case, spacing, a leading @ and a leading article do not matter. */
export function personKey(name: string): string {
  // A picture's handle is spelled many ways ("Image 1", "@image1", "image_1"): all are one key.
  return name.trim().replace(/^@/, "").replace(/\s+/g, " ").toLowerCase().replace(/^(?:the|a|an) /, "").replace(/^image[ _]?(\d+)$/, "image $1");
}

/** Whether two spellings name the same person. */
export const samePerson = (a: string, b: string) => personKey(a) === personKey(b);

/** A picture's place in a request ("Image 2"): a handle for a model, never a person's name. */
const SLOT_WORD = /(?<![\p{L}\d])@?image[ _]?\d+(?![\p{L}\d])/giu;

export type People = {
  readonly list: readonly Person[];
  /** The one name for any name the plan may use for someone, or null for a name nobody has. */
  resolve(name: string): string | null;
  /** Whether this name is a person the user gave a picture. */
  isPictured(name: string): boolean;
};

/**
 * Everyone a plan knows, by every name it may use. The first row to claim a name owns it, so pass the project cast first:
 * its names are the ones saved. Rows that share any name are one person.
 */
export function peopleOf(rows: readonly PlanPerson[]): People {
  const list: Person[] = [];
  const byKey = new Map<string, Person>();
  for (const row of rows) {
    const name = row.name.trim();
    if (!name) continue;
    const spellings = [name, ...(row.aliases ?? [])].map((alias) => alias.trim()).filter(Boolean);
    const found = spellings.map((alias) => byKey.get(personKey(alias))).find(Boolean);
    const person = found ?? { name, aliases: [], pictured: false };
    if (!found) list.push(person);
    person.pictured ||= row.pictured === true;
    for (const alias of spellings) {
      const key = personKey(alias);
      if (!byKey.has(key)) byKey.set(key, person);
      if (!person.aliases.some((row) => personKey(row) === key)) person.aliases.push(alias);
    }
  }
  return {
    list,
    resolve: (name) => byKey.get(personKey(name))?.name ?? null,
    isPictured: (name) => byKey.get(personKey(name))?.pictured === true,
  };
}

/** A picture's handle in the words becomes the person it shows. Other names stay as written: they already match. */
export function sayNames(text: string, people: People): string {
  return text.replace(SLOT_WORD, (handle) => people.resolve(handle) ?? handle);
}

/**
 * Every person a shot names, by their one name: its cast, who says each line, and any picture handle in its words.
 * A name nobody has is left as it is (the direction pass decides whether it is a new person). Nothing else changes.
 * A pasted script's words are the writer's (`keepWords`): "cut to Image 2" there means that picture, so only the fields
 * Riff reads (the cast and who speaks) are named.
 */
export function namedOnce<T extends PlannedShot>(shots: readonly T[], people: People, opts: { keepWords?: boolean } = {}): T[] {
  return shots.map((shot) => {
    const next = { ...shot };
    if (shot.cast) {
      const cast: string[] = [];
      for (const name of shot.cast.map((row) => people.resolve(row) ?? row.trim())) if (name && !cast.some((row) => samePerson(row, name))) cast.push(name);
      next.cast = cast;
    }
    if (shot.dialogue) next.dialogue = shot.dialogue.map((row) => ({ ...row, who: people.resolve(row.who) ?? row.who }));
    if (shot.openPeople) next.openPeople = shot.openPeople.map((name) => people.resolve(name) ?? name);
    if (shot.angles) next.angles = shot.angles.map((angle) => (angle.faces?.length ? { ...angle, faces: angle.faces.map((name) => people.resolve(name) ?? name) } : angle));
    if (shot.changed) next.changed = shot.changed.map((row) => ({ ...row, name: people.resolve(row.name) ?? row.name }));
    if (shot.turns) next.turns = shot.turns.map((row) => ({ ...row, name: people.resolve(row.name) ?? row.name }));
    // A script's own words stay as written; what the planner wrote beside them says each person's one name.
    for (const piece of wordPieces(next)) if (pieceText(next, piece) && (piece !== "prompt" || !opts.keepWords)) setPiece(next, piece, sayNames(pieceText(next, piece), people));
    return next;
  });
}

/** Words in a brief that ask for what someone wears or how they look. Said of clothes in general, never of a garment. */
const LOOK_ASKED = /\b(?:wear(?:s|ing)?|wore|worn|dressed|dress up|outfits?|costumes?|clothes|clothing|attire|disguis\w*|makeover|haircut|hairstyle)\b/i;

/** Whether the person's own words ask for a look: then the plan may write one, even for someone with a picture. */
export const asksForLook = (brief: string) => LOOK_ASKED.test(brief);

const PRONOUN = "she|he|they";
const escapeName = (name: string) => name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** What sets a look: clothes, or the hair, face and body a picture already shows. */
const LOOK_VERB = String.raw`(?:also |now |still )?(?:wears?|wore|(?:is|are) (?:wearing|dressed|clad)|dressed|clad|(?:has|have) [^.;!?]*?\b(?:hair|beard|moustache|mustache|skin|eyes|freckles)\b)`;
/** A clause inside a sentence that dresses or restyles whoever was just named. */
const LOOK_CLAUSE = /(,\s*|\s+)(?:who is |who's |and is )?(?:wearing|dressed in|clad in|with [^,.;!?]*?\b(?:hair|beard|moustache|mustache)\b)[^,.;!?]*(,?)/gi;

/** Every spelling of every person, as a regex alternation, longest first, then the pronouns. */
function spellings(people: People): string {
  const words = new Set<string>();
  for (const person of people.list) for (const alias of person.aliases) {
    words.add(alias);
    const bare = alias.replace(/^(?:the|a|an)\s+/i, "");
    if (bare !== alias && bare.length >= 3) words.add(bare);
  }
  return [...[...words].sort((a, b) => b.length - a.length).map(escapeName), PRONOUN].join("|");
}

const mentionPattern = (people: People) => new RegExp(`(?<![\\p{L}\\d])(?:(?:the|a|an)\\s+)?(${spellings(people)})(?![\\p{L}\\d])`, "giu");

const tidy = (text: string) => text.replace(/[ \t]{2,}/g, " ").replace(/(?<!\s)\s+([.,;!?])/g, "$1").replace(/,(?:\s*,)+/g, ",").replace(/,\s*([.!?])/g, "$1").trim();

/**
 * The shot's words without anything that dresses or restyles a person who has a picture. A sentence whose subject is that
 * person ("Maya wears a red coat.", "They wear a rumpled shirt.") goes; a clause that dresses them ("Maya, wearing a red
 * coat, waves") loses the clause. A pronoun stands for someone with a picture only when everyone the shot shows has one.
 * Quoted lines are never touched. Returns null when nothing changed.
 */
export function withoutPicturedLooks<T extends PlannedShot>(shot: T, people: People): T | null {
  if (!people.list.some((person) => person.pictured)) return null;
  const shown = (shot.cast ?? []).map((name) => people.resolve(name) ?? name);
  // What says how somebody has changed is the only thing that does: it stays.
  const other = new Set([...(shot.changed ?? []), ...(shot.turns ?? [])].map((row) => people.resolve(row.name) ?? row.name)), itself = (word: string) => { const name = people.resolve(word) ?? people.resolve(`the ${word}`); return name !== null && name !== undefined && other.has(name); };
  const pronounPictured = shown.length > 0 ? shown.every((name) => people.isPictured(name)) : people.list.every((person) => person.pictured);
  const pictured = (word: string) => (new RegExp(`^(?:${PRONOUN})$`, "i").test(word) ? pronounPictured && !other.size : itself(word) ? false : people.isPictured(word) || people.isPictured(`the ${word}`));
  const mention = mentionPattern(people);
  const opens = new RegExp(`^\\s*(?:(?:the|a|an)\\s+)?(${spellings(people)})\\s+${LOOK_VERB}`, "iu");
  let changed = false;
  const next = { ...shot };
  for (const piece of wordPieces(next)) {
    const text = pieceText(next, piece);
    if (!text) continue;
    // Quoted lines stand apart, so a sentence break inside a line is never cut.
    const parts = text.split(/(["“][^"”\n]*["”])/);
    const out = parts.map((part, n) => {
      if (n % 2 === 1) return part;
      const sentences = part.split(/(?<=[.!?])(\s+)/);
      return sentences.map((sentence) => {
        if (!sentence.trim()) return sentence;
        const lead = opens.exec(sentence);
        if (lead && pictured(lead[1]!)) return "";
        return sentence.replace(LOOK_CLAUSE, (clause, gap: string, close: string, offset: number) => {
          const before = sentence.slice(0, offset);
          const named = [...before.matchAll(mention)].pop();
          if (!named || !pictured(named[1]!)) return clause;
          // A clause set off by commas goes with both; one that ran on keeps the comma that follows it.
          return gap.startsWith(",") && close ? "" : close;
        });
      }).join("");
    }).join("");
    const clean = tidy(out);
    if (clean !== text.trim()) { setPiece(next, piece, clean); changed = true; }
  }
  settleBeats(next);
  return changed ? next : null;
}

/** Said to the planner beside the cast of people who have pictures. */
export const PICTURED_LOOK_RULE = "A person from a picture looks exactly as in it: never describe their face, hair, skin, build or clothes, unless the brief asks for a change; write only where they are and what they do.";
