/**
 * A shot's action over time. A shot used to be a place, a cast and an end state: its start picture was drawn from
 * every word of the scene, so it showed the whole action at once, and its clip was told a list of events with no order.
 * A shot now also carries its beats (each separate action, in the order it happens) and how it opens (the first frame,
 * before any of them). The picture is drawn from the opening, the clip is told the beats in order, and a shot is as long
 * as its beats need. This is for every kind of film: what decides it is how much happens in a shot, never the style.
 */

/**
 * How long one beat needs to read on screen, in seconds: an action a viewer can follow, with its start and its result.
 * A pace, like the speech pace, not a limit of any model: the length it gives is then put on a length the model makes.
 */
export const BEAT_SEC = 1.5;

const clean = (beat: string) => beat.trim().replace(/[.;\s]+$/, "");

/** Seconds a shot's beats need at `BEAT_SEC`. One beat or none asks for nothing: the shot's own length stands. */
export function beatSeconds(beats: readonly string[] | undefined): number {
  const count = (beats ?? []).filter((beat) => beat.trim()).length;
  return count > 1 ? Math.ceil(count * BEAT_SEC) : 0;
}

/**
 * The beats as one motion line a video model reads in order: "First, A. Then, B. Finally, C." No seconds are put on what a
 * person does (the planner is told the same). Null with fewer than two beats, or when the line would not fit `room`: the
 * shot's one-sentence motion is used instead.
 */
export function orderedMotion(beats: readonly string[] | undefined, room?: number | null): string | null {
  const list = (beats ?? []).map(clean).filter(Boolean);
  if (list.length < 2) return null;
  const lower = (text: string) => (/^[A-Z][a-z]/.test(text) && !/^[A-Z][a-z]+(?:'s)?\s/.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);
  const line = list.map((beat, i) => `${i === 0 ? "First" : i === list.length - 1 ? "Finally" : "Then"}, ${lower(beat)}`).join(". ");
  return typeof room === "number" && room > 0 && line.length > room ? null : line;
}

/** Said on a shot whose beats need more time than it has, in plain words; null when it has enough. */
export function crowdedNote(beats: readonly string[] | undefined, durationSec: number): string | null {
  const need = beatSeconds(beats);
  if (!need || need <= durationSec) return null;
  const count = (beats ?? []).filter((beat) => beat.trim()).length;
  return `This shot holds ${count} actions, which need about ${need} s to read; it has ${durationSec} s. Make it longer, or move an action to its own shot.`;
}
