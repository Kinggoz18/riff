import { covered } from "./dialogue.js";
import type { ModelPlaybook } from "./profiles/index.js";

/**
 * The shots of one clip, as each family of video models is told them. Riff writes them one way, "[0-1.3s] Wide shot, ...", which a
 * person can read and change, and keeps them so. They are turned into the model's own way (`ModelPlaybook.shotList`) as the clip
 * is sent, once it is settled which model makes it.
 */

/** When a shot starts and ends inside its clip, as Riff writes it. */
export const SHOT_CLOCK = /\[(\d+(?:\.\d+)?)-(\d+(?:\.\d+)?)s\]/g;

/** One shot of a clip: how many seconds it is given, and its words. */
export type ClipShot = { sec: number; text: string };

/** How many characters `@Element1` or `@Image1` gains where Fal hands a request on to Kling 3.0, which reads `<<<element_1>>>`. */
export const KLING_NAME_GROWS = 6;
/** How many more characters a text is counted as than Riff wrote, where each name in it grows by so many. */
export const grown = (text: string, by: number): number => (by ? (text.match(/@(?:Element|Image|Video)\d+/g)?.length ?? 0) * by : 0);

const tenth = (n: number) => Math.round(n * 10) / 10;

/** Where each shot ends, moved to whole seconds, with a second at least for each. Left alone where the clip has no room for that. */
export function onWholeSeconds(ends: readonly number[], total: number): number[] {
  const whole = Math.round(total);
  if (whole < ends.length) return [...ends];
  let last = 0;
  return ends.map((end, i) => (last = i === ends.length - 1 ? whole : Math.min(Math.max(last + 1, Math.round(end)), whole - (ends.length - 1 - i))));
}

/** What follows the last shot on its line: what a planned shot is told of its place, its mood and its light. */
const AFTER_LIST = /\s(?:Setting|Scene|Props|Colours|Scene lighting|Scene camera|Mood|Lighting):\s/;

/**
 * A prompt taken apart at its list of shots: what stands before it, the shots with the clock each has, and what stands after.
 * `added` are the lines Riff put after a shot's own words. Null for a prompt with no such list.
 */
export function clipShots(prompt: string, added: readonly string[] = []): { before: string; shots: Array<ClipShot & { clock: string }>; after: string } | null {
  const marks = [...prompt.matchAll(SHOT_CLOCK)];
  if (marks.length < 2) return null;
  const lastText = marks[marks.length - 1]!.index + marks[marks.length - 1]![0].length;
  const rest = prompt.slice(lastText);
  // "Colours: sand, sage and black" may be somebody's line as well.
  const stops = [rest.indexOf("\n"), covered(rest).search(AFTER_LIST), ...added.filter((line) => line.trim()).map((line) => rest.indexOf(line.trim()))].filter((at) => at >= 0);
  const end = lastText + (stops.length ? Math.min(...stops) : rest.length);
  return {
    before: prompt.slice(0, marks[0]!.index).trim(),
    shots: marks.map((mark, i) => ({ clock: mark[0], sec: tenth(Number(mark[2]) - Number(mark[1])), text: prompt.slice(mark.index + mark[0].length, marks[i + 1]?.index ?? end).trim() })),
    after: prompt.slice(end).trim(),
  };
}

const pad = (n: number, size = 2) => String(n).padStart(size, "0");
/** "00:07" */
const minutes = (sec: number) => `${pad(Math.floor(sec / 60))}:${pad(Math.floor(sec % 60))}`;
/** "00:07.300" */
const millis = (sec: number) => `${minutes(sec)}.${pad(Math.round((sec % 1) * 1000), 3)}`;
/** A shot's words as the end of a sentence: "a medium shot, racing sideways with them: ..." */
const cutTo = (text: string) => { const size = /^(?:Extreme wide|Wide|Full|Medium|Medium close-up|Close-up|Extreme close-up)\b/.test(text); return size ? `${/^E/.test(text) ? "an" : "a"} ${text[0]!.toLowerCase()}${text.slice(1)}` : text; };

/** How each family has its shots written into the prompt, and how the list is introduced where it has no seconds to speak of. */
const WRITTEN: Record<Exclude<ModelPlaybook["shotList"], "times" | "field">, (i: number, from: number, to: number, text: string) => string> = {
  numbers: (i, _from, _to, text) => `Shot ${i + 1}: ${text}`,
  both: (i, from, to, text) => `Shot ${i + 1} [${from}-${to}s] ${text}`,
  clock: (_i, from, to, text) => `[${minutes(from)}-${minutes(to)}] ${text}`,
  cuts: (i, from, _to, text) => (i ? `[Shot ${i + 1}] At ${millis(from)}, the camera cuts to ${cutTo(text)}` : `[Shot 1] ${text}`),
  told: (i, _from, _to, text) => (i ? `Cut to ${cutTo(text)}` : text),
};
/** Said before the list, by whoever wrote it (`runToSend`), and the same for a list with no seconds in it. */
export const EACH_AT_ITS_SECOND = "It is cut between these camera angles, each at its second: ";
const ONE_AFTER_ANOTHER = "It is cut between these camera angles, one after the other: ";

type Told = Pick<ModelPlaybook, "shotList" | "shotWholeSec">;

/** A prompt with its list of shots as this family of models is told it. One without a list, or for a model told as Riff writes it, comes back as it is. */
export function shotsAsTold(prompt: string, book: Told): string {
  const marks = [...prompt.matchAll(SHOT_CLOCK)];
  if (marks.length < 2) return prompt;
  const ends = marks.map((mark) => Number(mark[2])), kept = book.shotWholeSec ? onWholeSeconds(ends, ends[ends.length - 1]!) : ends;
  const write = book.shotList === "times" || book.shotList === "field" ? (_i: number, from: number, to: number, text: string) => `[${from}-${to}s] ${text}` : WRITTEN[book.shotList];
  const listed = marks.map((mark, i) => write(i, i ? kept[i - 1]! : 0, kept[i]!, prompt.slice(mark.index + mark[0].length, marks[i + 1]?.index ?? prompt.length).trimStart())).join("");
  const before = prompt.slice(0, marks[0]!.index);
  return `${book.shotList === "numbers" || book.shotList === "told" ? before.replace(EACH_AT_ITS_SECOND, ONE_AFTER_ANOTHER) : before}${listed}`;
}
