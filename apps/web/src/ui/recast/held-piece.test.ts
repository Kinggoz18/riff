import { describe, expect, it } from "vitest";
import type { Estimate, RecastQualityHold, VideoPieces } from "@riff/core";
import { heldPieceChoice, recastProblem } from "./held-piece";

const piece = (index: number, startSec: number, durationSec: number) => ({ index, startSec, endSec: startSec + durationSec, durationSec, callSec: Math.ceil(durationSec), overlapSec: 0, shotCut: false });
const plan: VideoPieces = { version: 1, durationSec: 29.7, pieces: [piece(0, 0, 9.8), piece(1, 9.8, 10), piece(2, 19.8, 9.9)] };
const hold = (over: Partial<RecastQualityHold> = {}): RecastQualityHold => ({ kind: "appearance", message: "Replacement score 48/100 is below the minimum of 50.", hint: "Review this take or reshoot.", pieceIndex: 0, durationSec: 9.8, checkerVersion: 1, ...over });
const estimate = { oneTake: 5_100_000, upTo: 9_000_000, lines: [{ label: "Draft", model: "m", microUsd: 5_000_000 }, { label: "Describe", model: "d", microUsd: 100_000 }, { label: "HD", model: "h", microUsd: 4_000_000, later: true }] } as Estimate;

describe("Continue anyway on a held Recast piece", () => {
  it("says which piece is kept, what is left to make and about what it costs", () => {
    expect(heldPieceChoice(hold(), plan, estimate)).toEqual({ piece: 1, of: 3, leftPieces: 2, leftSec: 19.9, microUsd: 3_333_333 });
    expect(heldPieceChoice(hold({ pieceIndex: 2 }), plan, estimate)).toMatchObject({ piece: 3, leftPieces: 0, microUsd: 0 });
    expect(heldPieceChoice(hold(), plan, null)?.microUsd).toBeNull();
  });

  it("is offered only for a scored piece of a planned run", () => {
    expect(heldPieceChoice(null, plan)).toBeNull();
    expect(heldPieceChoice(hold({ kind: "identity_mismatch" }), plan)).toBeNull();
    expect(heldPieceChoice(hold({ pieceIndex: null }), plan)).toBeNull();
    expect(heldPieceChoice(hold({ pieceIndex: 7 }), plan)).toBeNull();
    expect(heldPieceChoice(hold(), undefined)).toBeNull();
  });
});

describe("one problem at a time on the Recast page", () => {
  const jobError = { message: "The clip has no safe cut.", hint: "Use a shorter clip." };
  it("shows one message, the newest cause first", () => {
    expect(recastProblem({ dropError: "Add a source clip.", reviewError: "No model takes this.", jobError, jobMatchesForm: true, loadFailed: true })).toEqual({ message: "Add a source clip.", from: "start" });
    expect(recastProblem({ dropError: null, reviewError: "No model takes this.", jobError, jobMatchesForm: true, loadFailed: true })?.from).toBe("inputs");
    expect(recastProblem({ dropError: null, jobError, jobMatchesForm: true, loadFailed: true })).toEqual({ ...jobError, from: "take" });
    expect(recastProblem({ dropError: null, jobError: null, jobMatchesForm: false, loadFailed: true })?.from).toBe("load");
  });

  it("drops the last take's failure once the form no longer holds that take's inputs", () => {
    expect(recastProblem({ dropError: null, jobError, jobMatchesForm: false, loadFailed: false })).toBeNull();
  });
});
