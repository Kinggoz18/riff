import { readForName } from "./everyday-names.js";
import { statedSex } from "./person-sex.js";

/**
 * What someone wears in a shot. The outfit saved on the cast is the default: it keeps a person the same from shot
 * to shot. It is not an override. A shot where the person swims, washes, sleeps, trains or is at a formal occasion
 * names its own outfit for that shot, and the default is left out of it. It is that person's alone: whoever stands by keeps
 * their own clothes, and so does someone whose own clothes already suit what they do. A father beside his daughter's bed,
 * both dressed for the night, was told to change in two shots of five.
 */
export type OutfitNeed = { kind: "swim" | "wash" | "sleep" | "sport" | "formal"; /** What they wear when the shot names nothing. */ wear: string };

const IN_LIGHT = String.raw`(?! (?:in|with) (?:[a-z-]+ ){0,4}(?:light|glow|sun\w*|moon\w*|neon|shadow|colou?r)\b)`;
const ELSEWHERE = String.raw`(?! (?:over|up|down|back|to|toward|towards|after|across|into|out|away|past|ahead|beside|behind)\b)`;
const SOLVES = String.raw`(?! (?:the|a|an|how|what|where|why|who|that|which|his|her|their|fine|well|of)\b)`;

interface Row {
  need: OutfitNeed;
  /** What a person does. The same words said of a thing call for nothing: sparks shower, light bathes a street, a city sleeps. */
  does: RegExp;
  /** A place or a state someone is in. */
  at: RegExp;
  garment: RegExp;
  /** Someone's own clothes that already suit it. */
  suits: RegExp;
  /** Clothes somebody has on for a reason, and keeps through it, but where `off` says they are there for nothing else. */
  keeps?: { clothes: RegExp; off: RegExp };
}
/** What is worn for work or against the weather: a firefighter who goes into a river goes in dressed as one. */
const FOR_A_REASON = /\b(?:turnout|uniforms?|overalls|coveralls|boiler ?suit|dungarees|hi-?vis|high-visibility|armou?r|chain ?mail|scrubs|waders|oilskins?|life ?(?:jacket|vest)|hard hat|helmet|harness|fatigues|flight suit|space ?suit|hazmat|rain ?coats?|rain (?:jacket|gear)|waterproofs?|parka|anorak|overcoat|winter coat|snow ?suit)\b/i;
const NEEDS: readonly Row[] = [
  { need: { kind: "swim", wear: "swimwear" },
    // Not wading, nor standing in water up to the waist: people do both in what they have on. In a pool they came to swim.
    does: /\b(?:swims?|swimming|swam|snorkels?|snorkelling|surfs?|surfing|treads? water|treading water|floats?(?= (?:in|on) the (?:pool|sea|lake|water)\b)|dives?(?= into the pool\b)|climbs?(?= out of the (?:pool|water)\b)|(?:splash(?:es|ing)?|plays?|playing|paddles?|paddling)(?= in the (?:sea|ocean|lake|water|waves|surf)\b))\b/i,
    at: /\b(?:front crawl|backstroke|breaststroke|in the (?:pool|hot tub|jacuzzi)|(?:knee|waist|chest|neck|shoulder)[- ]deep in the (?:\w+ )?pool)\b/i,
    garment: /\b(?:swimsuit|swimwear|swim ?trunks|trunks|bikini|swim ?cap|swim shorts|board ?shorts|wetsuit|bathing suit|one-piece|goggles)\b/i,
    suits: /\b(?:swimsuit|swimwear|swim ?trunks|swim shorts|bikini|board ?shorts|wetsuit|bathing suit)\b/i,
    keeps: { clothes: FOR_A_REASON, off: /\b(?:pool|front crawl|backstroke|breaststroke|hot tub|jacuzzi|snorkel\w*|surf(?:s|ing))\b/i } },
  { need: { kind: "wash", wear: "a towel" },
    does: new RegExp(String.raw`\b(?:bathes|bathing${IN_LIGHT}(?! the| suit)|showers(?=\s*(?:[.,;]|$|before|after|while|and|then))|showering(?=\s*(?:[.,;]|$|before|after|while|and|then)))\b`, "i"),
    at: /\b(?:in the (?:bath|bathtub|shower|sauna|steam room)(?! of)|takes? a (?:bath|shower)|taking a (?:bath|shower)|steps? out of the (?:shower|bath))\b/i,
    garment: /\b(?:towel|bathrobe|robe)\b/i, suits: /\b(?:towel|bathrobe)\b/i },
  { need: { kind: "sleep", wear: "sleepwear" },
    does: /\b(?:asleep|sleeps?|sleeping(?! (?:bags?|pills?|beauty))|wakes? up|gets? out of bed|climbs? into bed|tucked in(?! (?:his|her|their|its|the|at)\b))\b/i,
    at: /\b(?:in bed|(?:lies|lying|sits?|sitting|upright|curled|curls up|snuggled|snuggles|huddled|tucked|settled|awake|asleep|hides|hiding|deep) (?:up |down )?under the (?:covers|duvet|blankets?|sheets))\b/i,
    garment: /\b(?:pyjamas|pajamas|nightgown|nightdress|nightshirt|sleepwear|bathrobe|robe|dressing gown)\b/i,
    suits: /\b(?:pyjamas?|pajamas?|pjs|nightgown|nightdress|nightshirt|nightie|sleepwear|loungewear|onesie|bathrobe|dressing gown|sleep (?:shirt|top|shorts|trousers|pants|suit|set))\b/i },
  { need: { kind: "sport", wear: "sportswear" },
    // Someone in a hurry keeps their clothes: a sprint is sport on a track, and jogging over to someone is not a run.
    does: new RegExp(String.raw`\b(?:works? out${SOLVES}|working out${SOLVES}|lifts? weights|lifting weights|does yoga|doing yoga|jogs?${ELSEWHERE}|jogging${ELSEWHERE}|sprints?(?= (?:laps|(?:down|along|around|on) the track|the final|for the finish))|runs? (?:laps|a (?:race|marathon|lap))|running (?:laps|a (?:race|marathon|lap))|plays? (?:football|soccer|tennis|basketball|rugby|volleyball|squash|badminton)|boxes(?= (?:a|the) (?:heavy |punch(?:ing)? ?)?bag\b)|boxing(?! (?:gloves|day|match)\b)|spars(?= with\b))\b`, "i"),
    at: /\b(?:on the treadmill|yoga pose|(?:at|in) the gym)\b/i,
    garment: /\b(?:sportswear|activewear|gym (?:clothes|kit|gear)|kit|leggings|shorts|tracksuit|jersey|running (?:gear|clothes|vest)|leotard|trainers|sneakers|gi|boxing gloves)\b/i,
    suits: /\b(?:sportswear|activewear|leggings|tracksuit|leotard|(?:gym|running|training|football|cycling|sports) (?:clothes|kit|gear|vest|top|shorts|tights|jersey))\b/i },
  { need: { kind: "formal", wear: "formal wear" },
    does: /(?!)/,
    at: /\b(?:at (?:a|the|her|his|their) (?:wedding|gala|prom|funeral|premiere|awards? (?:night|ceremony)|(?:masked|masquerade|charity|royal|winter|summer|embassy) ball)|black[- ]tie|on the red carpet)\b/i,
    garment: /\b(?:suit|tuxedo|gown|evening dress|wedding dress|formal wear|dress|tie)\b/i,
    suits: /\b(?:tuxedo|(?:ball|evening|wedding) (?:gown|dress)|formal wear|(?:dark|black|white|grey|gray|navy|three-piece|tailored|linen) suit)\b/i },
];

