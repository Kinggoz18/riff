import type { Estimate, RecastQualityHold, VideoPieces } from "@riff/core";

/**
 * What "Continue anyway" would do for a take stopped on a piece that scored under the minimum: which piece is kept, how many
 * pieces and seconds are still to make, and about what they cost (the draft line's share for those seconds). Null when the
 * stop is not one a person can wave through: only a scored piece of a planned run is.
 */
export function heldPieceChoice(hold: RecastQualityHold | null | undefined, plan: VideoPieces | undefined, estimate?: Estimate | null): { piece: number; of: number; leftPieces: number; leftSec: number; microUsd: number | null } | null {
  if (!hold || hold.kind !== "appearance" || hold.pieceIndex === null || !plan?.pieces.length) return null;
  const at = plan.pieces.findIndex((piece) => piece.index === hold.pieceIndex);
  if (at < 0) return null;
  const left = plan.pieces.slice(at + 1);
  const callSec = (pieces: VideoPieces["pieces"]) => pieces.reduce((sum, piece) => sum + piece.callSec, 0);
  const draft = estimate?.lines.find((line) => !line.later && /^Draft\b/.test(line.label));
  const total = callSec(plan.pieces);
  const microUsd = draft && draft.microUsd !== null && total > 0 ? Math.round((draft.microUsd * callSec(left)) / total) : null;
  return { piece: at + 1, of: plan.pieces.length, leftPieces: left.length, leftSec: Math.round(left.reduce((sum, piece) => sum + piece.durationSec, 0) * 10) / 10, microUsd };
}

/**
 * The one problem the page shows above the form. A refusal or upload fault for what is on the form now comes first, then why
 * these inputs cannot be made, then the last take's failure, and only while the form still holds that take's inputs. Old
 * failures stay with their take in the list; they are never stacked here.
 */
export function recastProblem(opts: { dropError: string | null; reviewError?: string | null; jobError?: { message: string; hint?: string } | null; jobMatchesForm: boolean; loadFailed: boolean }): { message: string; hint?: string; from: "start" | "inputs" | "take" | "load" } | null {
  if (opts.dropError) return { message: opts.dropError, from: "start" };
  if (opts.reviewError) return { message: opts.reviewError, from: "inputs" };
  if (opts.jobError && opts.jobMatchesForm) return { message: opts.jobError.message, ...(opts.jobError.hint ? { hint: opts.jobError.hint } : {}), from: "take" };
  if (opts.loadFailed) return { message: "Jobs could not be loaded.", hint: "Reload the page.", from: "load" };
  return null;
}
