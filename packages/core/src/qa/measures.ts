/**
 * Free checks run on this computer for every take: where the picture stands still, where it goes blank, where it cuts, and
 * how much it moves. ffmpeg does the looking; this module reads what it printed and turns it into plain findings. Nothing
 * here is paid for and nothing here gates a take on its own: the findings are saved with the score and shown in Review.
 */

export type Span = { start: number; end: number };

export type ClipMeasures = {
  durationSec: number;
  /** Stretches where the picture does not change. */
  still: Span[];
  /** Stretches where the picture is black or blank. */
  blank: Span[];
  /** Where the picture cuts, in seconds. */
  cuts: number[];
  /** How sharply the picture's change itself changes, 0 to 100. Cuts are left out. Steady speed scores low, however fast. */
  motion: number;
  /**
   * How far each frame is from the one before it, on average, in steps of brightness (0 to 255). Cuts are left out. This is how
   * much a clip moves: a fight whose every second is fast reads 8 here and "gentle" above. Absent on takes measured before it.
   */
  travel?: number;
};

export type MeasureFinding =
  | { kind: "still-head"; seconds: number }
  | { kind: "still-tail"; seconds: number }
  | { kind: "blank"; seconds: number }
  | { kind: "cuts"; found: number; planned: number }
  /** A clip that hardly moves for the kind of film it is (`GenreCraft.leastTravel`), and that kind as Review says it. */
  | { kind: "still-action"; travel: number; of?: string }
  /** Found by the framing check against the layout (`framingFinding`), not by the ffmpeg pass. */
  | { kind: "framing"; who: string; where: string };

/** Shortest stand-still ffmpeg reports, in seconds. Below this a pause reads as acting, not dead time. */
export const STILL_MIN_SEC = 0.5;
/** A frame-to-frame change score (0 to 1) at or over this is a cut. */
export const CUT_SCENE_SCORE = 0.3;
/** How close to the start or end a stand-still must reach to count as a dead head or tail. */
const EDGE_SEC = 0.15;

const round = (n: number) => Math.round(n * 100) / 100;

/** Stand-stills from ffmpeg's freeze detector. One left open at the end runs to the end of the clip. */
export function parseStill(log: string, durationSec: number): Span[] {
  const out: Span[] = [];
  let open: number | null = null;
  for (const m of log.matchAll(/freeze_(start|end):\s*([\d.]+)/g)) {
    const t = Number(m[2]);
    if (!Number.isFinite(t)) continue;
    if (m[1] === "start") open = t;
    else if (open !== null) { out.push({ start: round(open), end: round(t) }); open = null; }
  }
  if (open !== null && durationSec > open) out.push({ start: round(open), end: round(durationSec) });
  return out;
}

/** Blank stretches from ffmpeg's black detector. */
export function parseBlank(log: string): Span[] {
  return [...log.matchAll(/black_start:\s*([\d.]+)\s+black_end:\s*([\d.]+)/g)]
    .map((m) => ({ start: round(Number(m[1])), end: round(Number(m[2])) }))
    .filter((s) => Number.isFinite(s.start) && Number.isFinite(s.end) && s.end > s.start);
}

/** Per-frame change scores printed by ffmpeg's metadata filter: one `pts_time` line, then its `lavfi.scene_score`. */
export function parseSceneScores(text: string): Array<{ t: number; score: number; /** The mean difference from the frame before, where it was measured. */ diff?: number }> {
  const out: Array<{ t: number; score: number; diff?: number }> = [];
  let at: number | null = null, diff: number | undefined;
  for (const line of text.split(/\r?\n/)) {
    const time = line.match(/pts_time:\s*([\d.]+)/);
    if (time) { at = Number(time[1]); diff = undefined; continue; }
    const step = line.match(/lavfi\.signalstats\.YDIF=([\d.]+)/);
    if (step) { diff = Number(step[1]); if (out.at(-1)?.t === at) out.at(-1)!.diff = diff; continue; }
    const score = line.match(/lavfi\.scene_score=([\d.]+)/);
    if (score && at !== null && Number.isFinite(at)) out.push({ t: at, score: Number(score[1]), ...(diff !== undefined ? { diff } : {}) });
  }
  return out;
}

