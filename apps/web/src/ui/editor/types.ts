import type { ClipEffects, MarkupItem, MusicClip, OverlayClip, Shot } from "@riff/core";
import type { QaView } from "@/ui/qa/qa-block";

export type EditorBlock = "queued" | "generating" | "failed" | "done" | "missing";

export type EditorTakeView = { generationId: string; assetId: string; jobId: string };

export type EditorShotView = Shot & {
  authoredDurationSec?: number;
  sourceShotId?: string | null;
  rangeAdjusted?: boolean;
  assetId: string | null;
  posterAssetId: string | null;
  durationMs: number;
  missing: boolean;
  block: EditorBlock;
  quality: "draft" | "final" | null;
  markup: MarkupItem[];
  takes: EditorTakeView[];
  effects?: ClipEffects;
  /** A photo on the timeline: it holds for its length and offers picture tools instead of a clip's. */
  media?: "still";
  /** Mirrors of effects the shared timeline helpers read. */
  speed?: number;
  transitionMs?: number;
};

export type EditorJobView = {
  id: string;
  kind: string;
  status: string;
  payload: {
    sequenceClip?: { id: string; generationId: string | null }; shotId?: string | null; quality?: string; startImageAssetId?: string | null; userText?: string; prompt?: string; model?: string; references?: import("@riff/core").ReferenceUse[]; compile?: import("@riff/core").FrozenCompile;
    /** What Make it HD reads from the take it finishes. */
    durationSec?: number; aspectRatio?: string; mode?: string; lastImageAssetId?: string | null; cameraPresetId?: string | null; stylePresetId?: string | null; generateAudio?: boolean;
    improvedFrom?: { jobId: string; change: string };
  };
  progress: { fraction: number; label: string; etaSec: number | null } | null;
  result: { assetId?: string; generationId?: string; artifactSha256?: string; resolution?: string } | null;
  error: { message: string; hint: string } | null;
  createdAt: string;
  qa?: QaView | null;
};

export type EditorMediaView = { hasPoster: boolean; assetId: string; generationId: string | null; shotId: string | null; title: string; durationMs: number };

export type EditorData = {
  media?: EditorMediaView[];
  sounds?: EditorMediaView[];
  sequenceRevision?: number;
  canvas?: { width: number; height: number; fit: "crop" | "pad" } | null;
  overlays?: OverlayClip[];
  music?: MusicClip[];
  canUndo?: boolean;
  canRedo?: boolean;
  projects?: Array<{ id: string; title: string }>;
  project: { id: string; title: string; aspectRatio?: string } | null;
  shots: EditorShotView[];
  jobs: EditorJobView[];
  canGenerate: boolean;
  stitchAssetId: string | null;
  finishAvailable?: Record<"loudness" | "colourMatch" | "grade" | "grain" | "deflicker", boolean>;
};
