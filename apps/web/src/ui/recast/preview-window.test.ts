import { expect, it } from "vitest";
import type { RecastQualityHold, VideoPieces } from "@riff/core";
import { recastPreviewWindow } from "./preview-window";

const hold: RecastQualityHold = { kind: "appearance", message: "Low replacement", hint: "Reshoot", pieceIndex: 1, durationSec: 7.742, checkerVersion: 7 };
const plan: VideoPieces = { version: 1, durationSec: 21.042, pieces: [{ index: 1, startSec: 5.85, endSec: 13.592, durationSec: 7.742, callSec: 8, overlapSec: 0.5, shotCut: false }] };
it("compares a held preview with its frozen source range, including the overlap", () => {
  expect(recastPreviewWindow(hold, plan, 21.042)).toEqual({ partial: true, startSec: 5.85, durationSec: 7.742 });
  expect(recastPreviewWindow(null, plan, 21.042)).toEqual({ partial: false, startSec: 0, durationSec: 21.042 });
});
it("does not pretend a later partial take starts at source zero when its plan is unavailable", () => {
  expect(recastPreviewWindow(hold, undefined, 21.042).startSec).toBeNull();
  expect(recastPreviewWindow({ ...hold, pieceIndex: 0 }, undefined, 21.042).startSec).toBe(0);
});
