import type { RecastFixId } from "@riff/core";
import { formatLostTc, type FaceTrackResult } from "./track.js";

export type MaskCheck = {
  ok: boolean;
  reason: string | null;
  fixes: RecastFixId[];
  timecode: string | null;
};

export function checkFastTrack(track: FaceTrackResult, keepAnyway: boolean): MaskCheck {
  if (keepAnyway) return { ok: true, reason: null, fixes: [], timecode: null };
  const hadFaces = track.samples.some((row) => row.faces.length > 0) || track.faceCount > 0;
  if (!hadFaces) return { ok: true, reason: null, fixes: [], timecode: null };
  const gap = track.samples.find((row) => row.faces.length < 1);
  if (track.samples.length > 0 && !gap) return { ok: true, reason: null, fixes: [], timecode: null };
  const tc = formatLostTc(gap?.tSec ?? track.lostAtSec);
  return {
    ok: false,
    reason: `Face tracking lost at ${tc}. Try Advanced + face.`,
    fixes: ["advanced-face", "keep"],
    timecode: tc,
  };
}

export function checkGuideFingerprint(stored: string | null | undefined, current: string, passed: boolean): boolean {
  return passed === true && Boolean(stored) && stored === current;
}

export function checkMaskCoverage(opts: { coverage: number; instances: number; keepAnyway: boolean }): MaskCheck {
  if (opts.keepAnyway) return { ok: true, reason: null, fixes: [], timecode: null };
  if (opts.coverage >= 0.05 && opts.coverage <= 0.85) return { ok: true, reason: null, fixes: [], timecode: null };
  const fixes: RecastFixId[] = ["advanced-face"];
  if (opts.instances > 1) fixes.push("pick");
  fixes.push("keep");
  return {
    ok: false,
    reason: "The people mask did not line up.",
    fixes,
    timecode: "00:00:00",
  };
}

export function maskRetryMax(autoRetry: boolean, maxRetries: number): number {
  if (!autoRetry) return 0;
  return Math.max(0, Math.min(8, Math.floor(maxRetries)));
}
