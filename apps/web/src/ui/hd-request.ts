import type { ReferenceUse } from "@riff/core";

export type HdMode = "rerender" | "upscale-draft";

/** What a finished draft carries that Make it HD reads. Create's takes and the Editor's clips both have it. */
export type HdDraft = {
  id: string;
  payload: {
    durationSec?: number; aspectRatio?: string; prompt?: string; mode?: string;
    startImageAssetId?: string | null; lastImageAssetId?: string | null;
    cameraPresetId?: string | null; stylePresetId?: string | null; generateAudio?: boolean; references?: ReferenceUse[];
    compile?: { look?: { photoreal?: boolean } | null } | null;
  };
  result?: { artifactSha256?: string; resolution?: string } | null;
};

/**
 * The request that makes this exact draft HD. The new take keeps its lineage: it names the draft and the draft's own file,
 * so a draft that changed is refused rather than finished.
 */
export function hdRequest(job: HdDraft, hdMode?: HdMode, reviewKey?: string): Record<string, unknown> {
  return {
    quality: "final", reviewKey,
    ...(hdMode ? { hdMode } : {}),
    draftJobId: job.id,
    draftSha256: job.result?.artifactSha256 ?? null,
    durationSec: job.payload.durationSec ?? 4,
    aspectRatio: job.payload.aspectRatio ?? "16:9",
    startImageAssetId: job.payload.startImageAssetId ?? null,
    lastImageAssetId: job.payload.lastImageAssetId ?? null,
    prompt: job.payload.prompt,
    mode: job.payload.mode === "image" || job.payload.mode === "style" ? job.payload.mode : "text",
    cameraPresetId: job.payload.cameraPresetId ?? null,
    stylePresetId: job.payload.stylePresetId ?? null,
    generateAudio: job.payload.generateAudio === true,
    references: job.payload.references ?? [],
  };
}

/** The finish suited to the draft: enlarge a 720p draft as it is, otherwise re-render. A photoreal look leaves it to the model. */
export function suggestedHdMode(job: HdDraft): HdMode | null {
  if (job.payload.compile?.look?.photoreal) return null;
  const height = Number(/^(\d{3,4})p$/i.exec(job.result?.resolution ?? "")?.[1] ?? 0);
  return height >= 720 && height < 1080 ? "upscale-draft" : "rerender";
}

export const HD_MODE_LABELS: Record<HdMode, string> = { "upscale-draft": "Finish this take", rerender: "Re-render in HD" };

export function hdModeSays(mode: HdMode | null): string {
  return mode === "upscale-draft" ? "Enlarge this exact draft. The picture you approved stays." : mode === "rerender" ? "Make the final video from this draft." : "Use the finish suited to this take.";
}
