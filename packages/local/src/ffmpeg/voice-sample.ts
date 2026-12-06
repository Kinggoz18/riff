import { spawn } from "node:child_process";
import { RiffError, VOICE_SAMPLE_GAP_MS, VOICE_SAMPLE_MAX_MS, VOICE_SAMPLE_PAD_MS } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";
import { measureSound, speechSpans } from "./sound.js";

const FAIL = () => new RiffError("internal", "The voice sample could not be cut.", "Try another line or another sound.");

function run(args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "ignore", "ignore"] });
    const onAbort = () => child.kill("SIGTERM");
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => { signal?.removeEventListener("abort", onAbort); reject(FAIL()); });
    child.on("close", (code) => { signal?.removeEventListener("abort", onAbort); if (code === 0) resolve(); else reject(FAIL()); });
  });
}

/**
 * Cuts the spoken part out of a clip or a sound as a voice sample: from where the measured speech starts to where it
 * ends, with a short pad, one channel, as WAV. When `after` names an earlier sample the new line is joined to its end.
 * `maxMs` trims the result (a model's own limit, or the longest sample kept). Null when no speech can be measured.
 */
export async function cutVoiceSample(opts: { inputPath: string; outPath: string; after?: string; maxMs?: number; signal?: AbortSignal }): Promise<{ durationMs: number; speechMs: number } | null> {
  const probe = await probeMedia(opts.inputPath);
  const lengthMs = Math.round((probe.durationSec ?? 0) * 1000);
  if (!probe.hasAudio || !(lengthMs > 0)) return null;
  const speech = await speechSpans(opts.inputPath, opts.signal).catch(() => []);
  // Nothing told apart means one unbroken sound: for a voice line that is the line itself; for a clip it is not a voice.
  if (!speech.length && probe.width) return null;
  // And a sound that is silent from end to end is not a voice either.
  if (!speech.length && (await measureSound(opts.inputPath, opts.signal).catch(() => null))?.silenceShare !== 0) return null;
  const from = speech.length ? Math.max(0, Math.min(...speech.map(([start]) => start)) - VOICE_SAMPLE_PAD_MS) : 0;
  const to = speech.length ? Math.min(lengthMs, Math.max(...speech.map(([, end]) => end)) + VOICE_SAMPLE_PAD_MS) : lengthMs;
  if (to - from < 300) return null;
  const cap = Math.min(opts.maxMs ?? VOICE_SAMPLE_MAX_MS, VOICE_SAMPLE_MAX_MS);
  const cut = `atrim=start=${(from / 1000).toFixed(3)}:end=${(to / 1000).toFixed(3)},asetpts=PTS-STARTPTS,aresample=44100,aformat=channel_layouts=mono`;
  const tail = ["-t", (cap / 1000).toFixed(3), "-vn", "-c:a", "pcm_s16le", opts.outPath];
  if (opts.after) {
    await run(["-y", "-i", opts.after, "-i", opts.inputPath, "-filter_complex", `[0:a]aresample=44100,aformat=channel_layouts=mono,apad=pad_dur=${(VOICE_SAMPLE_GAP_MS / 1000).toFixed(3)}[a];[1:a]${cut}[b];[a][b]concat=n=2:v=0:a=1[out]`, "-map", "[out]", ...tail], opts.signal);
  } else {
    await run(["-y", "-i", opts.inputPath, "-af", cut, ...tail], opts.signal);
  }
  const made = await probeMedia(opts.outPath);
  const durationMs = Math.round((made.durationSec ?? 0) * 1000);
  if (!(durationMs > 0)) throw FAIL();
  return { durationMs, speechMs: speech.length ? speech.reduce((sum, [start, end]) => sum + (end - start), 0) : to - from };
}
