import type { ProjectMemory } from "../harness/memory.js";
import { isEverydayWord } from "./everyday-names.js";
import { withoutSpokenLines } from "../harness/dialogue.js";
import { CAST_LINE } from "./names.js";
import { oneSpaced } from "./spaces.js";

/**
 * Whoever a shot's words show besides its named cast: a crowd, the other passengers of a train, or more of somebody in the cast
 * (four tortoises exactly alike, a thousand ants round the Ant). A picture told of them and then "exactly two people, no one else"
 * was told two things, and the look at it afterwards sent a right picture back to be made again.
 *
 * A word for people is read where it stands. The same one may be a verb ("he guards his ribs"), a part of a thing's name (a family
 * photo, a guard rail), what somebody is like ("she moves like a dancer") or the cast itself ("the two women lean back").
 */

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Riff's own sentence about who is in the frame, without what stands on the same row after it. */
const CAST_SENTENCE = new RegExp(`${CAST_LINE.source}[^.\\n]*\\.?`, "gm");
/** Somebody in the cast, and what they look like where that is known: it says whether their name is what they are. */
export type Known = { name: string; look?: string | null };
/** Somebody of a project's cast, with what they are said and seen to look like. */
export const knownAs = (item: Pick<ProjectMemory["cast"][number], "name" | "description" | "seen">): Known => ({ name: item.name, look: [item.description, item.seen?.short, item.seen?.look].filter(Boolean).join(". ") || null });

const PLURALS = [
  // A crowd, or people nobody would call the film's own by.
  String.raw`crowds?|mobs?|hordes?|audiences?|jury|juries|choirs?|congregations?|paparazzi|police|everyone|people|passers-?by|onlookers|bystanders|spectators|commuters|pedestrians|passengers|travell?ers|villagers|townspeople|townsfolk|citizens|tourists|visitors|shoppers|diners|customers|guests|mourners|worshippers|courtiers|protest[eo]rs|strangers|neighbou?rs|classmates|colleagues|co-?workers|teammates|bridesmaids|groomsmen|bodyguards|henchmen|thugs|goons|minions|reporters|journalists|photographers|paramedics|children|kids|friends|fans|workers|dancers|soldiers|players|prisoners|sailors|monks|students|servants|officers|policemen|staff|families|couples?|family|groups?|teams?|bands?|others`,
  // Those who may be the cast itself, by what they are.
  String.raw`men|women|boys|girls|figures|silhouettes|fighters|warriors|guards|nurses|knights|ninjas?|samurai|zombies|skeletons|bandits|robbers|pirates|gunmen|swordsmen|archers|cops|detectives|agents|firefighters|firemen|cooks|chefs|tailors|bakers|doctors|surgeons|scientists|technicians|musicians|drummers|trumpeters|singers|actors|waiters|waitresses|maids|butlers|footmen|porters|ushers|stewards|attendants|assistants|clerks|secretaries|cleaners|builders|lawyers|jurors|priests|nuns|witches|wizards|gangs?|crews?`,
] as const;
const ONES = String.raw`man|woman|person|boy|girl|child|baby|waiter|waitress|driver|customer|stranger|figure|guy|lady|passer-?by|worker|officer|vendor|cashier|friend|neighbou?r|teacher|doctor|nurse|guard|clerk|barista|chef|player|dancer|singer|soldier|policeman|cop|villager|passenger|servant|monk|bodyguard|thug|reporter|conductor|attacker|opponent|assailant|bartender|receptionist|referee|judge|butler|maid`;
const NOUN = new RegExp(String.raw`(?<![\p{L}\p{N}'’-])(?:(${PLURALS[0]})|(${PLURALS[1]})|(${ONES}))(?![\p{L}\p{N}])`, "giu");

const NUMBER: Record<string, number> = { two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100, thousand: 1000 };
/** Words for more than anybody counted. */
const MANY = /^(?:several|some|many|more|few|dozens?|hundreds|thousands|countless|endless|extra|armed|line|row|ring|circle|pair|gang|crowd|swarm|army|horde|mob|group)$/i;
const LEADS = /^(?:the|both|these|those|his|her|their|its|my|your|our|no|an?|another|one|second|third|every|each|all)$/i;
/** Where the words for one thing end and another begins, read backwards from a noun. */
const BREAKS = /^(?:to|at|in|on|with|and|or|but|by|for|from|into|onto|over|under|past|behind|beside|between|before|after|as|while|when|where|who|that|then|until|than|like|is|are|was|were|be)$/i;

