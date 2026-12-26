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
const OTHERS = new RegExp(String.raw`\b(?:${PEOPLE}|${MORE_PEOPLE})\b|\b(?:${COUNTED}|${SOMEBODY})\b`, "iu");
/** Whether the words bring in people the cast does not list. */
export const bringsOthers = (words: string): boolean => OTHERS.test(words);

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
