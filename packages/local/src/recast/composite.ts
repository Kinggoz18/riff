import { spawn } from "node:child_process";
import { RiffError } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { assertMaskTimeline } from "./mask-stats.js";

const FAIL = () => new RiffError("internal", "The edit failed.", "Reshoot the failed shot, then export again.");

function run(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "pipe"] });
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(FAIL());
    });
  });
}

/**
 * Keep original background pixels. Where the people mask is light, use the depth fill.
 * Inputs may be stills or clips of the same size.
 */
export async function compositeKeepBackground(opts: {
  originalPath: string;
  depthPath: string;
  maskPath: string;
  outputPath: string;
}): Promise<void> {
  await run([
    "-y",
    "-i",
    opts.originalPath,
    "-i",
    opts.depthPath,
    "-i",
    opts.maskPath,
    "-filter_complex",
    "[1][0]scale2ref[d][o];[2][o]scale2ref[m][bg];[m]format=gray[ma];[d][ma]alphamerge[fg];[bg][fg]overlay=format=auto",
    "-frames:v",
    "1",
    opts.outputPath,
  ]);
}

export async function compositeKeepBackgroundVideo(opts: {
  originalPath: string;
  depthPath: string;
  maskPath: string;
  outputPath: string;
}): Promise<void> {
  const [source, mask] = await Promise.all([probeMedia(opts.originalPath), probeMedia(opts.maskPath)]);
  assertMaskTimeline(source, mask);
  await run([
    "-y",
    "-i",
    opts.originalPath,
    "-i",
    opts.depthPath,
    "-i",
    opts.maskPath,
    "-filter_complex",
    "[1][0]scale2ref[d][o];[2][o]scale2ref[m][bg];[m]format=gray[ma];[d][ma]alphamerge[fg];[bg][fg]overlay=format=auto",
    "-an",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    ...((source.videoDurationSec ?? source.durationSec) ? ["-t", String(source.videoDurationSec ?? source.durationSec)] : []),
    opts.outputPath,
  ]);
}
