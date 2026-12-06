import {
  assertTagPayload,
  TAG_JOB_TIMEOUT_MS,
  TAG_MAX_ATTEMPTS,
  tagIdempotencyKey,
  type Job,
  type JobQueue,
  type TagPayload,
} from "@riff/core";

export async function enqueueTagJob(opts: {
  ownerId: string;
  queue: JobQueue;
  assetId: string;
  /** Every still of an image job; one call tags them all. */
  assetIds?: string[];
  generationId: string | null;
  mediaKind: "image" | "video";
  groupId?: string | null;
}): Promise<Job<TagPayload>> {
  const payload = assertTagPayload({
    assetId: opts.assetId,
    assetIds: opts.assetIds,
    generationId: opts.generationId,
    mediaKind: opts.mediaKind,
  });
  return opts.queue.enqueue<TagPayload>({
    ownerId: opts.ownerId,
    kind: "tag",
    payload,
    groupId: opts.groupId ?? undefined,
    idempotencyKey: tagIdempotencyKey(payload.assetId, payload.assetIds),
    timeoutMs: TAG_JOB_TIMEOUT_MS,
    maxAttempts: TAG_MAX_ATTEMPTS,
  });
}