/** Everything the measures need from ffmpeg's two outputs. */
export function clipMeasures(opts: { durationSec: number; log: string; scores: string }): ClipMeasures {
  const scores = parseSceneScores(opts.scores);
  const cuts = scores.filter((row) => row.score >= CUT_SCENE_SCORE && row.t > 0).map((row) => round(row.t));
  const moving = scores.filter((row) => row.score < CUT_SCENE_SCORE && row.t > 0);
  const motion = moving.length ? Math.round((moving.reduce((sum, row) => sum + row.score, 0) / moving.length) * 1000) / 10 : 0;
  const steps = moving.flatMap((row) => (row.diff === undefined ? [] : [row.diff]));
  const travel = steps.length ? Math.round((steps.reduce((sum, n) => sum + n, 0) / steps.length) * 10) / 10 : undefined;
  return { durationSec: round(opts.durationSec), still: parseStill(opts.log, opts.durationSec), blank: parseBlank(opts.log), cuts, motion: Math.min(100, motion), ...(travel !== undefined ? { travel } : {}) };
}

/** How a kind of film with a way of its own is measured: the least its clip moves, how Review names the kind, and whether its cuts go to nearly the same view. */
export type MeasuredAs = { leastTravel: number; of?: string; jumpCuts?: boolean; /** It is never cut inside a clip, so any cut is a fault. */ oneView?: boolean };

/**
 * Plain findings: a dead head or tail, blank frames, and cuts that do not match the plan. In a kind of film that is cut inside
 * its clips (`as`) a model that cuts once more or once less has done nothing wrong: only one that never cut has left the plan,
 * and not even that where the cuts are jump cuts, which look like no cut to a measure. There a clip that hardly moves is a
 * finding, which in any other film it is not.
 */
export function measureFindings(m: ClipMeasures, plannedCuts = 0, as: MeasuredAs | null = null): MeasureFinding[] {
  const out: MeasureFinding[] = [];
  const head = m.still.find((s) => s.start <= EDGE_SEC && s.end - s.start >= STILL_MIN_SEC);
  if (head) out.push({ kind: "still-head", seconds: round(head.end - head.start) });
  const tail = m.still.find((s) => s.end >= m.durationSec - EDGE_SEC && s.end - s.start >= STILL_MIN_SEC);
  if (tail && tail !== head) out.push({ kind: "still-tail", seconds: round(tail.end - tail.start) });
  const blank = m.blank.reduce((sum, s) => sum + (s.end - s.start), 0);
  if (blank > 0) out.push({ kind: "blank", seconds: round(blank) });
  if (as && !as.oneView ? plannedCuts > 0 && !m.cuts.length && !as.jumpCuts : m.cuts.length !== plannedCuts) out.push({ kind: "cuts", found: m.cuts.length, planned: plannedCuts });
  if (as && m.travel !== undefined && m.travel < as.leastTravel) out.push({ kind: "still-action", travel: m.travel, ...(as.of ? { of: as.of } : {}) });
  return out;
}

/** One short line per finding, for Review. */
export function measureLine(f: MeasureFinding): string {
  switch (f.kind) {
    case "still-head": return `Stands still for the first ${f.seconds.toFixed(1)} s.`;
    case "still-tail": return `Stands still for the last ${f.seconds.toFixed(1)} s.`;
    case "blank": return `Blank for ${f.seconds.toFixed(1)} s.`;
    case "framing": return `${f.who} is not where the layout frames them.`;
    case "still-action": return `Hardly moves, ${f.of ?? "for a fight"}.`;
    case "cuts": return f.planned === 0 ? `Cuts ${f.found} ${f.found === 1 ? "time" : "times"} where none was planned.` : `Cuts ${f.found} of ${f.planned} planned ${f.planned === 1 ? "time" : "times"}.`;
  }
}

/** The movement score as a word, for Review. With `travel` measured in a shot of fast action, that is what it says. */
export function motionWord(motion: number, travel?: number | null): string {
  if (typeof travel === "number") return travel < 1 ? "Barely moves" : travel < 4 ? "Gentle movement" : travel < 8 ? "Steady movement" : "Lots of movement";
  return motion < 1 ? "Barely moves" : motion < 4 ? "Gentle movement" : motion < 12 ? "Steady movement" : "Lots of movement";
}

/** How much of a stand-still is kept when it is trimmed, so the cut does not land on the very first or last moving frame. */
export const TRIM_BREATH_SEC = 0.2;
/** A trim never leaves less than this much of the clip. */
export const TRIM_MIN_KEEP_SEC = 1;

export type DeadTrim = { inMs: number; outMs: number | null };

