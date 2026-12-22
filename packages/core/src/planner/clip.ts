/** The longest name of a person, a place, a thing or a scene, read the same way wherever it is written, so one name never becomes two. */
export const NAME_MAX = 80;
/** The longest line on how the camera moves or where it looks from. */
export const CAMERA_WORDS_MAX = 160;

/**
 * Shortens a line the planner wrote to the size its field has, at a break a reader would make: the last whole sentence that
 * fits, else the last whole clause, else the last whole phrase. Never inside a word.
 *
 * A plain cut at a count left stumps that were then sent as instructions: "Marella dives last holding the P." made a
 * picture model draw her holding a letter P, and "Ends with: ... the glowing Pearl, ai." told a clip to end on nothing. Cut at
 * a word, a line still stopped half-way through a thought: "faces the camera with a small".
 */
const OPENS = "and|as|at|because|before|but|by|for|from|in|into|like|of|on|onto|or|so|than|that|then|through|to|toward|towards|under|until|when|where|which|while|who|with|without";
/** Each place a new phrase opens. */
const PHRASE = new RegExp(`[\\s,;:]+(?:${OPENS})(?=\\s)`, "gi");
const STARTS_PHRASE = new RegExp(`^(?:${OPENS})\\b`, "i");
const DANGLING = new RegExp(`(?:[\\s,;:]+(?:${OPENS}|a|an|her|his|its|the|their))+$`, "i");

export function clipText(text: string, max: number): string {
  const whole = text.trim();
  if (max <= 0 || whole.length <= max) return whole;
  // A cut that lands exactly on the end of a word is a whole word: look one character past it.
  const window = whole.slice(0, max + 1);
  const half = Math.floor(max / 2);
  const sentence = Math.max(window.lastIndexOf(". "), window.lastIndexOf("! "), window.lastIndexOf("? "));
  if (sentence >= half) return whole.slice(0, sentence + 1).trim();
  const clause = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
  if (clause >= half) return whole.slice(0, clause).trim();
  const space = window.lastIndexOf(" ");
  // One unbroken run longer than the field (a URL, a made-up word) has no better cut.
  if (space <= 0) return whole.slice(0, max);
  // The last phrase is whole only when another opens right after the cut; otherwise it goes with the words it lost.
  const opened = STARTS_PHRASE.test(whole.slice(space + 1)) ? undefined : [...whole.slice(0, space).matchAll(PHRASE)].at(-1)?.index;
  const end = opened !== undefined && opened >= half ? opened : space;
  return whole.slice(0, end).replace(DANGLING, "").replace(/[\s,;:]+$/, "").trim();
}
