import type { ReferenceUse } from "@riff/core";
import type { QaView } from "@/ui/qa/qa-block";

export type { HdMode } from "@/ui/hd-request";
export type GenerateOutput = "video" | "still";
export type JobView = {
  id: string;
  displayName?: string;
  approved?: boolean;
  recovery?: { pick: { provider: string; id: string; version: string | null }; label: string; rejectedIds: string[] } | null;
  routedModel?: string;
  faceNote?: string | null;
  kind?: "video" | "image";
  status: "queued" | "running" | "succeeded" | "failed" | "cancelled";
  payload: {
    /** An improved take: the take it came from and the change asked for. */
    improvedFrom?: { jobId: string; change: string };
    compile?: import("@riff/core").FrozenCompile;
    prompt?: string;
    durationSec?: number;
    aspectRatio?: string;
    n?: number;
    viewAngleId?: string | null;
    resolution?: string;
    quality?: string;
    mode?: string;
    useAs?: string;
    startImageAssetId?: string | null;
    lastImageAssetId?: string | null;
    cameraPresetId?: string | null;
    stylePresetId?: string | null;
    stylePackId?: string | null;
    generateAudio?: boolean;
    motionGuide?: { clipAssetId: string; mode: "fast" | "advanced" | "advanced-face" } | null;
    references?: ReferenceUse[];
    model?: string;
    userText?: string;
    lookPresetId?: string;
    seed?: number | null;
    faceNote?: string | null;
    requestedModel?: string | null;
    rejectedFaceModels?: string[];
    /** A blocked take: the scene it was made from. */
    layout?: { sceneSpec: import("@riff/core").SceneSpec; presetId?: string | null; assetId?: string | null };
  };
  progress: { fraction: number; label: string; etaSec: number | null } | null;
  result: {
    assetId?: string;
    assetIds?: string[];
    artifactSha256?: string;
    costMicroUsd?: number;
    costSource?: "reported" | "not_reported";
    durationSec?: number | null;
    resolution?: string;
    note?: string;
    pick?: { index: 1 | 2 | null; reason: string };
  } | null;
  error: { code?: string; message: string; hint: string } | null;
  cancelRequested?: boolean;
  createdAt: string;
  qa?: QaView | null;
};
