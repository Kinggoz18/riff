import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import {
  RECAST_GUIDE_AUDIO_BITRATE,
  RECAST_HOLD_MIN_SEC,
  RECAST_PREPARE_CRF,
  RECAST_PREPARE_FPS,
  RECAST_PREPARE_LONG_SIDE,
  recastHoldPlan,
  RiffError,
  type RecastAudioExport,
} from "@riff/core";
import { resolveFfmpeg, resolveFfprobe, resolveRubberband, vocalPitchKind } from "./bin.js";
import { probeMedia } from "./poster.js";

const FAIL = () => new RiffError("internal", "The edit failed.", "Reshoot the failed shot, then export again.");
const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");
const NO_AUDIO = () => new RiffError("invalid_input", "This clip has no audio.", "Use a clip with a soundtrack.");
const HOLD_FAIL = () =>
  new RiffError("invalid_input", "The output length does not match the source.", "Reshoot.");
const MISMATCH = () =>
  new RiffError("internal", "A guide clip did not keep the prepared size and frame count.", "Reshoot.");

const PITCH_RATIO = 2 ** (3 / 12);

export function pitchFilterArgs(): string {
  if (vocalPitchKind() === "rubberband") return "rubberband=pitch=3:tempo=1";
  return `asetrate=44100*${PITCH_RATIO},aresample=44100,atempo=${1 / PITCH_RATIO}`;
}

function runFfmpeg(args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "pipe"] });
    const onAbort = () => {
      child.kill("SIGKILL");
      reject(CANCELLED());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve();
      else reject(FAIL());
    });
  });
}

function runBin(bin: string, args: string[], signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    const onAbort = () => {
      child.kill("SIGKILL");
      reject(CANCELLED());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (code === 0) resolve();
      else reject(FAIL());
    });
  });
}

async function ffprobeText(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfprobe(), args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    child.stdout?.on("data", (c: Buffer) => {
      stdout += c.toString("utf8");
    });
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code === 0) resolve(stdout.trim());
      else reject(FAIL());
    });
  });
}

export async function countVideoFrames(inputPath: string): Promise<number> {
  const listed = await ffprobeText([
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=nb_frames",
    "-of",
    "csv=p=0",
    inputPath,
  ]);
  const n = Number(listed.split("\n")[0] ?? "");
  if (Number.isFinite(n) && n > 0) return n;
  const counted = await ffprobeText([
    "-v",
    "error",
    "-count_frames",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=nb_read_frames",
    "-of",
    "csv=p=0",
    inputPath,
  ]);
  const frames = Number(counted.split("\n")[0] ?? "");
  if (!Number.isFinite(frames) || frames < 1) throw FAIL();
  return frames;
}

export async function assertSamePreparedGeometry(preparedPath: string, otherPath: string): Promise<void> {
  const prepared = await probeMedia(preparedPath);
  const other = await probeMedia(otherPath);
  if (prepared.width !== other.width || prepared.height !== other.height) throw MISMATCH();
  if ((await countVideoFrames(preparedPath)) !== (await countVideoFrames(otherPath))) throw MISMATCH();
}

/** Copy the original mix. Do not re-encode unless the container cannot copy. */
export async function extractOriginalAudio(inputPath: string, outputPath: string, signal?: AbortSignal): Promise<void> {
  const probe = await probeMedia(inputPath);
  if (!probe.hasAudio) throw NO_AUDIO();
  try {
    await runFfmpeg(["-y", "-i", inputPath, "-vn", "-acodec", "copy", outputPath], signal);
  } catch {
    await runFfmpeg(["-y", "-i", inputPath, "-vn", "-c:a", "aac", "-ar", "44100", "-ac", "2", outputPath], signal);
  }
}

/** Decode mix or a stem to 44.1 kHz stereo float. */
export async function decodeStereoFloat(inputPath: string, outputPath: string, signal?: AbortSignal): Promise<void> {
  await runFfmpeg(["-y", "-i", inputPath, "-vn", "-ac", "2", "-ar", "44100", "-c:a", "pcm_f32le", outputPath], signal);
}

async function matchAudioLength(inputPath: string, outputPath: string, durationSec: number, signal?: AbortSignal): Promise<void> {
  await runFfmpeg(
    ["-y", "-i", inputPath, "-af", `apad,atrim=0:${durationSec.toFixed(4)}`, "-c:a", "pcm_f32le", "-ar", "44100", "-ac", "2", outputPath],
    signal,
  );
}

