import { copyFile, mkdir, readdir } from "node:fs/promises";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { resolveFfmpeg } from "./bin.js";
import { asSeen } from "./poster.js";
import type { GrayImage } from "../recast/mask-stats.js";

/** How many of a clip's last frames are looked at. About a fifth of a second: the motion barely moves in that time. */
const TAIL_FRAMES = 6;
/** An earlier frame is used only when it is this much sharper than the last one. */
const SHARPER = 1.2;

/** Detail in a small grey copy: the mean difference between neighbouring pixels. Motion blur and mush score low. */
export function sharpness(img: GrayImage): number {
  let sum = 0, n = 0;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = y * img.width + x;
      if (x + 1 < img.width) { sum += Math.abs(img.pixels[i]! - img.pixels[i + 1]!); n++; }
      if (y + 1 < img.height) { sum += Math.abs(img.pixels[i]! - img.pixels[i + img.width]!); n++; }
    }
  }
  return n ? sum / n : 0;
}

/**
 * The frame a continue shot starts from: the last one, unless an earlier one is clearly sharper. Then the latest frame that is
 * nearly as sharp as the best wins, so as little of the clip as possible is cut.
 */
export function pickChainFrame(scores: readonly number[]): number {
  const last = scores.length - 1;
  if (last < 0) return -1;
  const best = Math.max(...scores);
  if (best < scores[last]! * SHARPER) return last;
  for (let i = last; i >= 0; i--) if (scores[i]! >= best * 0.9) return i;
  return last;
}

function run(args: string[]): Promise<{ code: number; out: Buffer }> {
  return new Promise((resolve) => {
    const child = spawn(resolveFfmpeg(), args, { stdio: ["ignore", "pipe", "ignore"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => resolve({ code: 1, out: Buffer.alloc(0) }));
    child.on("close", (code) => resolve({ code: code ?? 1, out: Buffer.concat(chunks) }));
  });
}

const W = 160, H = 90;

/**
 * The picture the next continue shot starts from. A generated clip often ends on a soft or smeared frame, and the next shot
 * copies whatever it is given, so a few last frames are scored and a clearly sharper one wins. `offsetMs` is how far before
 * the end it sits, so the edit can cut there and the join still matches. Local ffmpeg only; not a paid call.
 */
export async function extractChainFrame(inputPath: string, outputPath: string, workDir: string, fps: number | null): Promise<{ ok: boolean; offsetMs: number }> {
  try {
    await mkdir(workDir, { recursive: true });
    if ((await run(["-y", "-sseof", "-0.4", "-i", inputPath, "-map", "0:v:0", "-an", ...(await asSeen(inputPath)), join(workDir, "tail-%03d.png")])).code !== 0) return { ok: false, offsetMs: 0 };
    const all = (await readdir(workDir)).filter((name) => /^tail-\d+\.png$/.test(name)).sort();
    const frames = all.slice(-TAIL_FRAMES).map((name) => join(workDir, name));
    if (!frames.length) return { ok: false, offsetMs: 0 };
    // Every tail frame as small grey pixels in one pass, in the same order as the pictures.
    const gray = await run(["-v", "error", "-start_number", String(all.length - frames.length + 1), "-i", join(workDir, "tail-%03d.png"), "-vf", `scale=${W}:${H},format=gray`, "-f", "rawvideo", "-"]);
    const size = W * H;
    const scores = frames.map((_, i) => gray.out.length >= (i + 1) * size ? sharpness({ width: W, height: H, pixels: new Uint8Array(gray.out.subarray(i * size, (i + 1) * size)) }) : 0);
    const pick = scores.some((score) => score > 0) ? pickChainFrame(scores) : frames.length - 1;
    await copyFile(frames[pick]!, outputPath);
    return { ok: true, offsetMs: Math.round(((frames.length - 1 - pick) * 1000) / (fps && fps > 0 ? fps : 24)) };
  } catch {
    return { ok: false, offsetMs: 0 };
  }
}