/** Said to be nowhere in it: "no other figure is visible", "the other warriors out of frame". */
const NONE = /(?:^|[^\p{L}])(?:no|not|without|nor|(?:empty|free|clear|bare|devoid) of)\s+(?:(?:any|a|one|single|other|more|further)\s+){0,3}(?:[\p{L}-]+\s+){0,2}$/iu;
const AWAY = /^\s+(?:would|should|used to)\b|^\s+(?:(?:are|is|stay|stays|remain|remains|kept|still)\s+)?(?:out of (?:the )?(?:frame|shot|view|sight|picture)|off[- ]?(?:screen|camera|frame)|unseen|not (?:seen|visible|shown|in (?:the )?(?:frame|shot|picture)))\b/i;

/** What stands before a noun: how many, whose, which. */
function leadOf(before: string): { lead: string; count: number | null; rest: boolean } {
  const tokens = (/[^,.;:!?()"“”\n]*$/.exec(before)?.[0] ?? "").trim().split(/\s+/).filter(Boolean).slice(-4).reverse();
  let count: number | null = null, rest = false;
  for (const token of tokens) {
    const low = token.toLowerCase();
    if (low === "other") rest = true;
    if (low === "of") continue;
    if (BREAKS.test(low)) break;
    const n = NUMBER[low] ?? (/^\d+$/.test(low) ? Number(low) : MANY.test(low) ? Infinity : null);
    if (n !== null) count = Math.max(count ?? 0, n);
    if (LEADS.test(low)) return { lead: low, count, rest };
  }
  return { lead: "", count, rest };
}

const BODY = String.raw`hands?|faces?|eyes?|arms?|legs?|foot|feet|heads?|shoulders?|backs?|voices?|fingers?|fists?|mouths?`;
/** Whose it is, where the thing itself is what is seen: "the guests' coats". A hand of theirs is a part of them. */
const OWNS = /^['’]s?(?![\p{L}\p{N}])/u, OWNS_A_PART = new RegExp(String.raw`^['’]s?\s+(?:[\p{L}-]+\s+)?(?:${BODY})(?![\p{L}])`, "iu");
/** The word used for what somebody does, or as a part of a thing's name. */
const NOT_PEOPLE: ReadonlyArray<{ word: RegExp; before?: RegExp; after?: RegExp }> = [
  { word: /^(?:guards|nurses)$/i, after: /^\s+(?:his|her|its|their|my|your|our|the|an?|one|both|against)\b/i },
  { word: /^crowds$/i, after: /^\s+(?:him|her|them|me|us|it|the|in|into|against|round|around|out|close)\b/i },
  { word: /^(?:guard|police)$/i, after: /^(?:\s+|-)(?:rails?|dogs?|posts?|towers?|house|booth|hut|ships?|boats?|duty|uniforms?|helmets?|cars?|vans?|stations?|tape|sirens?|lights?|radio|badge|box)\b/i },
  { word: /^(?:guest|customer|driver)$/i, after: /^\s+(?:books?|rooms?|lists?|house|bed|towels?|service|support|care|side|window|door)\b/i },
  { word: /^baby$/i, after: /^\s+(?:grand|blue|carriage|shower|steps?|tooth|teeth|photos?|clothes|bottles?|monitor|oil|powder|carrots?|corn|spinach)\b/i },
  { word: /^family$/i, after: /^\s+(?:photos?|pictures?|portraits?|albums?|home|house|car|van|table|dinner|business|recipe|name|tree|crest|heirloom|dog|cat|kitchen|shop|farm|room|bakery|restaurant|ring|bible|secret)\b/i },
  { word: /^fans$/i, before: /\b(?:ceiling|electric|desk|paper|cooling|extractor|hand|folding)\s+$/i, after: /^\s+(?:whirr?|spin|turn|hum|blow|rattle|the|her|his|himself|herself|out|on\s+the\s+(?:ceiling|desk|wall|table))\b/i },
  { word: /^players?$/i, before: /\b(?:cd|dvd|record|cassette|music|video|media|tape)\s+$/i },
  { word: /^bands?$/i, before: /\b(?:rubber|wedding|hair|elastic|arm|head|wrist|sweat|gold|silver|metal|steel|watch|leather|narrow|thin|wide|bright|dark|black|white|red|yellow|blue|green)\s+$/i, after: /^\s+(?:of|round|around)\b/i },
  { word: /^others$/i, after: /^\s+(?:(?:are|stay|remain)\s+(?:dark|lit|unlit|off|on|out|empty|closed|open|shut|broken)|(?:in|on)\s+(?:the|an?|its|their)\s+(?:hook|shelf|table|drawer|box|tray|plate|rack|floor|counter|bag|jar))\b/i },
];
const PEOPLE_NEXT = new RegExp(String.raw`^\s+of\s+(?:[\p{L}-]+\s+){0,2}(?:${PLURALS.join("|")})(?![\p{L}])`, "iu");
/** Only a hotel's or a kitchen's staff is people: a wizard has one too. */
const STAFF = { before: /\b(?:kitchen|hotel|restaurant|caf[eé]|hospital|airport|bar|office|shop|store|cleaning|catering|medical|nursing|security|waiting|ground|cabin|support|entire|whole|all|of|our)\s+$/i, after: /^\s+(?:members?|rush|run|stand|watch|clap|applaud|cheer|gather|hurry|bow|wait|look|turn|stare|laugh|serve|smile|wave|hand|are|line)\b/i };
function isThing(word: string, before: string, after: string): boolean {
  if (OWNS.test(after)) return !OWNS_A_PART.test(after);
  if (/^staff$/i.test(word)) return !STAFF.before.test(before) && !STAFF.after.test(after);
  if (/^(?:couples?|groups?|teams?|gangs?|crews?|bands?)$/i.test(word) && /^\s+of\b/i.test(after)) return !PEOPLE_NEXT.test(after);
  return NOT_PEOPLE.some((row) => row.word.test(word) && Boolean(row.before?.test(before) || row.after?.test(after)));
}

/** What somebody is compared with or dressed up as, and what one of them is said to be: nobody else in the picture. */
const LIKE = /\b(?:like|(?:dressed|disguised|works?|working|posing|known|acting|hired)\s+(?:up\s+)?as)\s+(?:[\p{L}'’-]+\s+){0,4}$/iu;
const IS_ONE = /(?:^|[^\p{L}])(?:he|she|it|they|who|i|you|we|this|that|\p{Lu}[\p{L}'’-]*)(?:\s+(?:is|was|are|were|becomes?|became|remains?)|['’](?:s|re|m))\s+(?:(?:now|still|only|just|not|also)\s+)?(?:an?|the|one|two|both)\s+(?:[\p{L}-]+\s+){0,3}$/u;
const NAMED_ONE = /(?:\p{Lu}[\p{L}'’-]*|\b(?:he|she|they|him|her|them))\s*,\s+(?:(?:an?|the|two|three|both)\s+)?(?:[\p{L}-]+\s+){0,3}$/u;
/** The same of all of them: "they were soldiers once". */
const ARE_SUCH = /(?:^|[^\p{L}])(?:they|we|you|both(?: of them)?|all of them|the two(?: of them)?)\s+(?:are|were|remain|become)\s+(?:(?:now|still|only|once|both|all|just|not)\s+)?(?:[\p{L}-]+\s+){0,2}$/iu;
/** Somebody in a picture, or made of stone, is not there. */
const SHOWN_IN = /\b(?:posters?|statues?|paintings?|photo(?:graph)?s?|pictures?|portraits?|drawings?|murals?|sculptures?|figurines?|dolls?|puppets?|carvings?|sketch(?:es)?|prints?|busts?)\s+of\s+(?:[\p{L}-]+\s+){0,4}$/iu;
const saidOfThem = (before: string, after: string): boolean => LIKE.test(before) || IS_ONE.test(before) || ARE_SUCH.test(before) || SHOWN_IN.test(before) || (NAMED_ONE.test(before) && /^[^.;:!?\n]{0,40},/.test(after));

/** Words for people that say nothing of who they are, so they may always be the cast. */
const ANYBODY = /^(?:men|women|boys|girls|figures|silhouettes|fighters|warriors|gangs?|crews?|bands?|teams?|groups?|family|couple|others)$/i;
const singular = (word: string): string => { const low = word.toLowerCase(); return low.endsWith("men") ? `${low.slice(0, -3)}man` : low.endsWith("ies") ? `${low.slice(0, -3)}y` : low.replace(/(?<=ch|sh|ss|x)es$|(?<!s)s$/, ""); };
/** "The guard mech" is a machine that guards. Four of them may well look like people, so they are counted as others. */
const MACHINE = /^(?:\s+|-)(?:mechs?|drones?|robots?|droids?|units?)(?!\p{L})/iu;
const ANYONE = /^(?:man|woman|person|boy|girl|child|baby|stranger|figure|guy|lady|friend|customer|passer-?by|player|worker)$/i;
/** Whether the cast could be meant by it: "the guards" where one of the two is a guard, and where nobody knows what they are. */
function mayBeThem(word: string, cast: readonly Known[]): boolean {
  if (ANYBODY.test(word) || !cast.some((row) => row.look?.trim())) return true;
  const one = new RegExp(`(?<!\\p{L})${singular(word)}(?!\\p{L})`, "iu");
  return cast.some((row) => one.test(`${row.name} ${row.look ?? ""}`));
}

/** Each of the cast as their name stands in a text. */
const namesOf = (cast: readonly Known[]): RegExp[] => cast.filter((row) => row.name.trim()).map((row) => new RegExp(`(?<![\\p{L}\\p{N}])${escape(row.name.trim())}(?![\\p{L}\\p{N}])`, "iu"));
/**
 * Whether so many people are others by what they do: "two men drag Kai out", with Kai one of two in it, or "Kai and Mara face the men".
 * "Two figures, Mara and Voss" are those two, and so are "the two women" of a clause of their own.
 */
function besideThem(words: string, at: number, end: number, count: number, names: readonly RegExp[], size: number): boolean {
  const from = Math.max(words.lastIndexOf(".", at), words.lastIndexOf("\n", at), at - 200) + 1, stop = /[.;!?\n]/.exec(words.slice(end, end + 200)), before = words.slice(from, at), after = words.slice(end, end + (stop?.index ?? 200));
  const named = (text: string) => names.filter((name) => name.test(text)).length;
  // Named beside a comma, they are who the words speak of.
  if (named(before) && /,\s+(?:[\p{L}-]+\s+){0,3}$/u.test(before)) return false;
  const told = /^(?:\s+[\p{L}-]+){0,5}\s*[,:(]\s*(.*)$/u.exec(after);
  if (told && named(told[1]!) && !named(after.slice(0, after.length - told[1]!.length))) return false;
  // Whoever stands before them does something to them, unless a new clause begins with them.
  const clause = before.split(/(?:^|\s)(?:and|while|as|but|then|when|where|so)\s+/i).at(-1)!, others = named(`${named(clause) ? before : ""} ${after}`);
  return others > 0 && others + count > size;
}

const SHE = /\b(?:wom[ae]n|girls?|lad(?:y|ies)|female|she|her)\b/i, HE = /\b(?:m[ae]n|boys?|guys?|male|he|his|him)\b/i;
/** Whether "a woman" may be one of them, by what they are known to look like. */
const couldBeOne = (word: string, cast: readonly Known[]): boolean => (!SHE.test(word) && !HE.test(word)) || cast.some((row) => !row.look?.trim() || (SHE.test(word) ? SHE.test(row.look) || !HE.test(row.look) : HE.test(row.look) || !SHE.test(row.look)));

/** All of a crowd, told by one of it: "every traveller is soaked". "Each man draws" is said of the two who fight. */
const EVERY = String.raw`(?:every|each)\s+(?:(?:single|other|last)\s+)?(?:passenger|travell?er|villager|guest|customer|soldier|guard|student|pupil|worker|fan|neighbou?r|spectator|sailor|monk|servant|officer|courtier|visitor|tourist|mourner|diner|shopper|stranger|commuter)(?!\s+(?:rails?|dogs?|posts?|towers?|rooms?|books?|lists?|houses?|entrance))|every\s+(?:(?:single|other|last)\s+)?(?:man|woman|person|child|boy|girl|player|dancer|driver)|every(?:body|one)\s+(?:else|in|on|at|along|around|round|nearby)`;
/** A place told as the people in it: "a whole village runs up the hill", "the whole street goes silent". The whole house shakes with nobody in it. */
const WHOLE = String.raw`(?:whole|entire)\s+(?:(?:village|town|class|crew|congregation|regiment|court|school|office|tribe|army|platoon|squad|choir|orchestra|neighbou?rhood)\s+(?:runs?|rush(?:es)?|comes?|gathers?|follows?|turns?|pours?|cheers?|laughs?|gasps?|sings?|claps?|stares?|watch(?:es)?|looks?|kneels?|bows?|dances?|screams?|shouts?|(?:goes|falls)\s+(?:silent|quiet))|(?:street|bar|pub|caf[eé]|restaurant|theat(?:re|er)|stadium|arena|hall|room|square|market|train|bus|carriage|deck|table)\s+(?:cheers?|laughs?|gasps?|sings?|claps?|stares?|watch(?:es)?|kneels?|bows?|dances?|screams?|turns?\s+(?:round|around|to\s+(?:look|stare))|looks?\s+(?:up|round|around|at)|(?:goes|falls)\s+(?:silent|quiet)))`;
/** People told by a part of them, all down a place: "all along the carriage, hands close on the seats", "row after row, heads lift", "heads turn". */
const PARTS = String.raw`all\s+(?:along|down|round|around)\s+the\s+[\p{L}-]+(?:\s+[\p{L}-]+)?,?\s+(?:hands|heads|faces|eyes)|row\s+(?:after|upon|by|behind)\s+row,?\s+(?:of\s+)?(?:hands|heads|faces|eyes)|(?<=^|[.;,:!?]\s)heads\s+(?:turn|lift|look\s+up|swivel|nod)`;
const TOLD_AS_ONE = new RegExp(String.raw`(?<!\p{L})(?:${EVERY}|${WHOLE}|${PARTS})(?!\p{L})`, "iu");

/** They do one thing at one moment, or nothing at all, because the words say so. */
const AS_ONE = /\b(?:star(?:es?|ing)|froz?en?|freez(?:es?|ing)|motionless|(?:stands?|standing|sits?|sitting|stays?|holds?|perfectly|completely|quite) still|in (?:step|unison|formation|time|chorus)|as one|all at once|at the same (?:time|moment)|together|side by side|in (?:a|two|three|long|neat) (?:rows?|lines?)|statues?|mannequins?)\b/i;
/**
 * Whether a clip has people in it besides its cast who may be told that they each go on with something of their own. What is said
 * aloud is in no picture ("People always ask me"), and Riff's own sentence about who is in the frame is no crowd, though the place
 * after it may have one. People who stare, freeze or move as one are told so by the shot's own words, and are left to them.
 */
export function hasOthers(prompt: string, cast: readonly string[], lines: ReadonlyArray<{ line: string }> = []): boolean {
  const shown = withoutSpokenLines(prompt.replace(CAST_SENTENCE, " "), lines).replace(/["“][^"”\n]*["”]/g, " ");
  return bringsOthers(shown, cast.map((name) => ({ name }))) && !AS_ONE.test(shown);
}

/**
 * Whether the words bring in people the cast does not list. `cast` is who the picture or the shot has, and `size` how many of them
 * where only that is known.
 */
export function bringsOthers(said: string, cast: readonly Known[] = [], size = cast.length): boolean {
  const words = oneSpaced(said), names = namesOf(cast);
  if (TOLD_AS_ONE.test(words)) return true;
  // Where nobody in it is called by name, "a woman in a yellow raincoat" is how the words tell of her.
  const nameless = size > 0 && !names.some((name) => name.test(words));
  let told = 0;
  for (const found of words.matchAll(NOUN)) {
    const word = found[0], at = found.index, before = words.slice(Math.max(0, at - 80), at), after = words.slice(at + word.length, at + word.length + 60);
    if (isThing(word, before, after) || saidOfThem(before, after) || NONE.test(before) || AWAY.test(after)) continue;
    const { lead, count, rest } = leadOf(before);
    // "The other two", of three who are in it, are the rest of them.
    if (rest && lead === "the" && size > (count ?? 1) && !/^(?:crowds?|people|everyone|passengers|guests|customers|audience)$/i.test(word) && mayBeThem(word, cast)) continue;
    if (found[3]) {
      // "The guard" is somebody else where it is known what everybody in it looks like and none of them is one. "The man" may be any of them.
      const theirs = !ANYONE.test(word) && !MACHINE.test(after) && cast.length > 0 && cast.every((row) => row.look?.trim()) && !mayBeThem(word, cast) && (lead === "the" || (size === 1 && /^(?:attacker|opponent|assailant)$/i.test(word)));
      if (!/^(?:an?|another|one|second|third)$/.test(lead) && count === null && !(rest && lead === "the") && !theirs) continue;
      // "An old man sits on a bench" is the Old Man himself. Another one is somebody else.
      if (nameless && /^(?:an?|one)$/.test(lead) && ANYONE.test(word) && couldBeOne(word, cast) && (told += 1) <= size) continue;
      if (/^(?:an?|one)$/.test(lead) && cast.some((row) => row.name.trim().split(/\s+/).at(-1)?.toLowerCase() === word.toLowerCase())) continue;
      return true;
    }
    if (found[1]) {
      if (!/^(?:couple|family|groups?|teams?|bands?|others)$/i.test(word) || size < 3 || lead !== "the") return true;
      continue;
    }
    if (count !== null) { if (count > size || besideThem(words, at, at + word.length, count, names, size)) return true; if (lead !== "the" && !mayBeThem(word, cast)) return true; continue; }
    if (/^(?:both|these|those)$/.test(lead)) continue;
    if (lead !== "the" || size < 2 || !mayBeThem(word, cast) || besideThem(words, at, at + word.length, 2, names, size)) return true;
  }
  return false;
}

/** Said outright that somebody is there more than once. */
const ALIKE = /\b(?:exactly alike|all alike|all identical|identical (?:twins?|copies|figures|faces|men|women)|identical to (?:him|her|them)|(?:copies|clones|doubles|duplicates) of (?:him|her|them)(?:self|selves)?|shadow clones?|cloned|clones)\b|\b(?:\d+|two|three|four|five|ten|twenty|thirty|a dozen|dozens|hundreds|thousands) of (?:him\b|her(?=\s*(?:[.,;:!?]|$)|\s+(?:steps?|come|run|stand|walk|leap|charge|surround|appear|rise|fall|turn|laugh|circle|burst|drop|close|are|were|all)\b))|\b(?:his|her) (?:own )?(?:twin(?!\s+(?:brothers?|sisters?|sons?|daughters?|beds?|engines?|towers?|blades?|swords?))|clones?)\b/iu;
/** Kinds that are written alike whether they are one or many. */
const UNCHANGED = /^(?:sheep|deer|fish|moose|bison|swine|squid|shrimp|salmon|trout|samurai|swordfish|goldfish)$/i;
/** More than one of a kind, as English makes it: ants, foxes, flies, werewolves, geese, fishermen, heroes. */
function pluralOf(word: string): string {
  const low = word.toLowerCase(), irregular: Record<string, string> = { goose: "geese", mouse: "mice", louse: "lice", ox: "oxen", child: "children", person: "people", dwarf: "dwar(?:fs|ves)", thief: "thieves" };
  if (irregular[low]) return irregular[low];
  if (UNCHANGED.test(low)) return escape(low);
  if (/(?:man|mouse|goose|child)$/.test(low)) return low.endsWith("man") ? `${escape(low.slice(0, -3))}men` : low.replace(/mouse$/, "mice").replace(/goose$/, "geese").replace(/child$/, "children");
  if (/(?:wolf|elf|calf|half|leaf)$/.test(low)) return `${escape(low.slice(0, -1))}ves`;
  return /(?:s|x|z|ch|sh|hero|echo|mosquito|buffalo)$/.test(low) ? `${escape(low)}es` : /[^aeiou]y$/.test(low) ? `${escape(low.slice(0, -1))}ies` : `${escape(low)}s`;
}
/** What follows somebody told of by what they are, and not the first half of a thing's name: "a fox hole". */
const GOES_ON = String.raw`(?=\s*(?:[.,;:!?)]|$)|\s+(?:is|are|was|has|had|sits?|stands?|lies|runs?|walks?|comes?|waits?|watch(?:es)?|looks?|pops?|turns?|steps?|plods?|follows?|sleeps?|chews?|hides?|peers?|climbs?|jumps?|leaps?|falls?|with|in|on|at|under|by|from|of|who|that|and|or|already|still|not|far|behind|beside|beyond|near|exactly|just|across|over|up|down|out|off|beneath|above|below|between|against)(?!\p{L}))`;
const HOW_MANY = String.raw`(?:(?<!\d)\d+|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|several|many|more|a few|a dozen|dozens of|a hundred|hundreds of|a thousand|thousands of|(?:a|the) (?:row|line|ring|circle|pack|herd|flock|swarm|pair|crowd|army) of)`;
/**
 * Whether the words show more of somebody in the cast than one: their kind in the plural ("a thousand ants"), another of it ("a
 * second tortoise"), or copies of them ("a dozen Maras", "ten of him"). A name is a kind where the look that goes with it says so:
 * the Tortoise is a small round tortoise, and nobody is a bell, a park or a jack. More people of a kind are other people.
 */
export function showsCopies(said: string, cast: readonly Known[]): boolean {
  if (!cast.length) return false;
  const words = oneSpaced(said);
  if (ALIKE.test(words)) return true;
  return cast.some(({ name, look }) => {
    const bare = name.trim().replace(/^(?:the|an?)\s+/i, ""), kind = bare.split(/\s+/).at(-1) ?? "", own = escape(bare);
    if (kind.length < 3) return false;
    if (new RegExp(`(?<!\\p{L})(?:copies|clones|doubles|duplicates) of (?:the |a |an )?(?:[\\p{Ll}-]+ ){0,2}(?:${own}|${escape(kind.toLowerCase())})(?!\\p{L})`, "u").test(words)) return true;
    // By name: "another Mara", "a dozen Maras".
    if (new RegExp(`(?<!\\p{L})(?:[Aa]nother|[Oo]ne more|[Aa] (?:second|third|fourth))\\s+(?:[\\p{Ll}-]+\\s+){0,2}${own}(?![\\p{L}'’])`, "u").test(words) && bare !== bare.toLowerCase()) return true;
    if (new RegExp(`(?<!\\p{L})${HOW_MANY}\\s+(?:[\\p{Ll}-]+\\s+){0,2}${own}s(?![\\p{L}'’])`, "u").test(words)) return true;
    if (isEverydayWord(kind) || new RegExp(`^(?:${ONES})$`, "iu").test(kind)) return false;
    const low = escape(kind.toLowerCase()), many = pluralOf(kind), known = new RegExp(`(?<!\\p{L})${low}(?!\\p{L})`, "iu").test(look ?? "");
    if (new RegExp(`(?<![\\p{L}'’-])${HOW_MANY}\\s+(?:[\\p{L}-]+\\s+){0,3}${many}(?![\\p{L}'’])`, "iu").test(words)) return true;
    if (!known) return false;
    if (!UNCHANGED.test(kind) && new RegExp(`(?<![\\p{L}'’-])${many}(?![\\p{L}'’])`, "iu").test(words)) return true;
    if (new RegExp(`(?<!\\p{L})(?:another|one more|a (?:second|third|fourth)|the other)\\s+(?:[\\p{Ll}-]+\\s+){0,2}${low}(?![\\p{L}'’])`, "iu").test(words)) return true;
    // "A small round tortoise has not moved", told of beside the Tortoise himself, is a second one. Alone, it is how he is told of.
    return new RegExp(`(?<!\\p{L})${own}(?!\\p{L})`, "u").test(words) && bare !== bare.toLowerCase() && new RegExp(`(?<!\\p{L}|like )[Aa]n?\\s+(?:[\\p{Ll}-]+\\s+){0,3}${low}(?![\\p{L}'’])${GOES_ON}`, "u").test(words);
  });
}
