import { rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RECAST_PREPARE_FPS } from "@riff/core";
import { probeMedia } from "../ffmpeg/poster.js";
import { extractStills } from "../ffmpeg/stills.js";
import { loadLandmarker, RECAST_LANDMARKER } from "../face-track/model.js";
import type { Landmark } from "../face-track/detector.js";

export type FaceHit = { x: number; y: number; landmarks?: Landmark[] };
export type FaceFrame = { tSec: number; faces: FaceHit[] };

export type FaceTrackResult = {
  faceCount: number;
  lostAtSec: number | null;
  landmarksPath: string;
  samples: FaceFrame[];
};

export type FaceDetector = (framePath: string, timestampMs?: number) => Promise<FaceHit[]>;

let injected: FaceDetector | null = null;

export const FACE_SAMPLE_FPS = RECAST_PREPARE_FPS;
export const FACE_SAMPLE_MAX = Number.MAX_SAFE_INTEGER;

/** Tests only. Live tracking uses the landmarker file when it loads. */
export function setFaceDetectorForTests(fn: FaceDetector | null): void {
  injected = fn;
}

export function summarizeTrack(samples: FaceFrame[]): { faceCount: number; lostAtSec: number | null } {
  if (samples.length === 0) return { faceCount: 0, lostAtSec: 0 };
  const max = Math.max(0, ...samples.map((row) => row.faces.length));
  const gap = samples.find((row) => row.faces.length < 1);
  return { faceCount: max, lostAtSec: gap?.tSec ?? null };
}

/** Every prepared frame at 24 fps. Sample times are i / 24. */
export async function trackPrepared(opts: {
  preparedPath: string;
  dataDir: string;
  tmp: string;
}): Promise<FaceTrackResult> {
  const probe = await probeMedia(opts.preparedPath);
  const duration = probe.durationSec ?? 1;
  const fps = FACE_SAMPLE_FPS;
  const frameCount = Math.max(1, Math.round(duration * fps));
  const frameDir = join(opts.tmp, "fast-frames");
  await rm(frameDir, { recursive: true, force: true });
  const frames = await extractStills({
    inputPath: opts.preparedPath,
    outputDir: frameDir,
    fps,
    maxFrames: Math.min(FACE_SAMPLE_MAX, frameCount),
  });
  const samples: FaceFrame[] = [];
  const landmarker = injected ? null : await loadLandmarker(opts.dataDir, RECAST_LANDMARKER);
  const detectFrame = injected ?? landmarker!.detect;
  try {
    for (let i = 0; i < frames.length; i++) {
      const framePath = frames[i]!;
      const timestampMs = (i * 1000) / fps;
      const faces = await detectFrame(framePath, timestampMs);
      samples.push({ tSec: i / fps, faces });
    }
  } finally {
    await landmarker?.close();
  }
  const { faceCount, lostAtSec } = summarizeTrack(samples);
  const landmarksPath = join(opts.tmp, "landmarks.json");
  await writeFile(landmarksPath, JSON.stringify({ faceCount, lostAtSec, samples, fps, frames: frames.length }), "utf8");
  return { faceCount, lostAtSec, landmarksPath, samples };
}

export function formatLostTc(sec: number | null): string {
  const n = Math.max(0, Math.floor(sec ?? 0));
  const hh = String(Math.floor(n / 3600)).padStart(2, "0");
  const mm = String(Math.floor((n % 3600) / 60)).padStart(2, "0");
  const ss = String(n % 60).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}
