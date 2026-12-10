import { spawn } from "node:child_process";
import { RiffError } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";

const FAIL = () => new RiffError("internal", "The edit failed.", "Reshoot the failed shot, then export again.");
const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

function run(args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "pipe"] });
    const onAbort = () => {
      child.kill("SIGTERM");
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => {
      signal?.removeEventListener("abort", onAbort);
      reject(FAIL());
    });
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) reject(CANCELLED());
      else if (code === 0) resolve();
      else reject(FAIL());
    });
  });
}

/** Cut a local file to [inMs, outMs). outMs null means the end. Copy first, then encode. */
export async function trimClip(
  input: string,
  output: string,
  inMs: number,
  outMs: number | null,
  signal?: AbortSignal,
): Promise<void> {
  const ss = Math.max(0, inMs) / 1000;
  const timed = (audio: boolean): string[] => {
    const args = ["-y", "-i", input, "-ss", ss.toFixed(3)];
    if (outMs !== null) args.push("-to", (Math.max(inMs + 1, outMs) / 1000).toFixed(3));
    args.push("-c:v", "libx264", "-pix_fmt", "yuv420p");
    if (audio) args.push("-c:a", "aac");
    else args.push("-an");
    args.push("-movflags", "+faststart", output);
    return args;
  };
  try {
    await run(timed(true), signal);
  } catch (e) {
    if (e instanceof RiffError && e.code === "cancelled") throw e;
    await run(timed(false), signal);
  }
}

/**
 * Drops a clip's first frame, and the same length of sound, so a continue join does not hold one frame twice:
 * the clip was made from the previous clip's last frame, which the cut already shows.
 */
export async function dropFirstFrame(input: string, output: string, fps: number, hasAudio: boolean, signal?: AbortSignal): Promise<void> {
  const frameSec = 1 / (fps > 0 ? fps : 30);
  const args = ["-y", "-i", input, "-map", "0:v:0", "-vf", "trim=start_frame=1,setpts=PTS-STARTPTS", "-c:v", "libx264", "-pix_fmt", "yuv420p"];
  if (hasAudio) args.push("-map", "0:a:0", "-af", `atrim=start=${frameSec.toFixed(4)},asetpts=PTS-STARTPTS`, "-c:a", "aac");
  else args.push("-an");
  args.push("-movflags", "+faststart", output);
  await run(args, signal);
}

/** Cut a sound file to [inMs, outMs) as AAC. outMs null means the end. */
export async function trimAudio(input: string, output: string, inMs: number, outMs: number | null, signal?: AbortSignal): Promise<void> {
  const args = ["-y", "-i", input, "-ss", (Math.max(0, inMs) / 1000).toFixed(3)];
  if (outMs !== null) args.push("-to", (Math.max(inMs + 1, outMs) / 1000).toFixed(3));
  args.push("-vn", "-c:a", "aac", output);
  await run(args, signal);
}

/** Lay a transparent WebM over a flat colour and write an ordinary H.264 clip, keeping any sound. */
export async function flattenAlpha(input: string, output: string, background: string, width: number, height: number, signal?: AbortSignal): Promise<void> {
  const colour = /^#[0-9a-f]{6}$/i.test(background) ? background.slice(1) : "000000";
  const w = Math.max(2, Math.round(width / 2) * 2), h = Math.max(2, Math.round(height / 2) * 2);
  const base = ["-y", "-c:v", "libvpx-vp9", "-i", input, "-f", "lavfi", "-i", `color=c=0x${colour}:s=${w}x${h}:r=30`, "-filter_complex", "[0:v]format=rgba[fg];[1:v][fg]overlay=shortest=1:format=auto,format=yuv420p[v]", "-map", "[v]"];
  const tail = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", output];
  try {
    await run([...base, "-map", "0:a?", "-c:a", "aac", ...tail], signal);
  } catch (e) {
    if (e instanceof RiffError && e.code === "cancelled") throw e;
    await run([...base, "-an", ...tail], signal);
  }
}

/**
 * A photo as a clip of `durationMs`, at its own size (made even), over `background` where it is transparent (a cutout), at
 * 30 frames a second and with no sound, so the edit treats it like any other clip.
 */
export async function stillToClip(input: string, output: string, durationMs: number, background: string, width: number, height: number, signal?: AbortSignal): Promise<void> {
  const colour = /^#[0-9a-f]{6}$/i.test(background) ? background.slice(1) : "000000";
  const w = Math.max(2, Math.round(width / 2) * 2), h = Math.max(2, Math.round(height / 2) * 2);
  await run(["-y", "-f", "lavfi", "-i", `color=c=0x${colour}:s=${w}x${h}:r=30`, "-loop", "1", "-framerate", "30", "-i", input,
    "-filter_complex", `[1:v]scale=${w}:${h},format=rgba[fg];[0:v][fg]overlay=0:0:format=auto,format=yuv420p[v]`, "-map", "[v]",
    "-t", (Math.max(1, durationMs) / 1000).toFixed(3), "-r", "30", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart", output], signal);
}

/**
 * A photo laid over the edit as a clip of `durationMs` that keeps its transparency (VP9 with alpha in WebM), at its own size
 * made even, so the overlay track places it like any transparent clip.
 */
export async function stillToOverlay(input: string, output: string, durationMs: number, signal?: AbortSignal): Promise<void> {
  await run(["-y", "-loop", "1", "-framerate", "30", "-i", input, "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuva420p",
    "-t", (Math.max(1, durationMs) / 1000).toFixed(3), "-r", "30", "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p", "-b:v", "0", "-crf", "30", "-an", output], signal);
}

/**
 * A voice laid into a sound of a set length: silence up to `startMs`, the voice, then silence to `totalSec`. A voice that
 * would run past the end is kept whole from the start it fits at. Mono or stereo as it came, 48 kHz WAV.
 */
export async function placeVoice(input: string, output: string, startMs: number, totalSec: number, signal?: AbortSignal): Promise<void> {
  const delay = Math.max(0, Math.round(startMs));
  await run(["-y", "-i", input, "-vn", "-af", `aresample=48000,adelay=${delay}:all=1,apad=whole_dur=${totalSec.toFixed(3)}`, "-t", totalSec.toFixed(3), "-c:a", "pcm_s16le", output], signal);
}
