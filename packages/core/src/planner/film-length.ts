import { withoutSpeech } from "../harness/dialogue.js";
import { spokenWords } from "../harness/spoken.js";
import type { ShotAngle } from "../harness/spec.js";
import { withLinesChanged } from "./angles.js";
import { planTemplate } from "./templates.js";

/**
 * How long a film is planned to be. A brief that states a length gets it. A brief that states none gets its
 * format's own short length, never as much as the story could hold: a 9:16 vlog is a short, and each second is paid for.
 * A format cut to a track is as long as its track (`trackLength`).
 */
export type FilmLength = {
  /** How many shots a film this long usually takes. A guide for its pace; the time is what is held. */
  shots: [number, number];
  seconds: [number, number];
  from: "brief" | "format" | "track";
  /** The brief itself says how many shots: that number is the person's, and is held. */
  counted?: true;
};

/** The pace a stated length is turned into shots at when no format is chosen. Named so the choice is in one place. */
export const DEFAULT_FILM_LENGTH = { shots: [4, 8] as [number, number], seconds: [20, 60] as [number, number] };

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, sixty: 60, ninety: 90 };
const num = (text: string): number | null => { const n = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NUMBER_WORDS[text.toLowerCase()]; return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null; };
const N = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty-five|forty|sixty|ninety)";

/** The length a brief asks for in its own words: seconds or minutes, a clock time, or a number of shots. Null when it states none. */
export function statedLength(brief: string): { seconds?: number; shots?: number } | null {
  // Spoken words say what people say, not how long the film is: "this took five minutes" made one of five minutes.
  // Nor does an age ("in her 50s", "late 20s") or a decade ("the 80s").
  const text = withoutSpeech(brief).replace(/\b(?:in (?:her|his|their|my|your|the)|early|mid|late|the)[ -]+\d0s\b/gi, " ");
  const out: { seconds?: number; shots?: number } = {};
  const clock = /\b(\d{1,2}):([0-5]\d)\b(?!\s*(?:am|pm|a\.m|p\.m))/i.exec(text);
  const minutes = new RegExp(`\\b${N}(?:\\s*-\\s*|\\s+)?(?:min(?:ute)?s?)\\b`, "i").exec(text);
  const seconds = new RegExp(`\\b${N}(?:\\s*-\\s*|\\s+)?(?:s|secs?|seconds?)\\b`, "i").exec(text);
  const shots = new RegExp(`\\b${N}(?:\\s*-\\s*|\\s+)(?:shots?|scenes?|clips?)\\b`, "i").exec(text);
  if (minutes && num(minutes[1]!)) out.seconds = Math.round(num(minutes[1]!)! * 60) + (seconds && seconds.index > minutes.index && num(seconds[1]!) ? num(seconds[1]!)! : 0);
  else if (seconds && num(seconds[1]!)) out.seconds = Math.round(num(seconds[1]!)!);
  else if (clock && /\b(?:long|length|runtime|run time|duration|cut|film|video|short|clip)\b/i.test(text)) out.seconds = Number(clock[1]) * 60 + Number(clock[2]);
  if (shots && num(shots[1]!)) out.shots = Math.round(num(shots[1]!)!);
  return out.seconds || out.shots ? out : null;
}

/** About how long a shot stays on screen, in seconds, in a calm short and in a quick one. A pace to plan by, not a limit. */
const USUAL_SHOT = { calm: 7, quick: 3.5 } as const;

/** How many shots either side of a format's own count its films usually take. */
export const FORMAT_SHOT_ROOM = { fewer: 1, more: 3 } as const;

/** A format's own short length: about how many shots it usually takes, and how long it runs. */
export function formatLength(format: string | null | undefined): { shots: [number, number]; seconds: [number, number] } | null {
  const profile = planTemplate(format);
  if (!profile) return null;
  return { shots: [Math.max(1, profile.shots - FORMAT_SHOT_ROOM.fewer), profile.shots + FORMAT_SHOT_ROOM.more], seconds: profile.seconds ?? DEFAULT_FILM_LENGTH.seconds };
}

/**
 * The length a plan is held to. Null when a track sets it, and when there is neither a format nor a stated length: such
 * a brief is a story, and takes as many shots as it needs. A stated length is the person's: the plan is given it with
 * a little room either side, and is never cut below what they asked. Seconds are what is watched and paid for, so the time is
 * the limit: how many shots fill it is the film's own pace, a quick fight taking twice what a quiet talk does.
 */
