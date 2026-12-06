const PROTECTED = /^(?:\*\*)?(?:Ends with|Setting|Lens|Any people shown|People in frame|Continues directly|Motion|Blocking)\b/i;
/** Lines that repeat what Camera, Look and Style add anyway, or that only set a mood: shortened or dropped first. */
const SPARE = /^(?:\*\*)?(?:style|look|continuity|avoid|negative|do not|don't|never|mood|lighting|light|audio|sound|sfx|music|score)\b/i;
/** What the shot shows and does: shortened last. */
const KEEP = /^(?:\*\*)?(?:action|motion|movement|beat|dialogue|voice|vo|line)\b/i;
const sentences = (line: string): string[] => line.split(/(?<=[.!?])\s+/).filter(Boolean);

/** 0 is cut first (style, continuity and avoid lists), 1 is the middle (open, camera, unlabelled), 2 is the action. */
function tier(line: string): number {
  const text = line.trim();
  if (SPARE.test(text)) return 0;
  if (KEEP.test(text)) return 2;
  return 1;
}

/**
 * Fits a long shot prompt into what a model accepts, without touching the shot itself. A script's scene can run to thousands of
 * characters (style, continuity and avoid lists), and the model's own limit is much lower. Each pass shortens the longest line
 * of the least important kind: its last sentence goes, or a long list is cut at a comma, and a spare line that cannot shrink
 * further is dropped. Action, motion and dialogue lines are shortened only when nothing else is left. The first line, and the
 * lines that carry how the shot ends, its setting, lens, motion and cast, are kept.
 */
export function fitPrompt(prompt: string, max: number): string {
  if (prompt.length <= max) return prompt;
  const lines = prompt.split("\n");
  const stuck = new Set<number>();
  const total = () => lines.filter((line) => line.length).join("\n").length;
  for (let guard = 0; total() > max && guard < 400; guard++) {
    let at = -1;
    for (let i = 1; i < lines.length; i++) {
      if (!lines[i] || stuck.has(i) || PROTECTED.test(lines[i]!.trim())) continue;
      if (at < 0 || tier(lines[i]!) < tier(lines[at]!) || (tier(lines[i]!) === tier(lines[at]!) && lines[i]!.length > lines[at]!.length)) at = i;
    }
    if (at < 0) break;
    const parts = sentences(lines[at]!);
    if (parts.length > 1) { lines[at] = parts.slice(0, -1).join(" "); continue; }
    const text = lines[at]!;
    const cut = text.lastIndexOf(", ", Math.floor(text.length * 0.6));
    if (text.length > 160 && cut > 40) { lines[at] = `${text.slice(0, cut).replace(/[,.\s]+$/, "")}.`; continue; }
    if (tier(text) === 0) { lines[at] = ""; continue; }
    stuck.add(at);
  }
  const out = lines.filter((line) => line.length).join("\n");
  if (out.length <= max) return out;
  const head = out.slice(0, max);
  const stop = Math.max(head.lastIndexOf(". "), head.lastIndexOf("\n"));
  return (stop > max * 0.5 ? head.slice(0, stop + 1) : head).trimEnd();
}

/**
 * The length a model will make for a wanted length: not under its floor, not over its ceiling, and on a listed value when it lists them
 * (the next one up, else the longest). With no limits listed the wanted length stands.
 */
export function fitDurationToModel(wanted: number, limits: { min: number | null; max: number | null; durations: readonly number[] }): number {
  let out = wanted;
  if (limits.min !== null && out < limits.min) out = limits.min;
  if (limits.max !== null && out > limits.max) out = limits.max;
  if (limits.durations.length && !limits.durations.includes(out)) {
    out = limits.durations.find((value) => value >= out) ?? limits.durations[limits.durations.length - 1]!;
  }
  return out;
}
