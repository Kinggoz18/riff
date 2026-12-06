/**
 * What someone wears in a shot. The outfit saved on the cast is the default: it keeps a person the same from shot
 * to shot. It is not an override. A shot where the person swims, washes, sleeps, trains or is at a formal occasion
 * names its own outfit for that shot, and the default is left out of it.
 */
export type OutfitNeed = { kind: "swim" | "wash" | "sleep" | "sport" | "formal"; /** What they wear when the shot names nothing. */ wear: string };

const NEEDS: ReadonlyArray<{ need: OutfitNeed; does: RegExp; garment: RegExp }> = [
  { need: { kind: "swim", wear: "swimwear" }, does: /\b(?:swims?|swimming|swam|dives? in|diving into|front crawl|backstroke|breaststroke|treads? water|wades?|snorkels?|surfs?|surfing|floats? (?:in|on) the (?:pool|sea|lake|water)|in the (?:pool|sea|ocean|lake|hot tub|jacuzzi|water)|climbs? out of the (?:pool|water))\b/i,
    garment: /\b(?:swimsuit|swimwear|swim ?trunks|trunks|bikini|swim ?cap|swim shorts|board ?shorts|wetsuit|bathing suit|one-piece|goggles)\b/i },
  { need: { kind: "wash", wear: "a towel" }, does: /\b(?:in the (?:bath|bathtub|shower|sauna|steam room)|takes? a (?:bath|shower)|bathes|bathing|showers|showering|steps? out of the (?:shower|bath))\b/i,
    garment: /\b(?:towel|bathrobe|robe)\b/i },
  { need: { kind: "sleep", wear: "sleepwear" }, does: /\b(?:asleep|sleeps?|sleeping|in bed|under the (?:covers|duvet|blanket)|wakes? up|gets? out of bed|climbs? into bed|tucked in)\b/i,
    garment: /\b(?:pyjamas|pajamas|nightgown|nightdress|nightshirt|sleepwear|bathrobe|robe|dressing gown)\b/i },
  { need: { kind: "sport", wear: "sportswear" }, does: /\b(?:works? out|working out|lifts? weights|on the treadmill|does? yoga|yoga pose|jogs?|jogging|sprints?|runs? (?:laps|a (?:race|marathon|lap))|plays? (?:football|soccer|tennis|basketball|rugby|volleyball|squash|badminton)|boxes|boxing|spars?|at the gym|in the gym)\b/i,
    garment: /\b(?:sportswear|activewear|gym (?:clothes|kit|gear)|kit|leggings|shorts|tracksuit|jersey|running (?:gear|clothes|vest)|leotard|trainers|sneakers|gi|boxing gloves)\b/i },
  { need: { kind: "formal", wear: "formal wear" }, does: /\b(?:at (?:a|the|her|his|their) (?:wedding|gala|ball|prom|funeral|premiere|awards? (?:night|ceremony))|black[- ]tie|walks? down the aisle|on the red carpet)\b/i,
    garment: /\b(?:suit|tuxedo|gown|evening dress|wedding dress|formal wear|dress|tie)\b/i },
];

/** Spoken lines say nothing about what is worn. */
const unspoken = (text: string) => text.replace(/"[^"]*"|“[^”]*”/g, " ");

/** What a shot's words call for, when what the person does or where they are needs other clothes. Null for an ordinary shot. */
export function outfitNeed(words: string): OutfitNeed | null {
  const seen = unspoken(words);
  return NEEDS.find((row) => row.does.test(seen))?.need ?? null;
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

/**
 * A shot's words with its own outfit named where the shot calls for one and names none. Returns the same words for an
 * ordinary shot, for one that already says what is worn, and for one that shows no one.
 */
export function withOwnOutfit(prompt: string, who: readonly string[]): string {
  const need = outfitNeed(prompt);
  if (!need || !who.length || namesOwnOutfit(prompt, need)) return prompt;
  return `${prompt.trim().replace(/\s+$/, "")} ${ownOutfitLine(who, need)}`;
}

/** Whether the cast's saved outfit goes with this shot: not when the shot calls for other clothes. */
export function castOutfitApplies(words: string): boolean {
  return outfitNeed(words) === null;
}

/** What the planner is told. */
export const OUTFIT_RULE = "A person's usual outfit is the default, not a rule for every shot: when a shot has them swimming, washing, in bed, training or at a formal occasion, say in that shot what they wear for it (swimwear, a towel, sleepwear, sportswear, formal wear).";