export function filmLength(format: string | null | undefined, brief: string): FilmLength | null {
  if (planTemplate(format)?.sound === "track") return null;
  const base = formatLength(format) ?? DEFAULT_FILM_LENGTH;
  const said = statedLength(brief);
  if (!said) return formatLength(format) ? { ...base, from: "format" } : null;
  const seconds: [number, number] = said.seconds ? [Math.round(said.seconds * 0.85), Math.round(said.seconds * 1.15)] : [base.seconds[0], Math.max(base.seconds[1], Math.round(((said.shots ?? base.shots[1]) * base.seconds[1]) / base.shots[1]))];
  // A stated time with no shot count: as many shots as that time holds at an unhurried cut and at a quick one.
  const shots: [number, number] = said.shots ? [said.shots, said.shots] : [Math.max(1, Math.round((said.seconds ?? 0) / USUAL_SHOT.calm)), Math.max(1, Math.round((said.seconds ?? 0) / USUAL_SHOT.quick))];
  return { shots, seconds, from: "brief", ...(said.shots ? { counted: true as const } : {}) };
}

/** The length of a film cut to a track: it may not run past the track's end, and the planner is told to fill it. */
export function trackLength(seconds: number): FilmLength {
  return { shots: [Math.max(1, Math.round(seconds / USUAL_SHOT.calm)), Math.max(1, Math.round(seconds / USUAL_SHOT.quick))], seconds: [Math.round(seconds * 0.85), Math.floor(seconds)], from: "track" };
}

