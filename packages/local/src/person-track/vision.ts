import { spawn } from "node:child_process";
import { join } from "node:path";
import { RiffError, type Box } from "@riff/core";
import type { DetectedFace } from "../face-track/detector.js";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { personModelRoot, personModelsReady } from "./models.mjs";

export type RgbImage = { data: Uint8Array; width: number; height: number; channels: 3 };
export type PersonVision = {
  embed: (path: string, face: DetectedFace) => Promise<number[][]>;
  close: () => Promise<void>;
};
const unavailable = () => new RiffError("unsupported", "Local person tracking could not start.", "Run npm run setup, then retry this take.");
const targets = [[38.2946, 51.6963], [73.5318, 51.5014], [56.0252, 71.7366], [41.5493, 92.3655], [70.7299, 92.2041]];

export function faceBox(face: DetectedFace): Box {
  const points = face.landmarks;
  if (!points.length) return [Math.max(0, face.x - 0.05), Math.max(0, face.y - 0.07), Math.min(1, face.x + 0.05), Math.min(1, face.y + 0.07)];
  return [Math.max(0, Math.min(...points.map(p => p.x))), Math.max(0, Math.min(...points.map(p => p.y))), Math.min(1, Math.max(...points.map(p => p.x))), Math.min(1, Math.max(...points.map(p => p.y)))];
}

/** Align five landmarks onto the embedding model's 112-pixel crop. */
export function alignedFace(image: Pick<RgbImage, "data" | "width" | "height" | "channels">, face: DetectedFace, jitter = 0): Float32Array {
  const box = faceBox(face);
  const fallback = [[0.32, 0.38], [0.68, 0.38], [0.5, 0.57], [0.38, 0.77], [0.62, 0.77]];
  const source = [33, 263, 1, 61, 291].map((id, i) => face.landmarks[id] ?? { x: box[0] + fallback[i]![0]! * (box[2] - box[0]), y: box[1] + fallback[i]![1]! * (box[3] - box[1]) }).map(p => [p.x * image.width, p.y * image.height]);
  const sm = [0, 1].map(axis => source.reduce((sum, p) => sum + p[axis]!, 0) / 5);
  const dm = [0, 1].map(axis => targets.reduce((sum, p) => sum + p[axis]!, 0) / 5);
  let aa = 0, bb = 0, denominator = 0;
  for (let i = 0; i < 5; i++) {
    const x = source[i]![0]! - sm[0]!, y = source[i]![1]! - sm[1]!;
    const dx = targets[i]![0]! - dm[0]!, dy = targets[i]![1]! - dm[1]!;
    aa += x * dx + y * dy; bb += x * dy - y * dx; denominator += x * x + y * y;
  }
  const a = aa / denominator, b = bb / denominator, det = a * a + b * b;
  if (!(det > 0)) throw unavailable();
  const tx = dm[0]! - a * sm[0]! + b * sm[1]!, ty = dm[1]! - b * sm[0]! - a * sm[1]!;
  const out = new Float32Array(3 * 112 * 112);
  for (let y = 0; y < 112; y++) for (let x = 0; x < 112; x++) {
    const sx = Math.max(0, Math.min(image.width - 1, (a * (x - tx + jitter) + b * (y - ty)) / det));
    const sy = Math.max(0, Math.min(image.height - 1, (-b * (x - tx + jitter) + a * (y - ty)) / det));
    const x0 = Math.floor(sx), y0 = Math.floor(sy), x1 = Math.min(image.width - 1, x0 + 1), y1 = Math.min(image.height - 1, y0 + 1);
    const fx = sx - x0, fy = sy - y0;
    for (let c = 0; c < 3; c++) {
      const at = (px: number, py: number) => image.data[(py * image.width + px) * image.channels + c]!;
      out[c * 112 * 112 + y * 112 + x] = at(x0, y0) * (1 - fx) * (1 - fy) + at(x1, y0) * fx * (1 - fy) + at(x0, y1) * (1 - fx) * fy + at(x1, y1) * fx * fy;
    }
  }
  return out;
}

export async function readRgb(path: string): Promise<RgbImage> {
  const probe = await probeMedia(path);
  if (!probe.width || !probe.height) throw unavailable();
  const data = await new Promise<Buffer>((resolve, reject) => {
    const child = spawn(resolveFfmpeg(), ["-v", "error", "-i", path, "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"], { stdio: ["ignore", "pipe", "pipe"] });
    const chunks: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => chunks.push(chunk));
    child.on("error", () => reject(unavailable()));
    child.on("close", code => code === 0 ? resolve(Buffer.concat(chunks)) : reject(unavailable()));
  });
  return { data: new Uint8Array(data), width: probe.width, height: probe.height, channels: 3 };
}

/**
 * Errors only. The face model's file lists its weights as graph inputs, so loading it at the default level prints one
 * warning for each (about 330 lines every time) and buries the server's own output. The model works the same.
 */
export const QUIET_SESSION = { logSeverityLevel: 3 } as const;

/** Local SFace embeddings. Inference never downloads anything. */
export async function openPersonVision(dataDir: string): Promise<PersonVision> {
  if (!await personModelsReady(dataDir)) throw unavailable();
  const ort = await import("onnxruntime-node");
  const embedding = await ort.InferenceSession.create(join(personModelRoot(dataDir), "face", "embedding.onnx"), { executionProviders: ["cpu"], intraOpNumThreads: 1, ...QUIET_SESSION });
  let lastPath = "", image: RgbImage | undefined;
  const imageFor = async (path: string) => {
    if (lastPath === path && image) return image;
    image = await readRgb(path); lastPath = path;
    return image;
  };
  return {
    embed: async (path, face) => {
      const rgb = await imageFor(path); const bank: number[][] = [];
      for (const jitter of [0, -1, 1]) {
        const result = await embedding.run({ [embedding.inputNames[0]!]: new ort.Tensor("float32", alignedFace(rgb, face, jitter), [1, 3, 112, 112]) });
        const values = Array.from(result[embedding.outputNames[0]!]!.data as Float32Array);
        const norm = Math.sqrt(values.reduce((sum, value) => sum + value * value, 0));
        if (!norm || values.some(value => !Number.isFinite(value))) throw unavailable();
        bank.push(values.map(value => value / norm));
      }
      return bank;
    },
    close: async () => { await embedding.release(); },
  };
}
