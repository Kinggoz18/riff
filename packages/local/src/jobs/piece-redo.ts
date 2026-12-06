import { recastModelOf, invalidInput, type Job, type JobQueue, type RecastPayload, type RecastResult, type VideoPayload } from "@riff/core";
import type { GateStore } from "../ledger/gates.js";
import { plannedPiecesFrom, queuedIdentityPayload } from "../person-track/freeze.js";
/** An explicit reshoot inherits immutable inputs; the worker reconciles or replaces only the unfinished call. */
export async function enqueuePieceRedo(opts: { prior: Job; ownerId: string; queue: JobQueue; groupId?: string; gates?: GateStore; /** "Continue anyway": keep the piece the run stopped on, as it is, and make the pieces after it. */ accept?: boolean }): Promise<Job<VideoPayload | RecastPayload> | null> {
  const { prior } = opts;
  if (prior.ownerId !== opts.ownerId) throw invalidInput("That failed clip was not found.", "Start a new take.");
  const payload = prior.payload as VideoPayload | RecastPayload;
  if (prior.kind === "recast" && payload.faceModel && !recastModelOf(payload.faceModel)) throw invalidInput("This take's video model is not one Recast runs on.", "Start a new take: it uses the Recast model chosen in Settings.");
  const planned = plannedPiecesFrom(payload, prior.checkpoint);
  const held = prior.status === "succeeded" && Boolean((prior.result as RecastResult | null)?.qualityHold || (prior.result as RecastResult | null)?.qualityWarnings?.length);
  if ((prior.status !== "failed" && !held) || !planned.piecePlan || !(prior.checkpoint as { videoPieces?: unknown } | null)?.videoPieces) return null;
  const frozen = JSON.parse(JSON.stringify({ ...payload, piecePlan: planned.piecePlan, identityMap: planned.identityMap, seed: payload.seed ?? planned.seed, pieceResumeFrom: prior.id, routingError: undefined })) as VideoPayload | RecastPayload;
  if (opts.accept) {
    // Only a stop on a scored piece can be accepted, and only by the person: the piece is named, so nothing else is waved through.
    const hold = (prior.result as RecastResult | null)?.qualityHold;
    if (prior.kind !== "recast" || prior.status !== "succeeded" || !hold || hold.kind !== "appearance" || hold.pieceIndex === null) throw invalidInput("This take is not stopped on a piece that can be kept.", "Reshoot it, or start a new take.");
    (frozen as RecastPayload).acceptedPieces = [...new Set([...((payload as RecastPayload).acceptedPieces ?? []), hold.pieceIndex])].sort((a, b) => a - b);
  }
  if (held && prior.kind === "video" && (frozen as VideoPayload).sequenceClip) {
    const generationId = (prior.result as { generationId?: string } | null)?.generationId;
    if (generationId) (frozen as VideoPayload).sequenceClip = { id: (frozen as VideoPayload).sequenceClip!.id, generationId };
  }
  const job = await opts.queue.enqueue({ ownerId: opts.ownerId, kind: prior.kind, payload: queuedIdentityPayload(frozen), groupId: opts.groupId ?? prior.groupId ?? undefined,
    idempotencyKey: `${opts.accept ? "piece-accept" : "piece-redo"}:${prior.id}`, maxAttempts: 3, timeoutMs: prior.timeoutMs });
  if (frozen.quality === "final" && frozen.draftSha256 && opts.gates) await opts.gates.approve(job.id, "hd", frozen.draftSha256);
  return job;
}
