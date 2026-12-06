/**
 * What may go from a clip's prompt when it is too long at the last step, and in what order.
 *
 * A clip's room is measured when it is queued. After that each cast name is swapped for its picture's label (longer than
 * the name) and the picture legend is added, so a prompt that fitted can be over, and with nothing listed to drop the clip
 * was refused: "The prompt is too long for Camera and Style", for a prompt Riff itself had filled to the brim. Only
 * here is the whole prompt known, so the lines Riff added go, least important first, until it fits. The person's own words
 * are never among them.
 */
const LABELS = "Lens|Opens with|Motion|Blocking|Ends with|Setting|Scene|Props|Colours|Scene lighting|Scene camera|Mood|Lighting";
const labelled = (label: string) => new RegExp(String.raw`\b${label}:\s[^\n]*?(?=\s(?:${LABELS}):\s|\n|$)`);

/** One labelled direction line of a shot's words ("Blocking: ..."), as it stands in the prompt; null when it has none. */
export function directionLine(prompt: string, label: string): string | null {
  return labelled(label).exec(prompt)?.[0]?.trim() || null;
}

/**
 * The lines that may be dropped, most important first (the last goes first): the lines the compiler added, in its own
 * order of importance, then the shot's "Blocking:" line when its "Motion:" line already gives the moves in order.
 */
export function clipDroppable(prompt: string, added: readonly string[]): string[] {
  const blocking = directionLine(prompt, "Motion") ? directionLine(prompt, "Blocking") : null;
  return [...added.map((line) => line.trim()).filter(Boolean), ...(blocking ? [blocking] : [])];
}
