/**
 * Free checks on a cut's sound, measured locally with no model call: how much of it is silence, how loud it is, when the
 * first voice is heard, and whether every planned line has a voice. They run on every Planner cut and say on the cut
 * which one fails. Pure: the worker measures, these read the measures.
 */

/** Where phone and feed platforms play back. The named fallback for a format that sets no loudness of its own. */
export const PLATFORM_LOUDNESS_LUFS = -14;
/** A cut within this of its target counts as on target. */
export const LOUDNESS_TOLERANCE = 1.5;
/** Below this the sound is digital silence, not a quiet room. */
export const SILENCE_FLOOR_DB = -60;
/** A stretch of silence shorter than this is a gap between sounds, not a hole in the cut. */
export const SILENCE_MIN_SEC = 0.5;
/** A hook format is heard inside this long. */
export const HOOK_VOICE_MS = 1500;

/**
 * The room-tone bed under a Planner cut, as a linear level: a quiet room, far under any voice. Lower still when the clips
 * carry their own sound, which brings its own room.
 */
export const ROOM_TONE_LEVEL = 0.012;
export const ROOM_TONE_UNDER_SOUND = 0.005;

export type Span = [startMs: number, endMs: number];

/** The silent stretches ffmpeg's silencedetect reported, in milliseconds. One still open at the end runs to the end. */
export function silenceSpans(log: string, durationSec: number): Span[] {
  const out: Span[] = [];
  let open: number | null = null;
  for (const line of log.split("\n")) {
    const start = /silence_start:\s*(-?[\d.]+)/.exec(line);
    const end = /silence_end:\s*(-?[\d.]+)/.exec(line);
    if (start) open = Math.max(0, Number(start[1]));
    if (end && open !== null) { out.push([Math.round(open * 1000), Math.round(Number(end[1]) * 1000)]); open = null; }
  }
  if (open !== null && durationSec > open) out.push([Math.round(open * 1000), Math.round(durationSec * 1000)]);
  return out.filter(([from, to]) => to > from);
}

/** What is left when the silence is taken out: the stretches where something is heard. */
export function soundSpans(silence: readonly Span[], durationMs: number): Span[] {
  const out: Span[] = [];
  let at = 0;
  for (const [from, to] of [...silence].sort((a, b) => a[0] - b[0])) {
    if (from > at) out.push([at, Math.min(from, durationMs)]);
    at = Math.max(at, to);
  }
  if (durationMs > at) out.push([at, durationMs]);
  return out.filter(([from, to]) => to - from >= 40);
}

/** The integrated loudness ffmpeg's ebur128 summary reports, or null when the file has no sound to measure. */
export function integratedLoudness(log: string): number | null {
  const summary = log.slice(Math.max(0, log.lastIndexOf("Summary:")));
  const hit = /\bI:\s*(-?[\d.]+)\s*LUFS/.exec(summary);
  const value = hit ? Number(hit[1]) : NaN;
  return Number.isFinite(value) && value > -70 ? value : null;
}

/** The highest true peak the same summary reports (`ebur128=peak=true`), in decibels against full scale, or null when it has none. */
export function truePeakDb(log: string): number | null {
  const summary = log.slice(Math.max(0, log.lastIndexOf("Summary:")));
  const hit = /True peak:\s*Peak:\s*(-?[\d.]+)\s*dBFS/.exec(summary);
  const value = hit ? Number(hit[1]) : NaN;
  return Number.isFinite(value) ? value : null;
}

/**
 * Caption pieces placed on the speech itself. The pieces share the time something is spoken, each by its length in
 * letters, and a pause in the voice is a pause in the captions: a piece ends where its words end, not where the next
 * begins. With no measured speech the pieces share the whole span evenly, as before.
 */
export function placeCaptions(pieces: readonly string[], speech: readonly Span[], spanMs: number): Span[] {
  if (!pieces.length) return [];
  const spans = speech.map(([from, to]) => [Math.max(0, from), Math.min(spanMs, to)] as Span).filter(([from, to]) => to > from);
  const spoken = spans.reduce((sum, [from, to]) => sum + (to - from), 0);
  if (!spans.length || spoken <= 0) return pieces.map((_, i) => [Math.round((spanMs * i) / pieces.length), Math.round((spanMs * (i + 1)) / pieces.length)] as Span);
  const weights = pieces.map((piece) => Math.max(1, piece.replace(/[^\p{L}\p{N}]/gu, "").length));
  const total = weights.reduce((sum, n) => sum + n, 0);
  /** Where a moment of spoken time falls in real time. `end` chooses the close of a span over the start of the next. */
  const real = (voiced: number, end: boolean): number => {
    let left = voiced;
    for (const [from, to] of spans) {
      const length = to - from;
      if (left < length || (end && left === length)) return from + left;
      left -= length;
    }
    return spans[spans.length - 1]![1];
  };
  let used = 0;
  return weights.map((weight) => {
    const from = real((spoken * used) / total, false);
    used += weight;
    const to = real((spoken * used) / total, true);
    return [Math.round(from), Math.max(Math.round(from) + 1, Math.round(to))] as Span;
  });
}

