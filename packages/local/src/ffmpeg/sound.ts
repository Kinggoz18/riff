import { spawn } from "node:child_process";
import { rename, rm } from "node:fs/promises";
import { integratedLoudness, RiffError, silenceSpans, SILENCE_FLOOR_DB, SILENCE_MIN_SEC, soundSpans, truePeakDb, type SoundMeasures, type Span } from "@riff/core";
import { encoderTakes, resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";
import { runFfmpeg } from "./stitch.js";

const FAIL = () => new RiffError("internal", "The sound could not be measured.", "Join the cut again.", { retryable: true });

/** Runs ffmpeg on a file's sound with a filter that only reports, and returns what it reported. */
function listen(input: string, filter: string, signal?: AbortSignal): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), ["-hide_banner", "-nostats", "-i", input, "-vn", "-af", filter, "-f", "null", "-"], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    const onAbort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.stderr.on("data", (chunk: Buffer) => { err += chunk.toString("utf8"); if (err.length > 4_000_000) err = err.slice(-2_000_000); });
    child.on("error", () => { signal?.removeEventListener("abort", onAbort); reject(FAIL()); });
    child.on("close", (code) => { signal?.removeEventListener("abort", onAbort); if (code === 0) resolve(err); else reject(FAIL()); });
  });
}

/**
 * One free local pass over a cut's sound: how much of it is dead silent and how loud it is. A file with no sound at all
 * is all silence and has no loudness.
 */
export async function measureSound(input: string, signal?: AbortSignal): Promise<SoundMeasures> {
  const probe = await probeMedia(input);
  const durationSec = probe.durationSec ?? 0;
  if (!(durationSec > 0)) throw FAIL();
  if (!probe.hasAudio) return { durationSec, silenceShare: 1, longestSilenceSec: durationSec, lufs: null };
  const log = await listen(input, `silencedetect=noise=${SILENCE_FLOOR_DB}dB:d=${SILENCE_MIN_SEC},ebur128`, signal);
  const silent = silenceSpans(log, durationSec);
  const total = silent.reduce((sum, [from, to]) => sum + (to - from), 0) / 1000;
  return {
    durationSec,
    silenceShare: Math.min(1, Math.round((total / durationSec) * 1000) / 1000),
    longestSilenceSec: Math.round(Math.max(0, ...silent.map(([from, to]) => to - from)) / 10) / 100,
    lufs: integratedLoudness(log),
  };
}

/**
 * Where someone is speaking in a sound: the stretches that are not quiet in the band a voice sits in. Free and local;
 * it finds when words are said, not which words. Empty when the file has no sound or nothing is heard.
 */
export async function speechSpans(input: string, signal?: AbortSignal): Promise<Span[]> {
  const probe = await probeMedia(input);
  const durationSec = probe.durationSec ?? 0;
  if (!(durationSec > 0) || !probe.hasAudio) return [];
  const log = await listen(input, "highpass=f=180,lowpass=f=3800,silencedetect=noise=-34dB:d=0.16", signal);
  const spans = soundSpans(silenceSpans(log, durationSec), Math.round(durationSec * 1000));
  // All of it "speech" means nothing was told apart (a constant bed, music): no times to follow.
  return spans.length === 1 && spans[0]![0] === 0 && spans[0]![1] >= durationSec * 1000 - 50 && durationSec > 1.5 ? [] : spans;
}

/** What a film's sound measures as it comes out of the encoder: no true peak over this, and this near the loudness asked for. */
const COMES_OUT = { peakDb: -1, nearLu: 0.4 } as const;
/** Where peaks are held before the encoder at first, the most one try holds them under the last, and how many tries there are. */
const HELD = { firstDb: -2, stepDb: 3, tries: 5 } as const;

/**
 * How a film's sound is encoded. Left to itself the encoder put a film's peaks 2.3 dB over what it was given; like this, 0.2 dB. It no
 * longer makes the high sounds of both sides out of one to save bits, and it takes the coder meant for such a rate, which is nearer the
 * sound and twice as quick. The film grows by about a hundredth. An option this ffmpeg does not have is left out.
 */
