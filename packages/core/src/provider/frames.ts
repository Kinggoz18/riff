import type { ModelCapabilities } from "./schema.js";

export const FRAME_SAMPLE_FPS = 1;
export const FRAME_SAMPLE_MAX = 12;

export function shouldSampleVideoFrames(
  caps: Pick<ModelCapabilities, "imageIn" | "imagesIn" | "videoIn">,
): boolean {
  return (caps.imageIn || caps.imagesIn) && !caps.videoIn;
}

export function frameSampleCount(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 1;
  return Math.min(FRAME_SAMPLE_MAX, Math.max(1, Math.floor(durationSec * FRAME_SAMPLE_FPS)));
}
