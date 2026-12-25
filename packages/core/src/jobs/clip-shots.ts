import { covered, quotedIn } from "../harness/dialogue.js";
import { playbookFor } from "../harness/profiles/index.js";
import { clipShots, grown, onWholeSeconds, shotsAsTold, type ClipShot } from "../harness/shot-list.js";
import type { Json } from "../json.js";
import { clockedTo } from "../planner/angles.js";
import { fitAngles } from "../planner/fit.js";
import { assignSchemaScalar, inputProps, requiredInputFields, statedPromptMax, withoutNull, type OpenApiSchema } from "../provider/schema.js";

/**
 * A clip's request with its shots as the model that makes it takes them: in a field of their own where its schema has one, else in
 * the prompt, in the form its playbook gives. It is the last thing done to a request. Everything before it, and what is saved of
 * the take, keeps the shots as Riff writes them, so a take made again on another model is told them in that model's way.
 */
export function withShotsAsTold(given: Json, opts: { schema: OpenApiSchema | null | undefined; modelId: string; /** The length the clip is made at. It can be longer than the shot was planned, and a list that ends before its clip leaves the rest of it to stand still. */ seconds?: number; /** The lines Riff added after the shot's own words, as they stand in this prompt. */ added?: readonly string[] }): Json {
  if (!given || typeof given !== "object" || Array.isArray(given) || typeof given.prompt !== "string") return given;
  const book = playbookFor(opts.modelId), prompt = opts.seconds ? clockedTo(given.prompt, opts.seconds) : given.prompt, listed = clipShots(prompt, opts.added ?? []);
  if (!listed) return given;
  const input = prompt === given.prompt ? given : { ...given, prompt };
  const props = inputProps(opts.schema), field = book.shotList === "field" ? withoutNull(props.multi_prompt) : undefined;
  // Neither provider takes the list beside an end picture.
  const ends = ["end_image_url", "end_image", "tail_image_url", "last_frame_image"].some((key) => Boolean(input[key]));
  if (field && !ends) {
    const seconds = Number(input.duration) || listed.shots.reduce((sum, shot) => sum + shot.sec, 0);
    const shots = shotRows(listed, seconds, { most: book.clipShotsMax, words: book.shotWordsMax, nameGrows: book.nameGrows });
    // One provider asks for the seconds in words and the list itself, the other for all of it as text beside a prompt.
    const row = (shot: ClipShot) => ({ prompt: shot.text, duration: shot.sec });
    const { prompt: _whole, ...rest } = input;
    const told: { [key: string]: Json } = field.type === "array" ? { ...rest, multi_prompt: shots.map((shot) => ({ ...row(shot), duration: String(shot.sec) })) } : { ...input, multi_prompt: JSON.stringify(shots.map(row)) };
    if (requiredInputFields(opts.schema).includes("prompt")) told.prompt = prompt;
    assignSchemaScalar(told, props, "shot_type", "customize");
    return told;
  }
  const told = shotsAsTold(prompt, book), max = statedPromptMax(opts.schema);
  // A list told another way is a little longer. Where that is too long for the model, Riff's own form is still one it can read.
  return max !== null && told.length > max ? input : { ...input, prompt: told };
}

/** The sentences of a line, with everything quoted kept whole: what somebody says may be several. */
function sentences(line: string): string[] {
  const held = covered(line), out: string[] = [];
  let from = 0;
  for (const stop of held.matchAll(/(?<=[.!?])\s+|(?<=\u0001)\s+(?=[\p{Lu}@])/gu)) { out.push(line.slice(from, stop.index).trim()); from = stop.index + stop[0].length; }
  return [...out, line.slice(from).trim()];
}

/** What a shot is told of the whole clip, most useful first: where it is, what everyone looks like, how it is filmed, and last what a picture beside it already says. */
const RANKS = [/^(?:Setting|Scene): /, /^(?!Props|Colours|Scene (?:lighting|camera)|Mood|Lighting|Sound|Look)(?![^:]*: identity of this character)[^:.]{1,60}: /, /^(?!Props|Colours|Mood|Look|People in frame|[^:]*: identity of this character)/, /^(?!People in frame|[^:]*: identity of this character)/];
const rank = (line: string): number => { const at = RANKS.findIndex((re) => re.test(line)); return at < 0 ? RANKS.length : at; };

/** Between two shots told as one. */
const THEN = " Then: ";
/** How much too long shots told as one would be with nothing left to take out of them but what is said. */
const over = (told: readonly string[], words: number | null): number => (words ? Math.max(0, fitAngles(told, 0).join(THEN).length - words) : 0);
/** Words cut to a size where nothing more can be taken out of them: at the end of a sentence, and with the quotation closed. */
function cutShort(text: string, size: number): string {
  if (text.length <= size) return text;
  const head = text.slice(0, size - 1), end = Math.max(...[". ", "! ", "? "].map((stop) => head.lastIndexOf(stop) + 1)), kept = (end > size / 2 ? head.slice(0, end) : head).trimEnd();
  return (kept.match(/["“”]/g) ?? []).length % 2 ? `${kept}"` : kept;
}

/**
 * The shots for a field: no more of them than it takes, each a whole second or longer, adding up to the clip. A shot there is
 * told by its own words alone, so it is also told what holds for all of them, as far as its room goes.
 */
function shotRows({ shots, after }: { shots: ClipShot[]; after: string }, seconds: number, limits: { most: number | null; words: number | null; nameGrows: number }): ClipShot[] {
  const total = Math.max(1, Math.round(seconds)), rows = shots.map((shot) => ({ sec: shot.sec, told: [shot.text] }));
  // A shot's own room, with what its names will grow by kept free.
  const room = (told: readonly string[]) => (limits.words ? limits.words - grown(told.join(" "), limits.nameGrows) : null);
  // Too many for the model or for the time: two that follow each other are told as one. Two that both speak at length have no room
  // for each other, so it is the two shortest of those that fit.
  while (rows.length > Math.min(limits.most ?? Number.POSITIVE_INFINITY, total)) {
    const pairs = rows.slice(1).map((row, i) => ({ at: i, sec: row.sec + rows[i]!.sec, told: [...rows[i]!.told, ...row.told] })).map((pair) => ({ ...pair, over: over(pair.told, room(pair.told)) }));
    const { at, sec, told } = pairs.reduce((best, pair) => (pair.over < best.over || (pair.over === best.over && pair.sec < best.sec) ? pair : best));
    rows.splice(at, 2, { sec, told });
  }
  const sum = rows.reduce((n, row) => n + row.sec, 0) || 1;
  let to = 0, from = 0;
  const ends = onWholeSeconds(rows.map((row) => (to += (row.sec * total) / sum)), total);
  const shared = after.split(/\n+/).flatMap(sentences).filter(Boolean).map((line, i) => ({ line, i })).sort((a, b) => rank(a.line) - rank(b.line) || a.i - b.i);
  return rows.map((row, i) => {
    const sec = ends[i]! - from; from = ends[i]!;
    const words = room(row.told), told = words ? fitAngles(row.told, words - THEN.length * (row.told.length - 1)).join(THEN) : row.told.join(THEN);
    let text = words ? cutShort(told, words) : told;
    // What somebody says is said once: a line that stands after the list is nobody's in particular, and goes with the last of them.
    for (const { line } of shared) if ((!quotedIn(line).length || i === rows.length - 1) && (!limits.words || text.length + 1 + line.length + grown(`${text} ${line}`, limits.nameGrows) <= limits.words)) text = `${text} ${line}`;
    return { sec, text };
  });
}