export const filmSound = (takes: (option: string) => boolean = (option) => encoderTakes("aac", option)): string[] =>
  ["-c:a", "aac", "-b:a", "192k", ...(takes("aac_is") ? ["-aac_is", "0"] : []), ...(takes("aac_coder") ? ["-aac_coder", "fast"] : []), "-ar", "48000", "-ac", "2"];
/** A sound that starts after its picture is given that silence, so it keeps its place in a file of its own. */
export const FROM_ZERO = "aresample=async=1:first_pts=0";

/**
 * Encodes a file's sound, moved by `gainDb`, so that its peaks are right as they come out and not only as they go in. An encoder adds to
 * the peaks it is given, a few tenths of a decibel to one sound and three decibels to the next, so every try is listened to: one that
 * is over holds its peaks that much lower the next time, and one that is off `target`, where there is one, is moved by the rest. One
 * gain moves the whole sound and the hold lets go within a moment, so nothing quiet is lifted against what is loud. Where no try is
 * right, the best of them is kept.
 */
export async function encodeHeld(input: string, output: string, gainDb: number, opts: { target?: number; signal?: AbortSignal } = {}): Promise<void> {
  const tries: Array<{ file: string; over: number; off: number }> = [];
  let gain = gainDb, hold: number = HELD.firstDb;
  try {
    while (tries.length < HELD.tries) {
      const made = { file: `${output}.${tries.length}.m4a`, over: Infinity, off: Infinity };
      tries.push(made);
      await runFfmpeg(["-y", "-i", input, "-vn", "-af", `${FROM_ZERO},volume=${gain.toFixed(2)}dB,alimiter=limit=${(10 ** (hold / 20)).toFixed(4)}:level=false`, ...filmSound(), made.file], { signal: opts.signal });
      const heard = await runFfmpeg(["-hide_banner", "-nostats", "-i", made.file, "-af", "ebur128=peak=true", "-f", "null", "-"], { signal: opts.signal });
      const lufs = integratedLoudness(heard), short = opts.target === undefined || lufs === null ? 0 : opts.target - lufs;
      made.over = Math.max(0, (truePeakDb(heard) ?? COMES_OUT.peakDb) - COMES_OUT.peakDb);
      made.off = Math.abs(short);
      if (made.over === 0 && made.off <= COMES_OUT.nearLu) break;
      if (made.over > 0) hold -= Math.min(HELD.stepDb, made.over + 0.3);
      // Held peaks take back some of what a gain gives, so it is given half as much again.
      gain += short * 1.5;
    }
    const best = tries.reduce((kept, made) => (made.over < kept.over || (made.over === kept.over && made.off < kept.off) ? made : kept));
    await rename(best.file, output);
  } finally {
    await Promise.all(tries.map((made) => rm(made.file, { force: true })));
  }
}

/** One file's picture with another's sound, both copied as they are. */
export async function withSound(picture: string, sound: string, output: string, opts: { faststart?: boolean; signal?: AbortSignal } = {}): Promise<void> {
  await runFfmpeg(["-y", "-i", picture, "-i", sound, "-map", "0:v:0", "-map", "1:a:0", "-c", "copy", ...(opts.faststart ? ["-movflags", "+faststart"] : []), output], { signal: opts.signal });
}

/** Re-encodes only the sound, moved by `gainDb`, its peaks held as they come out of the encoder. The picture is copied as it is. */
export async function applyGain(input: string, output: string, gainDb: number, opts: { faststart?: boolean; signal?: AbortSignal } = {}): Promise<void> {
  const sound = `${output}.m4a`;
  try {
    await encodeHeld(input, sound, gainDb, { signal: opts.signal });
    await withSound(input, sound, output, opts);
  } finally {
    await rm(sound, { force: true });
  }
}
