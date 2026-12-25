/** What a shot shows, in its own words: without the lines the app adds after them for the models (how it opens, moves and ends). */
export function shotWords(shot: { prompt: string }): string {
  return shot.prompt.split(/\n|(?:Ends with|Opens with|Setting|Lens|Motion|Blocking):/)[0]!.trim() || shot.prompt.trim();
}

/** Which of these shots have no words yet, said by number, and the first of them to open. Null when they all have some. */
export function needsWords(shots: ReadonlyArray<{ id: string; index: number; prompt: string }>): { line: string; shotId: string } | null {
  const empty = shots.filter(shot => !shot.prompt.trim()), n = empty.map(shot => shot.index + 1);
  if (!empty.length) return null;
  return { line: n.length === 1 ? `Shot ${n[0]} needs a prompt` : `Shots ${n.slice(0, -1).join(", ")} and ${n.at(-1)} need prompts`, shotId: empty[0]!.id };
}
