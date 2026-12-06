import { spawn } from "node:child_process";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import { isFullFrameBox, RiffError, type Box } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { probeMedia, type ProbeInfo } from "../ffmpeg/poster.js";
import { extractStills, extractPercentFrames, QA_FRAME_PERCENTS } from "../ffmpeg/stills.js";

const FAIL = () => new RiffError("internal", "The people mask could not be read.", "Reshoot.");
const UNMASKED = () => new RiffError("internal", "Describe saw an unmasked person.", "Reshoot.");

export type GrayImage = { width: number; height: number; pixels: Uint8Array };

function runCapture(args: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout?.on("data", (c: Buffer) => chunks.push(c));
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code !== 0) reject(FAIL());
      else resolve(Buffer.concat(chunks));
    });
  });
}

export async function readGray(path: string): Promise<GrayImage> {
  const probe = await probeMedia(path);
  const width = probe.width ?? 0;
  const height = probe.height ?? 0;
  if (width < 1 || height < 1) throw FAIL();
  const raw = await runCapture(["-y", "-i", path, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "gray", "pipe:1"]);
  if (raw.length < width * height) throw FAIL();
  return { width, height, pixels: Uint8Array.from(raw.subarray(0, width * height)) };
}

export async function scaleGray(path: string, width: number, height: number, dest: string): Promise<GrayImage> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      resolveFfmpeg(),
      ["-y", "-i", path, "-vf", `scale=${width}:${height}`, "-frames:v", "1", dest],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(FAIL());
    });
  });
  return readGray(dest);
}

export function maskCoverage(pixels: Uint8Array, thresh = 16): number {
  if (pixels.length === 0) return 0;
  let n = 0;
  for (const p of pixels) if (p > thresh) n += 1;
  return n / pixels.length;
}

type Blob = { area: number; minX: number; maxX: number; minY: number; maxY: number; pixels: number[] };

function blobs(pixels: Uint8Array, width: number, height: number, thresh = 16): Blob[] {
  const seen = new Uint8Array(pixels.length);
  const out: Blob[] = [];
  const stack: number[] = [];
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i]! <= thresh || seen[i]) continue;
    const blob: Blob = { area: 0, minX: width, maxX: 0, minY: height, maxY: 0, pixels: [] };
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p] || pixels[p]! <= thresh) continue;
      seen[p] = 1;
      blob.area += 1;
      blob.pixels.push(p);
      const x = p % width;
      const y = (p / width) | 0;
      blob.minX = Math.min(blob.minX, x);
      blob.maxX = Math.max(blob.maxX, x);
      blob.minY = Math.min(blob.minY, y);
      blob.maxY = Math.max(blob.maxY, y);
      if (x > 0) stack.push(p - 1);
      if (x + 1 < width) stack.push(p + 1);
      if (y > 0) stack.push(p - width);
      if (y + 1 < height) stack.push(p + width);
    }
    out.push(blob);
  }
  return out;
}

/** Drop tiny or thin mask fragments. A large person who touches the frame edge stays. */
export function cleanPeopleMask(pixels: Uint8Array, width: number, height: number, thresh = 16): { pixels: Uint8Array; area: number; dropped: number } {
  const frame = width * height;
  const minArea = frame * 0.03;
  const maxThin = Math.max(6, width * 0.05);
  const next = Uint8Array.from(pixels);
  let dropped = 0;
  for (const blob of blobs(pixels, width, height, thresh)) {
    const thin = blob.maxX - blob.minX + 1 <= maxThin;
    if (blob.area < minArea || thin) {
      dropped += 1;
      for (const p of blob.pixels) next[p] = 0;
    }
  }
  let area = 0;
  for (const p of next) if (p > thresh) area += 1;
  return { pixels: next, area, dropped };
}

export async function writeGray(path: string, width: number, height: number, pixels: Uint8Array): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      resolveFfmpeg(),
      ["-y", "-f", "rawvideo", "-pix_fmt", "gray", "-s", `${width}x${height}`, "-i", "pipe:0", "-frames:v", "1", path],
      { stdio: ["pipe", "pipe", "pipe"] },
    );
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(FAIL());
    });
    child.stdin?.end(Buffer.from(pixels));
  });
}