export type SoundMeasures = {
  durationSec: number;
  /** The share of the cut below the silence floor, 0 to 1, and its longest such stretch. */
  silenceShare: number;
  longestSilenceSec: number;
  /** Integrated loudness, or null when the cut has no sound. */
  lufs: number | null;
};

export type SoundExpect = {
  /** The loudness the cut is delivered at. */
  target: number;
  /** A format watched in a feed: its first voice is heard at once. */
  hook: boolean;
  /** When the first voice starts in the cut, or null when nobody speaks. */
  firstVoiceMs: number | null;
  /** Planned lines with no voice in this cut. */
  unvoiced: number;
  /** Talking shots whose voice plays over a mouth that was not made or synced for it. */
  unsynced: number;
  /** The person chose a silent cut, or the format plays its own track. */
  silentByChoice: boolean;
};

export type SoundCheck = { id: "silence" | "loudness" | "hook" | "voice" | "sync"; problem: string };

/** What is wrong with a cut's sound, in plain words. Empty when it is fit to deliver. */
export function soundChecks(measures: SoundMeasures, expect: SoundExpect): SoundCheck[] {
  const out: SoundCheck[] = [];
  if (expect.unvoiced > 0) out.push({ id: "voice", problem: `${expect.unvoiced} spoken ${expect.unvoiced === 1 ? "line has" : "lines have"} no voice in this cut.` });
  if (expect.unsynced > 0) out.push({ id: "sync", problem: `${expect.unsynced} talking ${expect.unsynced === 1 ? "shot is" : "shots are"} not lip synced: the voice plays over a mouth that was not made for it.` });
  if (!expect.silentByChoice && measures.longestSilenceSec >= SILENCE_MIN_SEC) {
    out.push({ id: "silence", problem: `${Math.round(measures.silenceShare * 100)}% of the cut is dead silent, up to ${measures.longestSilenceSec.toFixed(1)} s at a time.` });
  }
  if (measures.lufs !== null && Math.abs(measures.lufs - expect.target) > LOUDNESS_TOLERANCE) {
    out.push({ id: "loudness", problem: `This cut is ${measures.lufs < expect.target ? "quieter" : "louder"} than most videos online.` });
  }
  if (expect.hook && expect.firstVoiceMs !== null && expect.firstVoiceMs > HOOK_VOICE_MS) {
    out.push({ id: "hook", problem: `The first words come at ${(expect.firstVoiceMs / 1000).toFixed(1)} s: this format opens on the voice.` });
  }
  return out;
}

/** How long the end card shows when the captions leave it room, and the least it is ever given. */
export const END_CARD_MS = 2500;
export const END_CARD_MIN_MS = 1200;

/**
 * When the end card shows on the last clip: after the last caption, never with one. It takes the clip's last 2.5 s when
 * the captions are over by then, else what is left after them; when that is too short to read it takes its least, and
 * a caption still on screen ends where the card starts.
 */
export function endCardStart(lengthMs: number, lastCaptionEndMs: number): number {
  const usual = Math.max(0, lengthMs - END_CARD_MS);
  if (lastCaptionEndMs <= usual) return usual;
  return lengthMs - lastCaptionEndMs >= END_CARD_MIN_MS ? lastCaptionEndMs : Math.max(0, lengthMs - END_CARD_MIN_MS);
}

type TimedText = { id: string; startMs: number; endMs: number };
const isCaption = (row: TimedText) => row.id.startsWith("caption-");
/** The id of the end card among a clip's texts. */
export const END_CARD_ID = "end-card";

/**
 * The one place the end card is timed. Given a clip's final texts, whatever made its captions (a voice track
 * when the cut is planned, the clip's own speech measured at the join), the card starts after the last caption and
 * never shares the screen with one: a caption still up ends where the card starts, and one wholly inside it goes.
 * Texts with no end card among them come back as they are.
 */
export function placeEndCard<T extends TimedText>(texts: readonly T[], lengthMs: number): T[] {
  const card = texts.find((row) => row.id === END_CARD_ID);
  if (!card || !(lengthMs > 0)) return [...texts];
  const others = texts.filter((row) => row !== card);
  const from = endCardStart(lengthMs, Math.max(0, ...others.filter(isCaption).map((row) => row.endMs)));
  const kept = others.flatMap((row) => (!isCaption(row) || row.endMs <= from ? [row] : row.startMs < from ? [{ ...row, endMs: from }] : []));
  return [...kept, { ...card, startMs: from, endMs: lengthMs }];
}

/**
 * When the first word is heard in a cut, from speech measured on any route: each row is where a sound starts in
 * the cut and the speech measured inside it. Null when no speech was measured anywhere.
 */
export function firstSpeechMs(rows: ReadonlyArray<{ startMs: number; speech: readonly Span[] }>): number | null {
  const starts = rows.flatMap((row) => (row.speech.length ? [row.startMs + Math.min(...row.speech.map(([from]) => from))] : []));
  return starts.length ? Math.max(0, Math.round(Math.min(...starts))) : null;
}
