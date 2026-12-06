import { spawn } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RECAST_PREPARE_CRF, RECAST_PREPARE_FPS, RiffError } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { countVideoFrames } from "../ffmpeg/recast.js";
import type { FaceFrame } from "./track.js";

const FAIL = () => new RiffError("internal", "The edit failed.", "Reshoot the failed shot, then export again.");

const TESSELLATION = { r: 50, g: 170, b: 205 };
const LIPS = { r: 255, g: 135, b: 100 };
const EYES = { r: 130, g: 255, b: 150 };

const LIP_RING = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185];
const LEFT_EYE = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246];
const RIGHT_EYE = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398];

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

function plot(buf: Uint8Array, width: number, height: number, x: number, y: number, rgb: { r: number; g: number; b: number }, thickness: number): void {
  const r = Math.max(1, thickness);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      if (dx * dx + dy * dy > r * r) continue;
      const px = Math.round(x) + dx;
      const py = Math.round(y) + dy;
      if (px < 0 || py < 0 || px >= width || py >= height) continue;
      const i = (py * width + px) * 3;
      buf[i] = rgb.r;
      buf[i + 1] = rgb.g;
      buf[i + 2] = rgb.b;
    }
  }
}

function drawLine(
  buf: Uint8Array,
  width: number,
  height: number,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  rgb: { r: number; g: number; b: number },
  thickness: number,
): void {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0)));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    plot(buf, width, height, x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, rgb, thickness);
  }
}

function ring(indices: number[]): Array<[number, number]> {
  return indices.map((id, i) => [id, indices[(i + 1) % indices.length]!]);
}

function nearestPairs(points: Array<{ x: number; y: number }>): Array<[number, number]> {
  const pairs: Array<[number, number]> = [];
  const seen = new Set<string>();
  for (let i = 0; i < points.length; i++) {
    const a = points[i]!;
    const best: Array<{ j: number; d: number }> = [];
    for (let j = 0; j < points.length; j++) {
      if (i === j) continue;
      const b = points[j]!;
      const d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
      best.push({ j, d });
    }
    best.sort((l, r) => l.d - r.d);
    for (const hit of best.slice(0, 2)) {
      const key = i < hit.j ? `${i}:${hit.j}` : `${hit.j}:${i}`;
      if (seen.has(key)) continue;
      seen.add(key);
      pairs.push([i, hit.j]);
    }
  }
  return pairs;
}

function sampleAt(samples: FaceFrame[], tSec: number): FaceFrame | undefined {
  return samples.reduce<FaceFrame | undefined>(
    (nearest, sample) => (!nearest || Math.abs(sample.tSec - tSec) < Math.abs(nearest.tSec - tSec) ? sample : nearest),
    undefined,
  );
}

function drawFace(buf: Uint8Array, width: number, height: number, face: { x: number; y: number; landmarks?: Array<{ x: number; y: number }> }): void {
  const points = face.landmarks?.length
    ? face.landmarks.map((p) => ({ x: p.x * width, y: p.y * height }))
    : [
        { x: face.x * width, y: face.y * height },
        { x: face.x * width - 8, y: face.y * height + 10 },
        { x: face.x * width + 8, y: face.y * height + 10 },
      ];
  for (const [a, b] of nearestPairs(points)) {
    const p = points[a];
    const q = points[b];
    if (!p || !q) continue;
    drawLine(buf, width, height, p.x, p.y, q.x, q.y, TESSELLATION, 1);
  }
  if (face.landmarks && face.landmarks.length >= 400) {
    for (const [a, b] of ring(LIP_RING)) {
      const p = face.landmarks[a];
      const q = face.landmarks[b];
      if (!p || !q) continue;
      drawLine(buf, width, height, p.x * width, p.y * height, q.x * width, q.y * height, LIPS, 2);
    }
    for (const indices of [LEFT_EYE, RIGHT_EYE]) {
      for (const [a, b] of ring(indices)) {
        const p = face.landmarks[a];
        const q = face.landmarks[b];
        if (!p || !q) continue;
        drawLine(buf, width, height, p.x * width, p.y * height, q.x * width, q.y * height, EYES, 2);
      }
    }
    return;
  }
  plot(buf, width, height, face.x * width, face.y * height + height * 0.04, LIPS, 2);
  plot(buf, width, height, face.x * width - 6, face.y * height - 4, EYES, 2);
  plot(buf, width, height, face.x * width + 6, face.y * height - 4, EYES, 2);
}

/** Draw landmark tessellation, lips, and eyes onto every prepared frame. */
export async function overlayMesh(opts: {
  videoPath: string;
  samples: FaceFrame[];
  outputPath: string;
  tmp: string;
}): Promise<void> {
  const probe = await probeMedia(opts.videoPath);
  const width = probe.width ?? 0;
  const height = probe.height ?? 0;
  if (width < 2 || height < 2) throw FAIL();
  const fps = probe.fps && probe.fps > 0 ? probe.fps : RECAST_PREPARE_FPS;
  const frames = await countVideoFrames(opts.videoPath);
  const rawPath = join(opts.tmp, "mesh-src.rgb");
  await run(["-y", "-i", opts.videoPath, "-f", "rawvideo", "-pix_fmt", "rgb24", rawPath]);
  const raw = await readFile(rawPath);
  const stride = width * height * 3;
  if (raw.byteLength < stride) throw FAIL();
  const count = Math.min(frames, Math.floor(raw.byteLength / stride));
  if (count < 1) throw FAIL();
  const drawn = Buffer.from(raw.subarray(0, count * stride));
  for (let i = 0; i < count; i++) {
    const frame = drawn.subarray(i * stride, (i + 1) * stride);
    const hit = sampleAt(opts.samples, i / fps);
    for (const face of hit?.faces ?? []) drawFace(frame, width, height, face);
  }
  const drawnPath = join(opts.tmp, "mesh-drawn.rgb");
  await writeFile(drawnPath, drawn);
  await run([
    "-y",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "rgb24",
    "-s",
    `${width}x${height}`,
    "-framerate",
    String(fps),
    "-i",
    drawnPath,
    "-frames:v",
    String(count),
    "-an",
    "-c:v",
    "libx264",
    "-pix_fmt",
    "yuv420p",
    "-crf",
    String(RECAST_PREPARE_CRF),
    opts.outputPath,
  ]);
}