/** Spoken lines say nothing about what is worn. One that ends a sentence, with the next one starting after it, still ends it: else whoever says it is read as doing what comes next. */
const unspoken = (text: string) => text.replace(/(?:"[^"]*[.!?…]"|“[^”]*[.!?…]”)(?=\s*(?:\n|\[|\p{Lu}))/gu, ". ").replace(/"[^"]*"|“[^”]*”/g, " ");

const PEOPLE = "man|men|woman|women|boys?|girls?|child|children|kids?|baby|toddler|couple|family|friends?|mother|father|mum|mom|dad|sisters?|brothers?|daughter|son|grandmother|grandfather|presenter|swimmers?|athletes?|people|person|everyone|everybody|both";
/** Words that stand between someone and what they do ("she slowly", "Ada is", "drops her bag, and"). */
const LEADS_ON = new RegExp(`^(?:and|then|she|he|they|we|who|is|are|was|were|still|now|also|already|just|both|keeps?|goes|[a-z]+ly|${PEOPLE})$`, "i");
/** What opens a sentence with a capital and is no one's name. */
const NO_NAME = /^(?:The|An?|This|That|These|Those|Its|His|Her|Their|Sparks?|Embers?|Rain|(?:Sun|Moon)?[Ll]ight|Water|Glass|Debris|Dust|Petals|Confetti|Ash|Snow|Leaves|Flames?|Smoke|Steam|Wind|Waves?)$/;
/** Whether the words up to here leave a person about to act: "Ada", "she slowly", "begins to", or the start of a sentence. */
function someoneActs(lead: string): boolean {
  const text = lead.trimEnd();
  if (!text || /[,;:(–—]$/.test(text) || /\b(?:begins?|starts?|tries|wants|goes|continues?) to$/i.test(text)) return true;
  const word = /[\p{L}'’]+$/u.exec(text)?.[0] ?? "";
  return LEADS_ON.test(word) || (/^\p{Lu}/u.test(word) && !NO_NAME.test(word));
}

const sentencesOf = (words: string) => unspoken(words).split(/(?<=[.!?;])\s+|\n+/);
/** Somebody the film did not cast, right before what they do: "Ada reads while a boy sleeps". "Tom and a friend swim" is Tom as well. */
const STRANGER = new RegExp(`(?<![\\p{L}])(?:an?|another|some|several|(?:an|the) other|one of the|two|three|four|five) (?:[\\p{L}-]+ ){0,3}(?:${PEOPLE}|passengers?|strangers?|travellers?|guests?|customers?|soldiers?|guards?)(?: (?:who|that))?(?: [\\p{L}]+ly| is| are)*\\s*$`, "iu");
const doneByStranger = (lead: string) => STRANGER.test(lead) && !/^\s*,?\s*(?:and|with)\s/i.test(lead);
/** Each place in a sentence where someone does, or is in, what calls for other clothes. */
function calls(sentence: string, row: Row): Array<{ at: number; end: number }> {
  const found = (re: RegExp) => [...sentence.matchAll(new RegExp(re.source, "gi"))].map((m) => ({ at: m.index, end: m.index + m[0].length })).filter((m) => m.end > m.at);
  return [...found(row.does).filter((m) => someoneActs(sentence.slice(0, m.at))), ...found(row.at)].sort((a, b) => a.at - b.at);
}
const rowOf = (words: string) => NEEDS.find((row) => sentencesOf(words).some((sentence) => calls(sentence, row).length > 0)) ?? null;

/** What a shot's words call for, when what someone does or where they are needs other clothes. Null for an ordinary shot. */
export function outfitNeed(words: string): OutfitNeed | null {
  return rowOf(words)?.need ?? null;
}

/** Someone a shot may show, with what they usually wear: their look, and the outfit saved for them. */
export type Dressed = { name: string; wears?: string };

/** Everyone in the shot at once, whoever it names first. */
const TOGETHER = /\b(?:they|both(?! (?:his|her|their|the|hands|arms|palms|feet|legs|knees|eyes|sides)\b)|everyone|everybody|all of them|the (?:two|three|four|pair|couple|friends|family|children|kids))\b/i;
/** The line below, as an earlier plan saved it. */
const SAID = /([^.!?]*?) wears? (?:swimwear|a towel|sleepwear|sportswear|formal wear) in this shot, not (?:the|their) usual clothes/i;
const wordOf = (name: string) => new RegExp(`(?<![\\p{L}\\d])${name.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\d])`, "giu");
/** Everywhere a text names somebody. */
const saidOf = (text: string, name: string, people: readonly Dressed[]) => [...readForName(text, name, people.map((person) => person.name)).matchAll(wordOf(name))];

/** What somebody reads as, from how they look, else from what they are called ("Girl", "Grandpa"). Null when neither says. */
const sexOf = (person: Dressed) => { const sex = statedSex(person.wears ?? "") ?? statedSex(person.name); return sex === "neutral" ? null : sex; };

/**
 * Who does it: the person named before it, with anyone joined to them ("Ada and Tom swim"), the one a "she" or a "they"
 * stands for, or the one a sentence opens on. Nobody, when it is said of a thing or of someone the film did not cast.
 */
function whoDoes(words: string, row: Row, people: readonly Dressed[]): Set<string> {
  const found = new Set<string>();
  const told: Dressed[] = [];
  for (const sentence of sentencesOf(words)) {
    const named = people.flatMap((person) => saidOf(sentence, person.name, people).map((m) => ({ person, at: m.index, end: m.index + m[0].length }))).sort((a, b) => a.at - b.at);
    for (const call of calls(sentence, row)) {
      const before = named.filter((one) => one.end <= call.at);
      const nearest = before.at(-1);
      const lead = sentence.slice(nearest?.end ?? 0, call.at);
      const pronoun = /\b(she|he)\b(?!.*\b(?:she|he)\b)/i.exec(lead)?.[1]?.toLowerCase();
      if (nearest && doneByStranger(lead)) continue;
      if (TOGETHER.test(lead)) people.forEach((person) => found.add(person.name));
      else if (pronoun) {
        const known = [...told, ...before.map((one) => one.person)].reverse();
        // Never someone known to be the other: a girl nobody had described waded in, and the old man beside her was dressed to swim.
        const meant = known.find((person) => sexOf(person) === (pronoun === "she" ? "woman" : "man")) ?? known.find((person) => sexOf(person) === null);
        if (meant) found.add(meant.name);
      } else if (nearest) {
        found.add(nearest.person.name);
        for (let i = before.length - 1; i > 0 && /^(?:,|,? and|,? with)\s*$/i.test(sentence.slice(before[i - 1]!.end, before[i]!.at).trimEnd()); i -= 1) found.add(before[i - 1]!.person.name);
      } else if (!/\p{L}/u.test(lead)) { const next = named.find((one) => one.at >= call.end); if (next) found.add(next.person.name); }
    }
    told.push(...named.map((one) => one.person));
  }
  return found;
}

/**
 * What this person wears in the shot in place of their usual clothes, or null when they keep them. `people` is everyone the
 * shot may show, this person among them.
 */
export function outfitOf(words: string, person: Dressed, people: readonly Dressed[]): OutfitNeed | null {
  const seen = unspoken(words);
  const row = rowOf(words);
  if (!row) return null;
  const said = SAID.exec(seen)?.[1];
  if (said && saidOf(said, person.name, people).length) return row.need;
  if (row.suits.test(person.wears ?? "") || (row.keeps?.clothes.test(person.wears ?? "") && !row.keeps.off.test(seen))) return null;
  // An occasion is everyone's; what a person does is their own.
  const here = people.filter((one) => saidOf(seen, one.name, people).length);
  return row.need.kind === "formal" || !here.length || whoDoes(words, row, here).has(person.name) ? row.need : null;
}

/** Whether a shot's own words already say what is worn for what it calls for. */
export function namesOwnOutfit(words: string, need: OutfitNeed): boolean {
  return NEEDS.find((row) => row.need.kind === need.kind)!.garment.test(unspoken(words));
}

/** The line that gives a shot its own outfit, when its words name none. */
export function ownOutfitLine(who: readonly string[], need: OutfitNeed): string {
  const names = who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who[who.length - 1]}` : who[0] ?? "Everyone";
  return `${names} ${who.length > 1 ? "wear" : "wears"} ${need.wear} in this shot, not ${who.length > 1 ? "their" : "the"} usual clothes.`;
}

const OWN_LINE = /(?:^|\s)([^.!?\n]+? wears? (?:swimwear|a towel|sleepwear|sportswear|formal wear) in this shot, not (?:the|their) usual clothes)\./i;
/** The line `ownOutfitLine` wrote into a shot's words, and where it starts; null in a shot that has none. */
export function ownOutfitSaid(words: string): { line: string; at: number } | null {
  const found = OWN_LINE.exec(words);
  return found ? { line: `${found[1]}.`, at: found.index } : null;
}

/**
 * A shot's words with its own outfit named where the shot calls for one and names none. Returns the same words for an
 * ordinary shot, for one that already says what is worn, and for one where everybody keeps their own clothes.
 */
export function withOwnOutfit(prompt: string, people: readonly Dressed[]): string {
  const need = outfitNeed(prompt);
  if (!need || namesOwnOutfit(prompt, need)) return prompt;
  const who = people.filter((person) => outfitOf(prompt, person, people)).map((person) => person.name);
  return who.length ? `${prompt.trim().replace(/\s+$/, "")} ${ownOutfitLine(who, need)}` : prompt;
}

/** Whether the cast's saved outfit goes with this shot: not when the shot calls for other clothes. */
export function castOutfitApplies(words: string): boolean {
  return outfitNeed(words) === null;
}

/** What the planner is told. */
export const OUTFIT_RULE = "A person's usual outfit is the default, not a rule for every shot: when a shot has them swimming, washing, in bed, training or at a formal occasion, say in that shot what they wear for it (swimwear, a towel, sleepwear, sportswear, formal wear).";
