import { planTemplate } from "./templates.js";

/**
 * How long a film is planned to be. A brief that states a length gets it. A brief that states none gets its
 * format's own short length, never as much as the story could hold: a 9:16 vlog is a short, and each second is paid for.
 * A format cut to a track has no length here: the track sets it.
 */
export type FilmLength = { shots: [number, number]; seconds: [number, number]; from: "brief" | "format" };

/** The pace a stated length is turned into shots at when no format is chosen. Named so the choice is in one place. */
export const DEFAULT_FILM_LENGTH = { shots: [4, 8] as [number, number], seconds: [20, 60] as [number, number] };

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, "forty-five": 45, sixty: 60, ninety: 90 };
const num = (text: string): number | null => { const n = /^\d+(?:\.\d+)?$/.test(text) ? Number(text) : NUMBER_WORDS[text.toLowerCase()]; return typeof n === "number" && Number.isFinite(n) && n > 0 ? n : null; };
const N = "(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty|thirty|forty-five|forty|sixty|ninety)";

/** The length a brief asks for in its own words: seconds or minutes, a clock time, or a number of shots. Null when it states none. */
export function statedLength(brief: string): { seconds?: number; shots?: number } | null {
  // Spoken words say what people say, not how long the film is.
  // Nor does an age ("in her 50s", "late 20s") or a decade ("the 80s").
  const text = brief.replace(/"[^"]*"|“[^”]*”/g, " ").replace(/\b(?:in (?:her|his|their|my|your|the)|early|mid|late|the)[ -]+\d0s\b/gi, " ");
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

/**
 * How far a plan may stray from its format's shot count. Seconds are what is paid for, so the room is on the long side:
 * a film inside its format's time may use a few more, shorter shots (a recorded UGC ad ran 8 shots in 31 seconds).
 */
export const FORMAT_SHOT_ROOM = { fewer: 1, more: 3 } as const;

/** A format's own short length: its shot count with a little room, and how long that usually runs. */
export function formatLength(format: string | null | undefined): { shots: [number, number]; seconds: [number, number] } | null {
  const profile = planTemplate(format);
  if (!profile) return null;
  return { shots: [Math.max(1, profile.shots - FORMAT_SHOT_ROOM.fewer), profile.shots + FORMAT_SHOT_ROOM.more], seconds: profile.seconds ?? DEFAULT_FILM_LENGTH.seconds };
}

/**
 * The length a plan is held to. Null when a track sets it, and when there is neither a format nor a stated length: such
 * a brief is a story, and takes as many shots as it needs. A stated length is the person's: the plan is given it with
 * a little room either side, and is never cut below what they asked.
 */
export function filmLength(format: string | null | undefined, brief: string): FilmLength | null {
  if (planTemplate(format)?.sound === "track") return null;
  const base = formatLength(format) ?? DEFAULT_FILM_LENGTH;
  const said = statedLength(brief);
  if (!said) return formatLength(format) ? { ...base, from: "format" } : null;
  const seconds: [number, number] = said.seconds ? [Math.round(said.seconds * 0.85), Math.round(said.seconds * 1.15)] : [base.seconds[0], Math.max(base.seconds[1], Math.round(((said.shots ?? base.shots[1]) * base.seconds[1]) / base.shots[1]))];
  // A stated time with no shot count: as many shots as that time holds at the format's own pace.
  const perShot = base.seconds[1] / base.shots[1];
  const shots: [number, number] = said.shots ? [said.shots, said.shots] : [Math.max(1, Math.floor(seconds[0] / (perShot * 1.5))), Math.max(1, Math.ceil(seconds[1] / (perShot * 0.6)))];
  return { shots, seconds, from: "brief" };
}

const clock = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}` : `${Math.round(sec)} seconds`);

/** What the planner is told about the film's length. */
export function lengthLine(length: FilmLength): string {
  const shots = length.shots[0] === length.shots[1] ? `${length.shots[0]} shots` : `${length.shots[0]} to ${length.shots[1]} shots`;
  const why = length.from === "brief" ? "The brief sets the length" : "This format is a short and the brief states no length";
  return ` ${why}: plan ${shots}, ${clock(length.seconds[0])} to ${clock(length.seconds[1])} in all, lines included. A spoken line sets its shot's length, so keep each line short enough for the whole film to fit. Never plan more.`;
}