/** Pitch vocals +3 semitones with timing unchanged. */
export async function pitchVocals(inputPath: string, outputPath: string, signal?: AbortSignal): Promise<void> {
  const probe = await probeMedia(inputPath);
  const duration = probe.durationSec ?? probe.audioDurationSec ?? 0;
  const cli = resolveRubberband();
  const raw = inputPath.endsWith(".wav") ? inputPath : `${outputPath}.raw.wav`;
  if (raw !== inputPath) await decodeStereoFloat(inputPath, raw, signal);
  const pitched = `${outputPath}.pitched.wav`;
  if (cli) {
    await runBin(cli, ["--fine", "--pitch", "3", "--time", "1", raw, pitched], signal);
  } else {
    await runFfmpeg(["-y", "-i", raw, "-af", pitchFilterArgs(), "-c:a", "pcm_f32le", "-ar", "44100", "-ac", "2", pitched], signal);
  }
  if (duration > 0) await matchAudioLength(pitched, outputPath, duration, signal);
  else await runFfmpeg(["-y", "-i", pitched, "-c:a", "pcm_f32le", outputPath], signal);
}

/** 24 fps nearest-previous, longest side 960 unless the caller raises it, Lanczos, even, crf 18, silent. */
export async function prepareClip(
  inputPath: string,
  outputPath: string,
  opts: { longSide?: number; fps?: number; allowUpscale?: boolean; signal?: AbortSignal } = {},
): Promise<void> {
  const long = opts.longSide ?? RECAST_PREPARE_LONG_SIDE;
  const fps = opts.fps ?? RECAST_PREPARE_FPS;
  const probe = await probeMedia(inputPath);
  const duration = probe.durationSec ?? 0;
  const frames = Math.max(1, Math.round(duration * fps));
  const width = opts.allowUpscale ? String(long) : `min(iw,${long})`;
  const height = opts.allowUpscale ? String(long) : `min(ih,${long})`;
  const vf = [
    `fps=${fps}:round=down`,
    `scale='if(gte(iw,ih),${width},-2)':'if(gte(iw,ih),-2,${height})':flags=lanczos`,
    "scale=trunc(iw/2)*2:trunc(ih/2)*2",
    "setsar=1",
  ].join(",");
  await runFfmpeg(
    [
      "-y",
      "-i",
      inputPath,
      "-an",
      "-vf",
      vf,
      "-frames:v",
      String(frames),
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      String(RECAST_PREPARE_CRF),
      outputPath,
    ],
    opts.signal,
  );
}

/** Mux pitched vocals into the silent guide as AAC 192 kbps 44.1 kHz stereo. */
export async function embedGuideVocals(opts: {
  videoPath: string;
  vocalsPath: string;
  outputPath: string;
  signal?: AbortSignal;
}): Promise<void> {
  await runFfmpeg(
    [
      "-y",
      "-i",
      opts.videoPath,
      "-i",
      opts.vocalsPath,
      "-c:v",
      "copy",
      "-c:a",
      "aac",
      "-b:a",
      RECAST_GUIDE_AUDIO_BITRATE,
      "-ar",
      "44100",
      "-ac",
      "2",
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      opts.outputPath,
    ],
    opts.signal,
  );
}

export async function holdLastFrame(opts: {
  videoPath: string;
  outputPath: string;
  targetFrames: number;
  fps?: number;
  signal?: AbortSignal;
}): Promise<void> {
  const fps = opts.fps ?? RECAST_PREPARE_FPS;
  const current = await countVideoFrames(opts.videoPath);
  const extra = Math.max(0, opts.targetFrames - current);
  if (extra === 0) {
    await runFfmpeg(["-y", "-i", opts.videoPath, "-c", "copy", opts.outputPath], opts.signal);
    return;
  }
  await runFfmpeg(
    [
      "-y",
      "-i",
      opts.videoPath,
      "-vf",
      `tpad=stop_mode=clone:stop_duration=${(extra / fps).toFixed(4)}`,
      "-frames:v",
      String(opts.targetFrames),
      "-an",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      "-crf",
      String(RECAST_PREPARE_CRF),
      opts.outputPath,
    ],
    opts.signal,
  );
}

