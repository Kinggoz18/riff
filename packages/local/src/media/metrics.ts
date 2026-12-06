import { spawn } from "node:child_process";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { probeMedia } from "../ffmpeg/poster.js";

/** A decoded picture: interleaved 8-bit RGB. */
export type Frame = { width: number; height: number; rgb: Uint8Array };

export type Lab = { l: number; a: number; b: number };
export type LabStats = { mean: Lab; std: Lab };

/** Run ffmpeg and collect stdout. Frames are small (a few hundred pixels wide), so the whole output fits in memory. */
function collect(args: string[], signal?: AbortSignal): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "pipe"] });
    const out: Buffer[] = [];
    let err = "";
    signal?.addEventListener("abort", () => child.kill("SIGTERM"), { once: true });
    child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => { err = (err + chunk.toString("utf8")).slice(-2000); });
    child.on("error", reject);
    child.on("close", (code) => (code === 0 ? resolve(Buffer.concat(out)) : reject(new Error(`ffmpeg exited ${code}: ${err.slice(-300)}`))));
  });
}

/**
 * Decode `count` frames spread evenly across a clip (or `fps` frames per second from the start when asked),
 * scaled to `width` pixels wide. Used for measuring, never for output.
 */
export async function sampleFrames(path: string, opts: { count?: number; width?: number; fps?: number; seconds?: number; /** Start reading this many seconds in (consecutive-frame runs only). */ startSec?: number; signal?: AbortSignal } = {}): Promise<Frame[]> {
  const probe = await probeMedia(path);
  const sourceW = probe.width ?? 0;
  const sourceH = probe.height ?? 0;
  if (!sourceW || !sourceH) return [];
  const width = Math.max(16, Math.min(opts.width ?? 160, sourceW)) & ~1;
  const height = Math.max(16, Math.round((sourceH * width) / sourceW)) & ~1;
  const duration = Math.max(0.1, probe.durationSec ?? 1);
  const rate = opts.fps ?? Math.max(0.05, (opts.count ?? 5) / duration);
  const limit = opts.fps ? Math.max(1, Math.round((opts.seconds ?? 2) * opts.fps)) : (opts.count ?? 5);
  const buffer = await collect(
    ["-v", "error", ...(opts.fps && opts.startSec ? ["-ss", opts.startSec.toFixed(3)] : []), "-i", path, "-vf", `fps=${rate},scale=${width}:${height}:flags=bilinear`, "-frames:v", String(limit), "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"],
    opts.signal,
  );
  const size = width * height * 3;
  const frames: Frame[] = [];
  for (let at = 0; at + size <= buffer.length; at += size) frames.push({ width, height, rgb: new Uint8Array(buffer.buffer, buffer.byteOffset + at, size).slice() });
  return frames;
}

/** One picture decoded and scaled to `width` pixels wide, or null when it cannot be read. Used for measuring, never for output. */
export async function readStill(path: string, opts: { width?: number; signal?: AbortSignal } = {}): Promise<Frame | null> {
  const probe = await probeMedia(path);
  const sourceW = probe.width ?? 0;
  const sourceH = probe.height ?? 0;
  if (!sourceW || !sourceH) return null;
  const width = Math.max(16, Math.min(opts.width ?? 320, sourceW)) & ~1;
  const height = Math.max(16, Math.round((sourceH * width) / sourceW)) & ~1;
  const buffer = await collect(["-v", "error", "-i", path, "-vf", `scale=${width}:${height}:flags=bilinear`, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], opts.signal);
  const size = width * height * 3;
  return buffer.length >= size ? { width, height, rgb: new Uint8Array(buffer.buffer, buffer.byteOffset, size).slice() } : null;
}

function srgbToLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** sRGB to CIE Lab (D65). */
export function rgbToLab(r: number, g: number, b: number): Lab {
  const [lr, lg, lb] = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
  const x = (0.4124564 * lr + 0.3575761 * lg + 0.1804375 * lb) / 0.95047;
  const y = 0.2126729 * lr + 0.7151522 * lg + 0.072175 * lb;
  const z = (0.0193339 * lr + 0.119192 * lg + 0.9503041 * lb) / 1.08883;
  const f = (t: number) => (t > 216 / 24389 ? Math.cbrt(t) : (24389 / 27 * t + 16) / 116);
  const [fx, fy, fz] = [f(x), f(y), f(z)];
  return { l: 116 * fy - 16, a: 500 * (fx - fy), b: 200 * (fy - fz) };
}

/** Mean and spread of Lab over frames. */
export function labStats(frames: readonly Frame[]): LabStats {
  let n = 0;
  const sum = { l: 0, a: 0, b: 0 };
  const sq = { l: 0, a: 0, b: 0 };
  for (const frame of frames) {
    for (let i = 0; i < frame.rgb.length; i += 3) {
      const lab = rgbToLab(frame.rgb[i]!, frame.rgb[i + 1]!, frame.rgb[i + 2]!);
      sum.l += lab.l; sum.a += lab.a; sum.b += lab.b;
      sq.l += lab.l * lab.l; sq.a += lab.a * lab.a; sq.b += lab.b * lab.b;
      n += 1;
    }
  }
  if (n === 0) return { mean: { l: 0, a: 0, b: 0 }, std: { l: 0, a: 0, b: 0 } };
  const mean = { l: sum.l / n, a: sum.a / n, b: sum.b / n };
  const std = (key: keyof Lab) => Math.sqrt(Math.max(0, sq[key] / n - mean[key] * mean[key]));
  return { mean, std: { l: std("l"), a: std("a"), b: std("b") } };
}

