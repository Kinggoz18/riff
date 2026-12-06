import { spawn } from "node:child_process";
import { integratedLoudness, RiffError, silenceSpans, SILENCE_FLOOR_DB, SILENCE_MIN_SEC, soundSpans, type SoundMeasures, type Span } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";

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

/** Re-encodes only the sound, moved by `gainDb` and held under a true peak of about -1.5 dB. The picture is copied as it is. */
export function applyGain(input: string, output: string, gainDb: number, opts: { faststart?: boolean; signal?: AbortSignal } = {}): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const args = ["-y", "-i", input, "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", "-af", `volume=${gainDb.toFixed(2)}dB,alimiter=limit=0.84:level=false`, "-c:a", "aac", "-ar", "48000", "-ac", "2", ...(opts.faststart ? ["-movflags", "+faststart"] : []), output];
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "ignore", "ignore"] });
    const onAbort = () => child.kill("SIGTERM");
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => { opts.signal?.removeEventListener("abort", onAbort); reject(FAIL()); });
    child.on("close", (code) => { opts.signal?.removeEventListener("abort", onAbort); if (code === 0) resolve(); else reject(FAIL()); });
  });
}
