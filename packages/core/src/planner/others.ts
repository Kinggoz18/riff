import { isEverydayWord } from "./everyday-names.js";

/**
 * Whoever a shot's words show besides its named cast: a crowd, the other passengers of a train, or more of somebody in the cast
 * (four tortoises exactly alike, a thousand ants round the Ant). A picture told of them and then "exactly two people, no one else"
 * was told two things, and the look at it afterwards sent a right picture back to be made again.
 */

/** People nobody named, in any number the words leave open. */
const PEOPLE = String.raw`crowds?|people|customers|passers-?by|onlookers|audience|guests|others|groups?|teams?|family|families|friends|couples?|pedestrians|strangers|shoppers|diners|fans|children|kids|staff|workers|dancers|band|everyone|commuters|soldiers|players`;
const MORE_PEOPLE = String.raw`passengers|travell?ers|villagers|townspeople|townsfolk|citizens|neighbou?rs|spectators|tourists|visitors|sailors|prisoners|monks|students|servants|courtiers|officers|policemen|bystanders|mourners|worshippers`;
/** Words that are people only after a number or "the": she nurses a drink, and he guards his ribs. */
const COUNTED = String.raw`(?:the|two|three|four|five|several|some|many|more|armed)\s+(?:[\p{L}-]+\s+){0,2}(?:guards|nurses)`;
/** One of them, or a few, by what they are. */
const SOMEBODY = String.raw`(?:a|an|another|one|two|three|four|several|some|second|third)\s+(?:[\p{L}-]+\s+){0,2}(?:man|woman|person|boy|girl|child|baby|waiter|waitress|driver|customer|stranger|figure|guy|lady|passer-?by|worker|officer|vendor|cashier|friend|neighbou?r|teacher|doctor|nurse|guard|clerk|barista|chef|player|dancer|singer)`;
/** All of a crowd, told by one of it: "every traveller is soaked". "Each man draws" is said of the two who fight. */
const EVERY = String.raw`(?:every|each)\s+(?:(?:single|other|last)\s+)?(?:passenger|travell?er|villager|guest|customer|soldier|guard|student|pupil|worker|fan|neighbou?r|spectator|sailor|monk|servant|officer|courtier|visitor|tourist|mourner|diner|shopper|stranger|commuter)|every\s+(?:(?:single|other|last)\s+)?(?:man|woman|person|child|boy|girl|player|dancer|driver)|every(?:body|one)\s+(?:else|in|on|at|along|around|round|nearby)`;
/** A place told as the people in it: "a whole village runs up the hill", "the whole street goes silent". The whole house shakes with nobody in it. */
const WHOLE = String.raw`(?:whole|entire)\s+(?:(?:village|town|class|crew|congregation|regiment|court|school|office|tribe|army|platoon|squad|choir|orchestra|neighbou?rhood)\s+(?:runs?|rush(?:es)?|comes?|gathers?|follows?|turns?|pours?|cheers?|laughs?|gasps?|sings?|claps?|stares?|watch(?:es)?|looks?|kneels?|bows?|dances?|screams?|shouts?|(?:goes|falls)\s+(?:silent|quiet))|(?:street|bar|pub|caf[eé]|restaurant|theat(?:re|er)|stadium|arena|hall|room|square|market|train|bus|carriage|deck|table)\s+(?:cheers?|laughs?|gasps?|sings?|claps?|stares?|watch(?:es)?|kneels?|bows?|dances?|screams?|turns?\s+(?:round|around|to\s+(?:look|stare))|looks?\s+(?:up|round|around|at)|(?:goes|falls)\s+(?:silent|quiet)))`;
/** People told by a part of them, all down a place: "all along the carriage, hands close on the seats", "row after row, heads lift", "heads turn". */
const PARTS = String.raw`all\s+(?:along|down|round|around)\s+the\s+[\p{L}-]+(?:\s+[\p{L}-]+)?,?\s+(?:hands|heads|faces|eyes)|row\s+(?:after|upon|by|behind)\s+row,?\s+(?:of\s+)?(?:hands|heads|faces|eyes)|(?<=^|[.;,:!?]\s)heads\s+(?:turn|lift|look\s+up|swivel|nod)`;
const OTHERS = new RegExp(String.raw`\b(?:${PEOPLE}|${MORE_PEOPLE})\b|\b(?:${COUNTED}|${SOMEBODY})\b|\b(?:${EVERY}|${WHOLE})\b|(?<!\p{L})(?:${PARTS})\b`, "iu");
/** Those who are there by their work, more of them than the cast has people. "Two cooks" may be the two the film is about. */
const AT_WORK = new RegExp(String.raw`\b(two|three|four|five|six|seven|eight|nine|ten|twelve|twenty|several|some|many|a\s+few|a\s+dozen|dozens\s+of|(?:a|another)\s+(?:row|line|ring|circle|pair)\s+of)\s+((?:[\p{L}-]+\s+){0,2})(?:tailors|cooks|bakers|cleaners|builders|clerks|secretaries|assistants|attendants|stewards|ushers|porters|maids|footmen|butlers|waiters|waitresses|doctors|surgeons|paramedics|firemen|firefighters|cops|detectives|bodyguards|henchmen|thugs|goons|bandits|reporters|photographers|journalists|lawyers|jurors|scientists|technicians|musicians|drummers|trumpeters|priests|nuns)\b(?!['’])`, "giu");
const NUMBER: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, twenty: 20 };
/** Whether the words bring in people the cast does not list. `cast` is how many of it the picture or the shot has. */
export const bringsOthers = (words: string, cast = 0): boolean => OTHERS.test(words)
  || [...words.matchAll(AT_WORK)].some((found) => /\bmore\b/i.test(found[2]!) || (NUMBER[found[1]!.toLowerCase()] ?? Infinity) > cast);

/** Said outright that somebody is there more than once. */
const ALIKE = /\b(?:exactly alike|all alike|identical|(?:copies|clones|doubles|duplicates) of|cloned?|clones)\b/iu;
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** More than one of a kind, as English makes it: ants, foxes, flies, wolves, geese. */
function pluralOf(word: string): string {
  const irregular: Record<string, string> = { goose: "geese", mouse: "mice", man: "men", woman: "women", child: "children", sheep: "sheep", fish: "fish", wolf: "wolves", elf: "elves", dwarf: "dwar(?:fs|ves)", thief: "thieves" };
  const low = word.toLowerCase();
  if (irregular[low]) return irregular[low];
  return /(?:s|x|z|ch|sh)$/i.test(low) ? `${escape(low)}es` : /[^aeiou]y$/i.test(low) ? `${escape(low.slice(0, -1))}ies` : `${escape(low)}s`;
}
/**
 * Whether the words show more of somebody in the cast than one: their kind in the plural ("a thousand ants"), another of it ("a small
 * round tortoise has not moved", written small, where the Tortoise is written with its capital), or copies of them. A name that is
 * an everyday word ("Mark") says nothing of the kind.
 */
export function showsCopies(words: string, names: readonly string[]): boolean {
  if (names.length && ALIKE.test(words)) return true;
  return names.some((name) => {
    const kind = name.trim().split(/\s+/).at(-1) ?? "";
    if (kind.length < 3 || isEverydayWord(kind)) return false;
    return new RegExp(`(?<![\\p{L}'’-])${pluralOf(kind)}(?![\\p{L}'’])`, "iu").test(words) || new RegExp(`(?<!\\p{L})(?:[Aa]n?|another|one)\\s+(?:[\\p{Ll}-]+\\s+){0,3}${escape(kind.toLowerCase())}(?!\\p{L})`, "u").test(words);
  });
}
