import type { Shot } from "../types.js";

export type ChainStart = {
  startImageAssetId: string;
  startFrom: "image" | "previous";
};

/**
 * Pick the start frame for the next shot. User First wins, then a hard-cut panel, then the previous last frame.
 * Returns null when nothing can be used.
 */
export function nextPayload(
  prev: { generationId: string | null; lastAssetId: string | null },
  shot: Shot,
  startAsset: { id: string; source: string } | null,
): ChainStart | null {
  const userFirst =
    shot.startImageAssetId && startAsset && startAsset.id === shot.startImageAssetId && startAsset.source !== "frame"
      ? shot.startImageAssetId
      : null;
  if (userFirst) return { startImageAssetId: userFirst, startFrom: "image" };
  if (shot.cut === "hard" && shot.startImageAssetId) {
    return { startImageAssetId: shot.startImageAssetId, startFrom: "image" };
  }
  if (shot.cut === "continue" && prev.lastAssetId) {
    return { startImageAssetId: prev.lastAssetId, startFrom: "previous" };
  }
  return null;
}

export function chainIdempotencyKey(shotId: string, previousGenerationId: string, attempt = 0): string {
  const base = `chain:${shotId}:${previousGenerationId}`;
  return attempt > 0 ? `${base}:r${attempt}` : base;
}

export function isChainKeyFor(key: string, shotId: string, previousGenerationId: string): boolean {
  const base = chainIdempotencyKey(shotId, previousGenerationId);
  return key === base || key.startsWith(`${base}:r`);
}

/** How the previous shot ends, as the planner wrote it into its prompt (`Ends with: …`). */
function endStateOf(prompt: string): string {
  return /Ends with:\s*([^\n]+?)\.?\s*$/m.exec(prompt)?.[1]?.trim() ?? "";
}

/**
 * The line a continue shot's prompt opens with, so the model carries the motion on and not only the frame:
 * where the previous shot ended and how its camera was moving.
 */
export function continuityLine(prev: Pick<Shot, "prompt" | "cameraPresetId">, cameras: ReadonlyArray<{ id: string; phrase: string }>): string {
  const end = endStateOf(prev.prompt);
  const camera = prev.cameraPresetId ? cameras.find((row) => row.id === prev.cameraPresetId) : undefined;
  const move = camera ? (camera.id === "static" ? " Keep the camera still." : ` Keep the camera moving: ${camera.phrase}.`) : "";
  return `Continues directly from the previous shot${end ? `: ${end.replace(/[.\s]+$/, "")}` : ""}.${move}`;
}