/** Drop generated audio and copy original packets when the container allows it. */
export async function muxOriginalAudio(
  videoPath: string,
  audioPath: string,
  outputPath: string,
  signal?: AbortSignal,
): Promise<void> {
  try {
    await runFfmpeg(
      ["-y", "-i", videoPath, "-i", audioPath, "-c:v", "copy", "-c:a", "copy", "-map", "0:v:0", "-map", "1:a:0", outputPath],
      signal,
    );
  } catch {
    await runFfmpeg(
      [
        "-y",
        "-i",
        videoPath,
        "-i",
        audioPath,
        "-c:v",
        "copy",
        "-c:a",
        "aac",
        "-b:a",
        RECAST_GUIDE_AUDIO_BITRATE,
        "-ar",
        "44100",
        "-ac",
        "2",
        "-map",
        "0:v:0",
        "-map",
        "1:a:0",
        outputPath,
      ],
      signal,
    );
  }
}

async function sliceAudio(input: string, output: string, startSec: number, durationSec: number, signal?: AbortSignal): Promise<void> {
  try {
    await runFfmpeg(
      ["-y", "-ss", String(startSec), "-t", String(durationSec), "-i", input, "-c", "copy", output],
      signal,
    );
  } catch {
    await runFfmpeg(
      ["-y", "-ss", String(startSec), "-t", String(durationSec), "-i", input, "-c:a", "aac", "-b:a", RECAST_GUIDE_AUDIO_BITRATE, "-ar", "44100", "-ac", "2", output],
      signal,
    );
  }
}

export async function restoreOriginalAudio(opts: {
  videoPath: string;
  originalPath: string;
  vocalsPath: string;
  audioExport: RecastAudioExport;
  outputPath: string;
  sourceSec: number;
  audioStartSec?: number;
  signal?: AbortSignal;
}): Promise<string> {
  const mix =
    opts.audioExport === "full"
      ? existsSync(opts.originalPath)
        ? opts.originalPath
        : null
      : existsSync(opts.vocalsPath)
        ? opts.vocalsPath
        : existsSync(opts.originalPath)
          ? opts.originalPath
          : null;
  const probe = await probeMedia(opts.videoPath);
  const outputSec = probe.videoDurationSec ?? probe.durationSec ?? 0;
  const plan = recastHoldPlan(opts.sourceSec, outputSec);
  if (plan.action === "fail") throw HOLD_FAIL();
  let picture = opts.videoPath;
  if (plan.action === "hold") {
    const held = `${opts.outputPath}.held.mp4`;
    await holdLastFrame({ videoPath: opts.videoPath, outputPath: held, targetFrames: plan.targetFrames, signal: opts.signal });
    const heldProbe = await probeMedia(held);
    const heldSec = heldProbe.videoDurationSec ?? heldProbe.durationSec ?? 0;
    if (opts.sourceSec - heldSec > RECAST_HOLD_MIN_SEC) throw HOLD_FAIL();
    picture = held;
  }
  if (!mix) return picture;
  let audio = mix;
  if (opts.audioStartSec !== undefined) {
    const sliced = `${opts.outputPath}.slice.m4a`;
    const pictureSec = (await probeMedia(picture)).videoDurationSec ?? (await probeMedia(picture)).durationSec ?? outputSec;
    await sliceAudio(mix, sliced, opts.audioStartSec, pictureSec, opts.signal);
    audio = sliced;
  }
  await muxOriginalAudio(picture, audio, opts.outputPath, opts.signal);
  return opts.outputPath;
}

/** Voice uses the unpitched vocals stem. Full uses the original mix. Missing mix leaves the video as-is. */
export async function muxChosenAudio(opts: {
  videoPath: string;
  originalPath: string;
  vocalsPath: string;
  audioExport: RecastAudioExport;
  outputPath: string;
  sourceSec?: number;
  audioStartSec?: number;
  signal?: AbortSignal;
}): Promise<string> {
  return restoreOriginalAudio({
    videoPath: opts.videoPath,
    originalPath: opts.originalPath,
    vocalsPath: opts.vocalsPath,
    audioExport: opts.audioExport,
    outputPath: opts.outputPath,
    sourceSec: opts.sourceSec ?? (await probeMedia(opts.originalPath).then((p) => p.durationSec).catch(() => 0)) ?? 0,
    audioStartSec: opts.audioStartSec,
    signal: opts.signal,
  });
}