export function peopleBoxes(pixels: Uint8Array, width: number, height: number, thresh = 16): Box[] {
  const frame = width * height;
  const minArea = frame * 0.03;
  const maxThin = Math.max(6, width * 0.05);
  const out: Box[] = [];
  for (const blob of blobs(pixels, width, height, thresh)) {
    if (blob.area < minArea || blob.maxX - blob.minX + 1 <= maxThin) continue;
    const box: Box = [blob.minX / width, blob.minY / height, (blob.maxX + 1) / width, (blob.maxY + 1) / height];
    if (isFullFrameBox(box)) continue;
    out.push(box);
  }
  return out;
}

export function countInstances(pixels: Uint8Array, width: number, height: number, thresh = 16): number {
  const seen = new Uint8Array(pixels.length);
  let n = 0;
  const stack: number[] = [];
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i]! <= thresh || seen[i]) continue;
    n += 1;
    stack.push(i);
    while (stack.length) {
      const p = stack.pop()!;
      if (seen[p] || pixels[p]! <= thresh) continue;
      seen[p] = 1;
      const x = p % width;
      const y = (p / width) | 0;
      if (x > 0) stack.push(p - 1);
      if (x + 1 < width) stack.push(p + 1);
      if (y > 0) stack.push(p - width);
      if (y + 1 < height) stack.push(p + width);
    }
  }
  return n;
}

export async function assertPeopleMasked(framePath: string, maskPath: string, tmp: string): Promise<void> {
  const frame = await readGray(framePath);
  const scaled = join(tmp, "mask-scaled.png");
  const mask = await scaleGray(maskPath, frame.width, frame.height, scaled);
  for (let i = 0; i < frame.pixels.length; i++) {
    if (mask.pixels[i]! > 16 && frame.pixels[i]! > 16) throw UNMASKED();
  }
}

function isStillMask(probe: ProbeInfo): boolean {
  // Neither a download suffix nor a short video duration makes a mask a still.
  const imageCodec = ["png", "mjpeg", "webp", "bmp", "tiff"].includes(probe.codec ?? "");
  return imageCodec && (probe.durationSec === null || /(?:image2|_pipe)/.test(probe.formatName ?? ""));
}

/** A video mask follows the source clock; it must not freeze its last frame over a missing tail. */
export function assertMaskTimeline(source: ProbeInfo, mask: ProbeInfo): void {
  if (!isStillMask(mask) && Math.abs((mask.durationSec ?? 0) - (source.durationSec ?? 0)) > Math.max(0.1, 2 / (source.fps || 24))) {
    throw new RiffError("invalid_input", "The people mask does not cover this clip.", "Reshoot to rebuild the motion guide.");
  }
}

export async function samplePeopleMasks(opts: { sourcePath: string; maskPath: string; outputDir: string }): Promise<string[]> {
  const [source, mask] = await Promise.all([probeMedia(opts.sourcePath), probeMedia(opts.maskPath)]);
  assertMaskTimeline(source, mask);
  if (isStillMask(mask)) return QA_FRAME_PERCENTS.map(() => opts.maskPath);
  return extractPercentFrames({ inputPath: opts.maskPath, outputDir: opts.outputDir, percents: QA_FRAME_PERCENTS.map(percent => percent * (source.durationSec! / mask.durationSec!)) });
}

export async function writeSolidMask(path: string, width: number, height: number, lum: number): Promise<void> {
  const w = Math.max(2, width);
  const h = Math.max(2, height);
  const fill = lum >= 128 ? "white" : "black";
  await new Promise<void>((resolve, reject) => {
    const child = spawn(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", `color=c=${fill}:s=${w}x${h}:d=0.04`, "-frames:v", "1", path],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    child.on("error", () => reject(FAIL()));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(FAIL());
    });
  });
}

export async function materializePeopleMask(opts: {
  downloadedPath: string;
  stillPath: string;
  framesDir: string;
}): Promise<{ stillPath: string; frames: string[] }> {
  const probe = await probeMedia(opts.downloadedPath);
  if (isStillMask(probe)) {
    await copyFile(opts.downloadedPath, opts.stillPath);
    return { stillPath: opts.stillPath, frames: [opts.stillPath] };
  }
  await mkdir(opts.framesDir, { recursive: true });
  const frames = await extractStills({ inputPath: opts.downloadedPath, outputDir: opts.framesDir, fps: 24, maxFrames: 24 });
  const first = frames[0];
  if (!first) throw FAIL();
  await copyFile(first, opts.stillPath);
  return { stillPath: opts.stillPath, frames };
}