/** What is wrong with a plan's length, in plain words; null when it fits. */
export function lengthProblem(shots: ReadonlyArray<{ durationSec: number }>, length: FilmLength): string | null {
  const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
  const tooMany = shots.length > length.shots[1];
  const tooLong = total > length.seconds[1];
  if (!tooMany && !tooLong) return null;
  const held = length.from === "brief" ? "the brief asks for" : "this format is";
  return `The plan runs ${clock(total)} in ${shots.length} shots; ${held} ${length.shots[0] === length.shots[1] ? length.shots[1] : `${length.shots[0]} to ${length.shots[1]}`} shots and ${clock(length.seconds[0])} to ${clock(length.seconds[1])}.${tooLong && !tooMany ? " Shorten the spoken lines: each line sets its shot's length." : ""}`;
}

/**
 * A plan that is still longer than its length allows is cut to it: first to the most shots, then, while it runs over
 * the most seconds, shot by shot down to the fewest shots. The opening and the ending stay, and what is dropped comes
 * from the middle, evenly. A plan still over its seconds at the fewest shots is long in its lines, which only its
 * author may shorten: it is left, and `lengthProblem` says so. Returns the same list when it fits. Never used on a
 * script or a track.
 */
export function fitToLength<T extends { durationSec?: number }>(shots: readonly T[], length: FilmLength): { shots: T[]; cut: number } {
  const spread = (count: number): T[] => {
    if (shots.length <= count) return [...shots];
    if (count <= 1) return shots.slice(0, 1);
    const keep = new Set<number>([0, shots.length - 1]);
    for (let i = 1; i < count - 1; i += 1) keep.add(Math.round((i * (shots.length - 1)) / (count - 1)));
    for (let i = 1; keep.size < count && i < shots.length - 1; i += 1) keep.add(i);
    return shots.filter((_shot, i) => keep.has(i));
  };
  const seconds = (rows: readonly T[]) => rows.reduce((sum, row) => sum + (row.durationSec ?? 0), 0);
  let count = Math.min(shots.length, length.shots[1]);
  while (count > length.shots[0] && seconds(spread(count)) > length.seconds[1]) count -= 1;
  const kept = spread(count);
  return { shots: kept, cut: shots.length - kept.length };
}

/** The line shown at the top of a plan: how long the film is. */
export function filmLengthLine(shots: ReadonlyArray<{ durationSec: number }>): string {
  const total = shots.reduce((sum, shot) => sum + shot.durationSec, 0);
  return `${shots.length} ${shots.length === 1 ? "shot" : "shots"}, ${clock(total)}`;
}

type Spoken = { durationSec: number; dialogue?: ReadonlyArray<{ who: string; line: string; delivery?: string }> };
const wordsIn = (text: string) => text.trim().split(/\s+/).filter(Boolean).length;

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
  for (let guard = 0; guard < 400 && total() > length.seconds[1]; guard += 1) {
    // The shot with the most padding above what it needs gives one step.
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
  const said = shots.map((shot) => (shot.dialogue ?? []).reduce((sum, row) => sum + wordsIn(row.line), 0));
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
    `This short must run ${length.seconds[0]} to ${length.seconds[1]} seconds in all, and its spoken lines make it too long. Shorten each line to at most the words given, keeping what it means, its voice and its joke. Keep the speaker. Never add a line.`,
    "Lines:",
    ...rows.map((row) => `${row.shot}.${row.line} (${row.who}, at most ${row.max} words): "${row.text}"`),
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
      if (!text || wordsIn(text) >= wordsIn(row.line)) return row;
      changed += 1;
      return { ...row, line: text };
    });
    return { ...shot, dialogue };
  });
  return { shots: out, changed };
}
