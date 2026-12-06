/**
 * Shortens a line the planner wrote to the size its field has, at a break a reader would make: the last whole sentence that
 * fits, else the last whole clause, else the last whole word. Never inside a word.
 *
 * A plain cut at a count left stumps that were then sent as instructions: "Marella dives last holding the P." made a
 * picture model draw her holding a letter P, and "Ends with: ... the glowing Pearl, ai." told a clip to end on nothing.
 */
const DANGLING = /(?:[\s,;:]+(?:a|an|and|as|at|by|for|from|her|his|in|into|its|of|on|onto|or|the|their|then|to|toward|towards|while|with))+$/i;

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
  return whole.slice(0, space).replace(DANGLING, "").replace(/[\s,;:]+$/, "").trim();
}