/**
 * Where to cut a take's dead head and tail, from the measures. `keepHead` and `keepTail` protect a join: a continue shot starts
 * from the frame the cut before it shows, and a shot another continues from must end on the frame that one starts from.
 * Null when there is nothing worth trimming or the trim would leave too little.
 */
export function deadTrim(m: ClipMeasures, opts: { keepHead?: boolean; keepTail?: boolean } = {}): DeadTrim | null {
  const findings = measureFindings(m, m.cuts.length);
  const head = opts.keepHead ? null : m.still.find((s) => findings.some((f) => f.kind === "still-head") && s.start <= EDGE_SEC);
  const tail = opts.keepTail ? null : m.still.find((s) => findings.some((f) => f.kind === "still-tail") && s.end >= m.durationSec - EDGE_SEC && s !== head);
  if (!head && !tail) return null;
  const inSec = head ? Math.max(0, head.end - TRIM_BREATH_SEC) : 0;
  const outSec = tail ? Math.min(m.durationSec, tail.start + TRIM_BREATH_SEC) : m.durationSec;
  if (outSec - inSec < TRIM_MIN_KEEP_SEC) return null;
  return { inMs: Math.round(inSec * 1000), outMs: tail ? Math.round(outSec * 1000) : null };
}

/** The plain line Review shows for a trim it made. */
export function deadTrimLine(t: DeadTrim, durationSec: number): string {
  const parts = [t.inMs > 0 ? `${(t.inMs / 1000).toFixed(1)} s at the start` : "", t.outMs !== null ? `${(durationSec - t.outMs / 1000).toFixed(1)} s at the end` : ""].filter(Boolean);
  return `Cut ${parts.join(" and ")} where the picture stands still.`;
}

/** Under this a clip has next to nothing moving in it, whatever it shows. */
const HARDLY_MOVES = 1;
/** Whether a take has next to nothing moving in it: what it needs is more movement, and not steadier. */
export const hardlyMoves = (m: ClipMeasures): boolean => m.travel !== undefined && m.travel < HARDLY_MOVES;

/** The share of a take's length that stands still, from the measures. */
export function stillShare(m: ClipMeasures): number {
  if (!(m.durationSec > 0)) return 0;
  const still = m.still.reduce((sum, s) => sum + Math.max(0, Math.min(s.end, m.durationSec) - Math.max(0, s.start)), 0);
  return Math.min(1, still / m.durationSec);
}

/** A take that stands still for this much of its length is a frozen frame, whatever the shot asked for. */
export const FROZEN_SHARE = 0.8;

/** A take that is one frame held: nothing in it moves for nearly all of its length. */
export function frozenTake(m: ClipMeasures): boolean {
  return stillShare(m) >= FROZEN_SHARE;
}

const TRAVEL = /\b(?:walk(?:s|ing|ed)?|run(?:s|ning)?|ran|jog(?:s|ging)?|sprint(?:s|ing)?|jump(?:s|ing)?|leap(?:s|ing)?|danc(?:e|es|ing)|driv(?:e|es|ing)|rid(?:e|es|ing)|cycl(?:e|es|ing)|chas(?:e|es|ing)|fight(?:s|ing)?|punch(?:es|ing)?|kick(?:s|ing)?|fall(?:s|ing)?|climb(?:s|ing)?|spin(?:s|ning)?|swim(?:s|ming)?|fl(?:y|ies|ying)|rac(?:e|es|ing)|skat(?:e|es|ing)|throw(?:s|ing)?|strid(?:e|es|ing))\b/i;
const SPEAKS = /\b(?:says?|speaks?|talks?|talking|tells?|asks?|answers?|explains?|addresses|presents?)\b/i;

/**
 * Whether a shot asks for a performance in place: someone talks, and nothing in its words asks for travel. Such a take
 * is meant to move little, so it is judged on the face and hands, not on how far things go.
 */
export function asksForPerformance(prompt: string, spokenLines = 0): boolean {
  // The spoken words themselves say nothing about what the body does: they are left out of the travel test.
  const action = prompt.replace(/"[^"]*"|“[^”]*”/g, " ");
  return (spokenLines > 0 || SPEAKS.test(action)) && !TRAVEL.test(action);
}

/** What the checking model is told for a shot that asks for talking and small gestures. */
export const PERFORMANCE_LINE = "This shot asks for a person talking in place with small gestures: score motion on whether the face, mouth, eyes and hands move naturally and stay alive through the take, not on how far anything travels. Only a frozen or near-still face scores low.";
