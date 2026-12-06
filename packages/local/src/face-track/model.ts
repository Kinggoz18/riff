import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, unlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export const FACE_MODEL_FILE = "face_landmarker.task";
export const FACE_MODEL_SHA256 = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff";
export const FACE_MODEL_URL =
  "https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task";

export function faceModelPath(dataDir: string): string {
  return join(dataDir, "models", FACE_MODEL_FILE);
}

export function hashFile(path: string): string {
  const h = createHash("sha256");
  h.update(readFileSync(path));
  return h.digest("hex");
}

export function faceModelPresent(dataDir: string): boolean {
  return existsSync(faceModelPath(dataDir));
}

export function faceModelHashOk(dataDir: string): boolean {
  const path = faceModelPath(dataDir);
  if (!existsSync(path)) return false;
  return hashFile(path) === FACE_MODEL_SHA256;
}

/** Present, hashed, and large enough to be the pinned bundle. */
export function faceModelLoads(dataDir: string): boolean {
  const path = faceModelPath(dataDir);
  if (!existsSync(path)) return false;
  const buf = readFileSync(path);
  return buf.length > 1_000_000 && hashFile(path) === FACE_MODEL_SHA256;
}

export async function ensureFaceModel(dataDir: string, fetchFn: typeof fetch = fetch): Promise<string> {
  const dest = faceModelPath(dataDir);
  if (faceModelLoads(dataDir)) return dest;
  mkdirSync(dirname(dest), { recursive: true });
  const tmp = `${dest}.part`;
  const res = await fetchFn(FACE_MODEL_URL);
  if (!res.ok || !res.body) throw new Error("download failed");
  const nodeStream = Readable.fromWeb(res.body as import("node:stream/web").ReadableStream);
  await pipeline(nodeStream, createWriteStream(tmp));
  if (hashFile(tmp) !== FACE_MODEL_SHA256) {
    unlinkSync(tmp);
    throw new Error("hash mismatch");
  }
  renameSync(tmp, dest);
  return dest;
}

export { loadLandmarker, RECAST_LANDMARKER, RECAST_SOURCE_LANDMARKER } from "./detector.js";
