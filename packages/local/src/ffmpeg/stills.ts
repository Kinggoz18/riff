import { spawn } from "node:child_process";
import { mkdir, readdir } from "node:fs/promises";
import path from "node:path";
import { FRAME_SAMPLE_FPS, FRAME_SAMPLE_MAX, RiffError } from "@riff/core";
import { resolveFfmpeg } from "./bin.js";
import { probeMedia } from "./poster.js";

const FAIL = () => new RiffError("internal", "The edit failed.", "Reshoot the failed shot, then export again.");

export async function extractStills(opts: {
  inputPath: string;
  outputDir: string;
  fps?: number;
  maxFrames?: number;
  maxSide?: number;
}): Promise<string[]> {
  const fps = opts.fps ?? FRAME_SAMPLE_FPS;
  const max = opts.maxFrames ?? FRAME_SAMPLE_MAX;
  await mkdir(opts.outputDir, { recursive: true });
  const pattern = path.join(opts.outputDir, "frame_%04d.png");
  const bin = resolveFfmpeg();
  const scale = opts.maxSide ? `,scale='if(gte(iw,ih),min(iw,${opts.maxSide}),-2)':'if(gte(iw,ih),-2,min(ih,${opts.maxSide}))'` : "";
  const args = ["-y", "-i", opts.inputPath, "-vf", `fps=${fps}${scale}`, "-frames:v", String(max), pattern];
  await new Promise<void>((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code !== 0) reject(FAIL());
      else resolve();
    });
  });
  return (await readdir(opts.outputDir))
    .filter((name) => name.startsWith("frame_") && name.endsWith(".png"))
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((name) => path.join(opts.outputDir, name));
}

export const QA_FRAME_PERCENTS = [0.1, 0.5, 0.9] as const;

function run(bin: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, { stdio: ["ignore", "pipe", "pipe"] });
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code !== 0) reject(FAIL());
      else resolve();
    });
  });
}

/** Three stills at 10/50/90% of duration. Worker-only; never on a request path. */
export async function extractPercentFrames(opts: {
  inputPath: string;
  outputDir: string;
  percents?: readonly number[];
}): Promise<string[]> {
  const percents = opts.percents ?? QA_FRAME_PERCENTS;
  const probe = await probeMedia(opts.inputPath);
  if (probe.durationSec === null || !(probe.durationSec > 0)) throw FAIL();
  await mkdir(opts.outputDir, { recursive: true });
  const bin = resolveFfmpeg();
  const paths: string[] = [];
  for (let i = 0; i < percents.length; i++) {
    const at = Math.max(0, probe.durationSec * (percents[i] ?? 0));
    const out = path.join(opts.outputDir, `frame_${String(i + 1).padStart(2, "0")}.png`);
    await run(bin, ["-y", "-ss", at.toFixed(3), "-i", opts.inputPath, "-frames:v", "1", out]);
    paths.push(out);
  }
  return paths;
}

/** Stills at the given seconds, in order. Worker-only; never on a request path. */
export async function extractFramesAt(opts: { inputPath: string; outputDir: string; times: readonly number[] }): Promise<string[]> {
  await mkdir(opts.outputDir, { recursive: true });
  const bin = resolveFfmpeg();
  const paths: string[] = [];
  for (let i = 0; i < opts.times.length; i++) {
    const out = path.join(opts.outputDir, `frame_${String(i + 1).padStart(3, "0")}.png`);
    await run(bin, ["-y", "-ss", Math.max(0, opts.times[i]!).toFixed(3), "-i", opts.inputPath, "-frames:v", "1", out]);
    paths.push(out);
  }
  return paths;
}