const clock = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}` : `${Math.round(sec)} seconds`);

/**
 * What the planner is told about the film's length. `pace` is how much longer than live action the film's style holds a picture
 * (`StyleProfile.beatSec`): a watercolour fills the same time with fewer shots.
 */
export function lengthLine(length: FilmLength, pace = 1): string {
  const time = `${clock(length.seconds[0])} to ${clock(length.seconds[1])}`;
  const lines = "A spoken line sets its shot's length, so keep each line short enough for the whole film to fit.";
  if (length.counted) return ` The brief asks for ${length.shots[1]} shot${length.shots[1] === 1 ? "" : "s"}: plan exactly that many, ${time} in all, lines included. ${lines}`;
  const why = length.from === "brief" ? "the length the brief asks for" : "this kind of film is a short, and the brief states no length";
  const usual = length.shots.map((n) => Math.max(1, Math.round(n / pace))) as [number, number];
  return ` The film runs ${time} in all, lines included: ${why}. That time is the limit. Films like this usually take ${usual[0]} to ${usual[1]} shots; take more when the action is quick and fewer when it is calm, as long as the time holds. ${lines}`;
}

/**
 * The same for a pasted script. How many shots a scene is, each scene says for itself: told to "plan exactly six" as well, a
 * planner made one shot of the scene that asks for fast cuts.
 */
export function scriptLengthLine(length: FilmLength): string {
  return `The whole film runs ${clock(length.seconds[0])} to ${clock(length.seconds[1])}, lines included: the length the writer asks for. Share that time between the scenes, and keep to it.`;
}

/** For a script that states no time: how long its kind of film usually runs, as a sense of pace. Empty for a kind with no length of its own. */
export function usualLengthLine(format: string | null | undefined): string {
  const usual = planTemplate(format)?.seconds;
  return usual ? `Films of this kind usually run ${clock(usual[0])} to ${clock(usual[1])}. Take the time the script needs, and no more: every second is made and paid for.` : "";
}

/** What is wrong with a plan's length, in plain words; null when it fits. */
export function lengthProblem(shots: ReadonlyArray<{ durationSec: number }>, length: FilmLength): string | null {
  const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
  const tooMany = length.counted === true && shots.length > length.shots[1];
  const tooLong = total > length.seconds[1];
  if (!tooMany && !tooLong) return null;
  const time = `${clock(length.seconds[0])} to ${clock(length.seconds[1])}`;
  const held = length.counted ? `the brief asks for ${length.shots[1]} shots in ${time}` : length.from === "track" ? `its track runs ${clock(length.seconds[1])}` : length.from === "brief" ? `the brief asks for ${time}` : `this kind of film runs ${time}`;
  return `The plan runs ${clock(total)} in ${shots.length} shots; ${held}.${tooLong && !tooMany ? " Shorten the spoken lines: each line sets its shot's length." : ""}`;
}

/** What a shot brings to the film, read from the plan. */
type Kept = { durationSec?: number; cast?: readonly string[]; dialogue?: ReadonlyArray<{ line: string }>; beats?: readonly string[]; location?: string; shotType?: string; cut?: string };

/**
 * Which shot between the opening and the ending the film loses least by leaving out: one with no line, nobody and no place
 * that is seen nowhere else, nothing carrying straight on from it, and little happening. Of equals, the longest, then the
 * one nearest the middle.
 */
function leastNeeded(shots: readonly Kept[]): number {
  const key = (text: string | undefined) => (text ?? "").trim().toLowerCase();
  const only = (i: number, has: (shot: Kept) => boolean) => shots.every((shot, k) => k === i || !has(shot));
  let at = 1, least = Infinity;
  for (let i = 1; i < shots.length - 1; i += 1) {
    const shot = shots[i]!, before = shots[i - 1]!;
    const speaks = shot.dialogue?.some((row) => row.line.trim()) ? 4 : 0;
    const someone = (shot.cast ?? []).some((name) => only(i, (other) => (other.cast ?? []).some((row) => key(row) === key(name)))) ? 4 : 0;
    const somewhere = key(shot.location) && only(i, (other) => key(other.location) === key(shot.location)) ? 3 : 0;
    const carried = shots[i + 1]!.cut === "continue" ? 2 : 0;
    const happens = Math.min(2, Math.max(0, (shot.beats ?? []).length - 1));
    const again = key(shot.shotType) && key(shot.shotType) === key(before.shotType) && key((shot.cast ?? []).join()) === key((before.cast ?? []).join()) ? -1 : 0;
    const middle = Math.abs(i - (shots.length - 1) / 2) / shots.length;
    const score = speaks + someone + somewhere + carried + happens + again - (shot.durationSec ?? 0) / 100 + middle / 1000;
    if (score < least) { least = score; at = i; }
  }
  return at;
}

/**
 * A plan with more shots than its film can hold, brought down to what it can: the number the brief asks for, or as many as fit
 * the time at the shortest clip the video model makes. With `toTime`, shots also go while the film still runs over its time:
 * the last resort, once no shot has padding left and its lines are as short as they get. The opening and the ending stay,
 * the least needed go first, and a shot that carried straight on from one left out becomes a hard cut. Returns the same list
 * when it fits. Never used on a script.
 */
export function fitToLength<T extends Kept>(shots: readonly T[], length: FilmLength, opts: { /** The shortest clip the video model makes, in seconds. */ shortest?: number; toTime?: boolean } = {}): { shots: T[]; cut: number } {
  const most = length.counted ? length.shots[1] : Math.max(2, Math.floor(length.seconds[1] / Math.max(1, opts.shortest ?? 1)));
  let kept = [...shots];
  const over = () => opts.toTime === true && !length.counted && kept.reduce((sum, shot) => sum + (shot.durationSec ?? 0), 0) > length.seconds[1];
  while (kept.length > 2 && (kept.length > most || over())) {
    const at = leastNeeded(kept);
    kept = kept.flatMap((shot, i) => (i === at ? [] : [i === at + 1 && shot.cut === "continue" ? { ...shot, cut: "hard" } : shot]));
  }
  // One shot was asked for: the opening is the film.
  if (length.counted && most < kept.length) kept = kept.slice(0, most);
  return { shots: kept, cut: shots.length - kept.length };
}

/** The line shown at the top of a plan: how long the film is. */
export function filmLengthLine(shots: ReadonlyArray<{ durationSec: number }>): string {
  const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
  return `${shots.length} ${shots.length === 1 ? "shot" : "shots"}, ${clock(total)}`;
}

type Spoken = { durationSec: number; dialogue?: ReadonlyArray<{ who: string; line: string; delivery?: string }>; angles?: ShotAngle[] };
/** The most a line may hold, as the planner can count it: in words, or in characters where the writing has no spaces. */
const mostOf = (line: string, words: number) => { const has = spokenWords(line); return has === line.trim().split(/\s+/).length ? `${words} words` : `${Math.floor((line.trim().length * Math.min(words, has)) / has)} characters`; };

/**
 * A film brought inside its time without touching a word: each shot comes down towards what it needs (its lines,
 * said at `pace`, or the model's shortest shot), longest padding first, until the film fits or no shot has padding left.
 * `fit` puts a length on the model's own lengths. Says whether the film still runs over: then only shorter lines help.
 */
export function fitSeconds<T extends Spoken>(shots: readonly T[], length: FilmLength, opts: { need: (shot: T) => number; fit?: (seconds: number) => number }): { shots: T[]; over: number } {
  const fit = opts.fit ?? ((seconds: number) => seconds);
  // A shot is never shorter than its lines: the send would stretch it anyway, so the film is judged as it will be made.
  const out = shots.map((shot) => ({ ...shot, durationSec: Math.max(shot.durationSec, fit(Math.max(1, opts.need(shot)))) }));
  const total = () => out.reduce((sum, shot) => sum + shot.durationSec, 0);
  while (total() > length.seconds[1]) {
    // The shot with the most padding above what it needs gives one step. Every step makes a shot shorter, so this ends.
    let best = -1, room = 0;
    out.forEach((shot, i) => { const spare = shot.durationSec - fit(Math.max(1, opts.need(shot))); if (spare > room) { room = spare; best = i; } });
    if (best < 0) break;
    const shot = out[best]!;
    const next = fit(Math.max(fit(Math.max(1, opts.need(shot))), shot.durationSec - 1));
    if (next >= shot.durationSec) { const floor = fit(Math.max(1, opts.need(shot))); if (floor >= shot.durationSec) break; shot.durationSec = floor; continue; }
    shot.durationSec = next;
  }
  return { shots: out, over: Math.max(0, Math.round((total() - length.seconds[1]) * 10) / 10) };
}

/**
 * How many words each shot's lines may hold for the film to fit its time: the film's most seconds, less what the silent
 * shots need, shared among the talking shots by how much they say now, at `pace` words a second. Shots with no line get
 * none. Never more than the shot says now: this only shortens.
 */
export function lineBudget<T extends Spoken>(shots: readonly T[], length: FilmLength, opts: { pace: number; silentNeed: (shot: T) => number }): number[] {
  const said = shots.map((shot) => (shot.dialogue ?? []).reduce((sum, row) => sum + spokenWords(row.line), 0));
  const talking = said.filter((n) => n > 0).length;
  if (!talking) return said;
  const silent = shots.reduce((sum, shot, i) => sum + (said[i] ? 0 : opts.silentNeed(shot)), 0);
  // Each talking shot keeps a breath (0.6 s) beside its words, as `speechSeconds` does, and is made in whole seconds,
  // which can add up to one more: the budget leaves room for both.
  const seconds = Math.max(talking * 2, length.seconds[1] - silent - talking * 1.6);
  const words = Math.floor(seconds * opts.pace);
  const all = said.reduce((sum, n) => sum + n, 0);
  return said.map((n) => (n ? Math.max(3, Math.min(n, Math.floor((words * n) / all))) : 0));
}

/** The one call that asks the planner to shorten its own lines to fit the film's time. Delivery and who speaks stay. */
export function shorterLinesPrompt<T extends Spoken>(shots: readonly T[], budget: readonly number[], length: FilmLength): string {
  const rows = shots.flatMap((shot, i) => (shot.dialogue ?? []).map((row, line) => ({ shot: i + 1, line, who: row.who, text: row.line, max: budget[i] ?? 0 }))).filter((row) => row.max > 0);
  return [
    `This short must run ${length.seconds[0]} to ${length.seconds[1]} seconds in all, and its spoken lines make it too long. Shorten each line to at most the words or characters given, keeping what it means, its voice and its joke. Keep the speaker. Never add a line.`,
    "Lines:",
    ...rows.map((row) => `${row.shot}.${row.line} (${row.who}, at most ${mostOf(row.text, row.max)}): "${row.text}"`),
    'Return JSON only: {"lines":[{"shot":1,"line":0,"text":""}]}',
  ].join("\n");
}

/**
 * The shorter lines the planner returned, put back: a line is replaced only by a shorter one that is not empty, and only
 * where the plan wrote the line. Anything else is left as it was.
 */
export function withShorterLines<T extends Spoken>(shots: readonly T[], reply: string): { shots: T[]; changed: number } {
  let rows: Array<{ shot?: unknown; line?: unknown; text?: unknown }> = [];
  try {
    const body = reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1);
    const parsed = JSON.parse(body) as { lines?: unknown };
    rows = Array.isArray(parsed.lines) ? (parsed.lines as typeof rows) : [];
  } catch { return { shots: [...shots], changed: 0 }; }
  let changed = 0;
  const out = shots.map((shot, i) => {
    if (!shot.dialogue?.length) return shot;
    const dialogue = shot.dialogue.map((row, line) => {
      const hit = rows.find((r) => r.shot === i + 1 && r.line === line);
      const text = typeof hit?.text === "string" ? hit.text.replace(/\s+/g, " ").trim().replace(/^["“]|["”]$/g, "") : "";
      if (!text || spokenWords(text) >= spokenWords(row.line)) return row;
      changed += 1;
      return { ...row, line: text };
    });
    // An angle that carries the line carries the shorter one: its old words would still ask for their time.
    return { ...shot, dialogue, ...(shot.angles?.length ? { angles: withLinesChanged(shot.angles, shot.dialogue, dialogue) } : {}) };
  });
  return { shots: out, changed };
}
