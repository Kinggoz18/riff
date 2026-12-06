import type { RecastQualityHold, VideoPieces } from "@riff/core";

/** Partial previews use local clip time; their source comparison needs the frozen offset. */
export function recastPreviewWindow(hold: RecastQualityHold | null | undefined, plan: VideoPieces | undefined, sourceSec: number) {
  if (!hold) return { partial: false, startSec: 0, durationSec: sourceSec };
  const piece = plan?.pieces.find(piece => piece.index === hold.pieceIndex);
  return {
    partial: true,
    startSec: piece?.startSec ?? (hold.pieceIndex === 0 ? 0 : null),
    durationSec: piece?.durationSec ?? hold.durationSec ?? 0,
  };
}
