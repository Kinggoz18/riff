import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import type { PaidOutputMeasure, Storage } from "@riff/core";
import { writeObjectFile } from "../ffmpeg/files.js";
import { probeMedia } from "../ffmpeg/poster.js";

/**
 * Measures the seconds of video or sound a paid call stored, and the frame of the first video, for a provider whose cost
 * Riff works out from what the run made (`computedCharge`). Each file is copied to the working folder, read by ffprobe, and
 * removed. Seconds are null when none can be read, so the call keeps its listed estimate.
 */
export function storedOutputMeasure(opts: { getStorage: () => Storage; tmpDir: string }): PaidOutputMeasure {
  return async (artifacts) => {
    const storage = opts.getStorage();
    let seconds = 0;
    let measured = false;
    let height: number | null = null;
    let fps: number | null = null;
    for (const artifact of artifacts) {
      const path = join(opts.tmpDir, `measure-${randomUUID()}`);
      try {
        await writeObjectFile(storage, artifact.key, path);
        const info = await probeMedia(path);
        if (info.durationSec !== null && info.durationSec >= 0) {
          seconds += info.durationSec;
          measured = true;
        }
        // The frame of the first video: its short side (a portrait 1080×1920 clip is 1080p) and its frames a second.
        if (height === null && info.width && info.height) {
          height = Math.min(info.width, info.height);
          fps = info.fps && Number.isFinite(info.fps) ? Math.round(info.fps * 100) / 100 : null;
        }
      } catch {
        // A file that cannot be read is left out; if none can be, the estimate stands.
      } finally {
        await rm(path, { force: true }).catch(() => undefined);
      }
    }
    return { seconds: measured ? Math.round(seconds * 100) / 100 : null, height, fps };
  };
}