/** Distance between two clips' average colour, in Lab units. 2 to 3 is just visible. */
export function labShift(a: LabStats, b: LabStats): number {
  return Math.hypot(a.mean.l - b.mean.l, a.mean.a - b.mean.a, a.mean.b - b.mean.b);
}

function luma(frame: Frame): Float64Array {
  const out = new Float64Array(frame.width * frame.height);
  for (let i = 0, p = 0; i < out.length; i += 1, p += 3) out[i] = 0.2126 * frame.rgb[p]! + 0.7152 * frame.rgb[p + 1]! + 0.0722 * frame.rgb[p + 2]!;
  return out;
}

/** Variance of the Laplacian of luma over an optional box (fractions of the frame). Higher is sharper. */
export function sharpness(frame: Frame, box?: { x: number; y: number; w: number; h: number }): number {
  const y = luma(frame);
  const x0 = Math.max(1, Math.floor((box?.x ?? 0) * frame.width));
  const y0 = Math.max(1, Math.floor((box?.y ?? 0) * frame.height));
  const x1 = Math.min(frame.width - 1, Math.ceil(((box?.x ?? 0) + (box?.w ?? 1)) * frame.width));
  const y1 = Math.min(frame.height - 1, Math.ceil(((box?.y ?? 0) + (box?.h ?? 1)) * frame.height));
  let n = 0, sum = 0, sq = 0;
  for (let row = y0; row < y1; row += 1) {
    for (let col = x0; col < x1; col += 1) {
      const i = row * frame.width + col;
      const lap = y[i - 1]! + y[i + 1]! + y[i - frame.width]! + y[i + frame.width]! - 4 * y[i]!;
      sum += lap; sq += lap * lap; n += 1;
    }
  }
  if (n === 0) return 0;
  const mean = sum / n;
  return sq / n - mean * mean;
}

/**
 * Brightness flicker over consecutive frames: how far each frame's mean luma sits from the average of its neighbours,
 * relative to the clip's brightness. A steady clip or a smooth fade scores near 0.
 */
export function flicker(frames: readonly Frame[]): number {
  if (frames.length < 3) return 0;
  const means = frames.map((frame) => {
    const y = luma(frame);
    let s = 0;
    for (let i = 0; i < y.length; i += 1) s += y[i]!;
    return s / y.length;
  });
  const overall = means.reduce((a, b) => a + b, 0) / means.length;
  if (overall < 1) return 0;
  let dev = 0;
  for (let i = 1; i < means.length - 1; i += 1) dev += Math.abs(means[i]! - (means[i - 1]! + means[i + 1]!) / 2);
  return dev / (means.length - 2) / overall;
}

/** Fine-detail energy inside a face box: sharpness of the crop. Falls when a step smears skin. */
export function faceDetail(frame: Frame, box: { x: number; y: number; w: number; h: number }): number {
  return sharpness(frame, box);
}

/** The measures a finishing step is judged on, read from one file. */
export type ClipMetrics = { sharpness: number; flicker: number; lab: LabStats };

export async function measureClip(path: string, signal?: AbortSignal): Promise<ClipMetrics> {
  const spread = await sampleFrames(path, { count: 5, signal });
  const run = await sampleFrames(path, { fps: 12, seconds: 2, width: 96, signal });
  const sharp = spread.length ? spread.reduce((sum, frame) => sum + sharpness(frame), 0) / spread.length : 0;
  return { sharpness: sharp, flicker: flicker(run), lab: labStats(spread) };
}

/**
 * Whether a picture is two panels side by side: a thin, near-white or near-black line running the full height somewhere in
 * the middle of the frame, with ordinary picture on both sides of it. Free: it reads pixels, no model.
 */
export function panelSeam(frame: Frame): boolean {
  const { width, height, rgb } = frame;
  if (width < 32 || height < 16) return false;
  const flat = (x: number): number => {
    let white = 0, black = 0;
    for (let y = 0; y < height; y += 1) {
      const at = (y * width + x) * 3;
      const r = rgb[at]!, g = rgb[at + 1]!, b = rgb[at + 2]!;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      if (min >= 225 && max - min <= 18) white += 1;
      else if (max <= 24) black += 1;
    }
    return Math.max(white, black) / height;
  };
  const from = Math.floor(width * 0.2), to = Math.ceil(width * 0.8);
  const reach = Math.max(3, Math.round(width * 0.04));
  for (let x = from; x < to; x += 1) {
    if (flat(x) < 0.94) continue;
    let end = x;
    while (end + 1 < to && flat(end + 1) >= 0.94) end += 1;
    const thin = end - x + 1 <= Math.max(2, Math.round(width * 0.025));
    // A white wall or a black bar is wide; a seam is a line with picture on both sides.
    if (thin && flat(Math.max(0, x - reach)) < 0.6 && flat(Math.min(width - 1, end + reach)) < 0.6) return true;
    x = end;
  }
  return false;
}
