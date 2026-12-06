/**
 * Does the action fit the shot length? Counts the separate things that happen in the words (not speech, not camera notes)
 * and compares them with the seconds available. A rough guide, never a block: it only offers a longer length.
 */
const CAMERA = /\b(camera|lens|shot|zoom|pan|tilt|dolly|push(?:es)? in|pull(?:s)? back|angle|framing|close-?up)\b/i;

export type Pacing = { beats: number; durationSec: number; suggestedSec: number | null };

export function actionBeats(prompt: string): number {
  const bare = prompt.replace(/["“”'‘’][^"“”'‘’]{2,}["“”'‘’]/g, " ");
  return bare
    .split(/[.;!?\n]|,\s*(?:and\s+)?|\s+(?:and then|then|and)\s+/i)
    .map((part) => part.trim())
    .filter((part) => part.split(/\s+/).length >= 3 && !CAMERA.test(part))
    .length;
}

/** `lengths`: the seconds the model allows, when it lists them. Returns null when the action fits. */
export function pacingIssue(prompt: string, durationSec: number, lengths?: number[] | null): Pacing | null {
  if (!prompt.trim() || durationSec <= 0) return null;
  const beats = actionBeats(prompt);
  const needed = beats * 1.2;
  if (beats < 3 || needed <= durationSec) return null;
  const longer = (lengths ?? []).filter((n) => n > durationSec).sort((a, b) => a - b);
  return { beats, durationSec, suggestedSec: longer.find((n) => n >= needed) ?? longer[longer.length - 1] ?? null };
}
