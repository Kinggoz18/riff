import { framingFinding, qaFrameTimes, type MeasureFinding, type SceneSpec } from "@riff/core";
import { join } from "node:path";
import { extractFramesAt } from "../ffmpeg/stills.js";
import { faceModelLoads, loadLandmarker } from "../face-track/model.js";

/** Moments the framing check looks at, spread through the take. */
const FRAMING_SAMPLES = 4;

/**
 * Framing against the layout, on this computer and free: faces found in a few frames of the take are compared with where the
 * layout puts each person's head. Without the local face model the check does not run, and says why.
 */
export async function checkFraming(opts: { scene: SceneSpec; clipPath: string; durationSec: number; workDir: string; dataDir: string }): Promise<{ finding: MeasureFinding | null } | { error: string }> {
  if (!faceModelLoads(opts.dataDir)) return { error: "Framing was not checked: the face model is not installed (npm run setup)." };
  const times = qaFrameTimes({ durationSec: Math.min(opts.durationSec, opts.scene.durationSec), count: FRAMING_SAMPLES });
  let detector: Awaited<ReturnType<typeof loadLandmarker>> | undefined;
  try {
    const frames = await extractFramesAt({ inputPath: opts.clipPath, outputDir: join(opts.workDir, "framing"), times });
    detector = await loadLandmarker(opts.dataDir);
    const samples = [];
    for (const [i, path] of frames.entries()) samples.push({ t: times[i]!, faces: (await detector.detect(path)).map((f) => ({ x: f.x, y: f.y })) });
    return { finding: framingFinding(opts.scene, samples) };
  } catch {
    return { error: "Framing could not be checked on this computer." };
  } finally {
    await detector?.close();
  }
}
