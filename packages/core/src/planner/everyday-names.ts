/**
 * Names that are everyday words as well. A fighter called Pain winces in pain, Mark's tyres leave a mark and Storm runs into the
 * storm. Every search for a name reads small letters too, since people type "mara runs", so each of those words was taken for
 * the person: they were given a place in a shot they are not in, and the video model was told that somebody "winces in the
 * man with orange hair". Written small, such a word is the word.
 *
 * What a person can be called by what they are (a baker, a giant, a fox) is not here: "the baker" is the baker.
 */
const EVERYDAY = new RegExp(String.raw`^(?:${[
  // Given names
  "amber|april|art|ash|august|basil|bills?|brooks?|bucks?|chance|chase|clay|cliffs?|coral|crystals?|dais(?:y|ies)|dales?|dawn|dots?|drew|faith|fern|flint|frank|gales?|ginger|glens?|grace|grants?|hail|hazel|heath|heather|holly|hope|iris|ivy|jade|jean|jewels?|joy|june|kit|lance|lanes?|lil(?:y|ies)|marks?|marsh|mats?|max|may|melod(?:y|ies)|merc(?:y|ies)|miles|nick|olives?|opals?|pat|patience|pearls?|pegs?|penn(?:y|ies)|poll?|popp(?:y|ies)|rays?|reeds?|rich|rob|rocky|rods?|roses?|rosemary|rub(?:y|ies)|rusty|sage|sandy|skip|skye?|spikes?|stormy|sue|summers?|sunny|van|vic|violets?|wade|wards?|will|willows?|woody",
  // What heroes, villains and pets are called
  "aces?|ashes|blades?|blazes?|blizzards?|bolts?|boulders?|breezes?|buttons?|chaos|clouds?|coals?|comets?|cookies?|dash|diamonds?|doom|dusk|dust|earth|echo(?:es)?|embers?|fates?|fire|flames?|flash|forests?|frost|fury|glory|harmony|havoc|honou?r|ice|iron|judg(?:e)?ment|justice|karma|liberty|light|lightning|lotus|love|luck|lucky|magic|melon|midnight|mist|misty|moons?|night|novas?|oaks?|oceans?|pain|peaches|peanuts?|peppers?|phantom|pixels?|quartz|rage|rain|rivers?|rockets?|rocks?|ruin|rust|shades?|shadows?|sky|slate|smoke|snow|sorrow|sparks?|spirit|spring|stars?|steel|stones?|storms?|sun|tempests?|thorns?|thunder|trouble|turbo|venom|void|waves?|whispers?|winds?|winter|wrath|zero",
  // Colours and metals
  "black|blue|bronze|brown|cobalt|copper|crimson|ebony|emeralds?|gold|gray|green|grey|indigo|ivory|onyx|orange|pink|purple|red|sable|scarlet|silver|white|yellow",
].join("|")})$`, "i");

/** Whether a name is an everyday word as well. */
export const isEverydayWord = (word: string): boolean => EVERYDAY.test(word.trim());
/** What stands before a thing and never before somebody's name: "a mark", "the storm", "in pain". */
const BEFORE_A_THING = /(?:^|[^\p{L}])(?:an?|the|his|her|its|their|my|your|our|no|some|any|this|that|each|every|in|with)\s+$/iu;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Whether a text has this name in it, written just so, as a word of its own. */
export const holdsName = (text: string, name: string): boolean => new RegExp(`(?<![\\p{L}\\p{N}])${escape(name)}(?![\\p{L}\\p{N}])`, "u").test(text);

/**
 * A name as this text writes it. A cast taken from a script has its names in capitals ("BANRI"), and somebody typing a shot writes
 * "Banri". One that is an everyday word too counts only inside a sentence: "Will the door hold?" names nobody.
 */
export function asWrittenIn(text: string, name: string): string {
  const given = name.trim();
  if (given !== given.toUpperCase() || given === given.toLowerCase() || holdsName(text, given)) return given;
  const typed = given.toLowerCase().replace(/(?<!\p{L})\p{L}/gu, (letter) => letter.toUpperCase());
  const there = given.split(/\s+/).some((word) => EVERYDAY.test(word)) ? new RegExp(`(?<=[\\p{L}\\p{N},;] )${escape(typed)}(?![\\p{L}\\p{N}])`, "u").test(text) : holdsName(text, typed);
  return there ? typed : given;
}

/** Whether whoever wrote this writes names with their capital: a capital inside a sentence, or this name or somebody else's written with its own. */
function writesNames(text: string, name: string, others: readonly string[]): boolean {
  return /(?<=[\p{Ll}\p{N},;] )\p{Lu}\p{Ll}/u.test(text) || [name, ...others].some((one) => one !== one.toLowerCase() && holdsName(text, one));
}

/**
 * Reads one text: whether a word found in it where a name was looked for is only the word. `name` is the name as the cast has it
 * and `others` the rest of the cast. One written `@name`, one the cast itself writes small, and one in a text with no other sign
 * of how its writer sets names ("Make rose dance") is still the person.
 */
export function wordsIn(text: string, others: readonly string[] = []): (at: number, found: string, name: string) => boolean {
  const named = new Map<string, boolean>();
  return (at, found, name) => {
    if (found !== found.toLowerCase() || !EVERYDAY.test(found) || name === name.toLowerCase() || text[at - 1] === "@") return false;
    if (!named.has(name)) named.set(name, writesNames(text, name, others));
    return named.get(name)! || BEFORE_A_THING.test(text.slice(Math.max(0, at - 40), at));
  };
}

const bare = (name: string): string => name.trim().replace(/^@/, "").replace(/^(?:the|an?)\s+/i, "").replace(/\s+/g, " ").toLowerCase();
/**
 * A text without the longer names of the cast that hold this one: "Young Emil" is not Emil, nor "Guard 2" Guard. Read as him too,
 * the old man's picture went into every scene of his youth, and he was drawn there beside himself. Blanked letter for letter, so
 * nothing in the text moves.
 */
export function withoutLonger(text: string, name: string, others: readonly string[] = []): string {
  const own = bare(name), longer = own ? [...new Set(others.map(bare))].filter((other) => other.length > own.length && holdsName(other, own)) : [];
  if (!longer.length) return text;
  const any = longer.sort((a, b) => b.length - a.length).map((other) => escape(other).replace(/ /g, "\\s+")).join("|");
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${any})(?![\\p{L}\\p{N}])`, "giu"), (found) => "·".repeat(found.length));
}

/** A text as whoever searches it for this person should read it: somebody else's longer name, and words that only look like theirs, are blanked, letter for letter, so nothing in it moves. */
export function readForName(whole: string, name: string, others: readonly string[] = []): string {
  const text = withoutLonger(whole, name, others), words = name.trim().split(/\s+/).filter((word) => EVERYDAY.test(word) && word !== word.toLowerCase());
  if (!words.length) return text;
  const onlyAWord = wordsIn(text, others);
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}_])(?:${words.map((word) => escape(word.toLowerCase())).join("|")})(?![\\p{L}\\p{N}_])`, "gu"), (found, at: number) => (onlyAWord(at, found, name) ? "·".repeat(found.length) : found));
}
