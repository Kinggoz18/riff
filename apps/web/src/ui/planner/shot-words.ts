/** What a shot shows, in its own words: without the lines the app adds after them for the models (how it opens, moves and ends). */
export function shotWords(shot: { prompt: string }): string {
  return shot.prompt.split(/\n|(?:Ends with|Opens with|Setting|Lens|Motion|Blocking):/)[0]!.trim() || shot.prompt.trim();
}
