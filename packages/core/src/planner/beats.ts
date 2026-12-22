import { clipText } from "./clip.js";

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

/**
 * Seconds a shot's beats need, at the time one takes to read in this film's style (`StyleProfile.beatSec`; live action's when
 * none is given). One beat or none asks for nothing: the shot's own length stands.
 */
export function beatSeconds(beats: readonly string[] | undefined, beatSec: number = BEAT_SEC): number {
  const count = (beats ?? []).filter((beat) => beat.trim()).length;
  return count > 1 ? Math.ceil(count * beatSec) : 0;
}

/** Words that open a sentence and are nobody's name: they lose their capital when a joining word comes before them. */
const OPENERS = /^(?:The|An?|His|Her|Their|Its|He|She|They|It|This|That|These|Those|Both|All|Each|Every|One|Two|Three|Four|Five|Six|Another|Some|No|In|On|At|As|With|From|Under|Behind|Above|Over|Beside|Inside|Outside|Now|While|When|After|Before)\b/;
const lower = (text: string) => (OPENERS.test(text) ? text[0]!.toLowerCase() + text.slice(1) : text);

/**
 * The beats as one motion line a video model reads in order: "First, A. Then, B. Finally, C." No seconds are put on what a
 * person does (the planner is told the same). Null with fewer than two beats, or when the line would not fit `room`.
 */
export function orderedMotion(beats: readonly string[] | undefined, room?: number | null): string | null {
  const list = (beats ?? []).map(clean).filter(Boolean);
  if (list.length < 2) return null;
  const line = list.map((beat, i) => `${i === 0 ? "First" : i === list.length - 1 ? "Finally" : "Then"}, ${lower(beat)}`).join(". ");
  return typeof room === "number" && room > 0 && line.length > room ? null : line;
}

/**
 * What a clip is told happens in a shot: its beats in order, else its one sentence of motion, else its one beat. Beats too
 * long for `room` lose the joining words and then their ends, at a break a reader would make: the actions a plan wrote are
 * never dropped whole, or the clip would be told where everyone stands and nothing of what they do.
 */
export function motionLine(beats: readonly string[] | undefined, motion: string | undefined, room?: number | null): string | null {
  const ordered = orderedMotion(beats, room);
  if (ordered) return ordered;
  if (motion?.trim()) return motion.trim();
  const list = (beats ?? []).map(clean).filter(Boolean);
  if (!list.length) return null;
  const plain = list.map((beat) => beat[0]!.toUpperCase() + beat.slice(1)).join(". ");
  return typeof room === "number" && room > 0 ? clipText(plain, room) : plain;
}

/** Said on a shot whose beats need more time than it has, in plain words; null when it has enough. */
export function crowdedNote(beats: readonly string[] | undefined, durationSec: number, beatSec: number = BEAT_SEC): string | null {
  const need = beatSeconds(beats, beatSec);
  if (!need || need <= durationSec) return null;
  const count = (beats ?? []).filter((beat) => beat.trim()).length;
  return `This shot holds ${count} actions, which need about ${need} s to read; it has ${durationSec} s. Make it longer, or move an action to its own shot.`;
}
