import type { RecastMotionGuide } from "../jobs/recast.js";

export type MotionSuggestion = {
  guide: RecastMotionGuide;
  reason: string;
};

export const MOTION_GUIDE_HINTS: Record<RecastMotionGuide, string> = {
  fast: "One person talking to camera.",
  advanced: "Full-body motion or several people.",
  "advanced-face": "Full body plus facial expressions.",
};

export function suggestMotionGuide(input: {
  faceCount: number | null;
  durationSec: number;
  width?: number | null;
  height?: number | null;
}): MotionSuggestion {
  if (input.faceCount === 1) {
    const w = input.width ?? 0;
    const h = input.height ?? 0;
    const talking = h >= w && input.durationSec > 0 && input.durationSec <= 12;
    if (talking) return { guide: "fast", reason: MOTION_GUIDE_HINTS.fast };
    return { guide: "advanced-face", reason: MOTION_GUIDE_HINTS["advanced-face"] };
  }
  return { guide: "advanced", reason: MOTION_GUIDE_HINTS.advanced };
}
