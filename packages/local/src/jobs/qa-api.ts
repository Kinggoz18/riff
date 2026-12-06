import {
  assertQaPayload,
  invalidInput,
  notFound,
  QA_JOB_TIMEOUT_MS,
  QA_MAX_ATTEMPTS,
  qaIdempotencyKey,
  type Job,
  type JobQueue,
  type QaPayload,
  type RecastResult,
  type VideoResult,
} from "@riff/core";

export async function enqueueQaJob(opts: {
  ownerId: string;
  queue: JobQueue;
  generationId: string;
  assetId: string;
  shotId: string | null;
  take: number;
  sourceJobId: string;
  groupId?: string | null;
  attempt?: number;
}): Promise<Job<QaPayload>> {
  const payload = assertQaPayload({
    generationId: opts.generationId,
    assetId: opts.assetId,
    shotId: opts.shotId,
    take: opts.take,
    sourceJobId: opts.sourceJobId,
  });
  const attempt = opts.attempt && opts.attempt > 1 ? Math.floor(opts.attempt) : 1;
  const key = qaIdempotencyKey(payload.generationId, payload.take);
  return opts.queue.enqueue<QaPayload>({
    ownerId: opts.ownerId,
    kind: "qa",
    payload,
    groupId: opts.groupId ?? undefined,
    idempotencyKey: attempt <= 1 ? key : `${key}:r${attempt}`,
    timeoutMs: QA_JOB_TIMEOUT_MS,
    maxAttempts: QA_MAX_ATTEMPTS,
  });
}

function clipOf(job: Job): { generationId: string; assetId: string; shotId: string | null; take: number } | null {
  const result = job.result as VideoResult | RecastResult | null;
  const generationId = typeof result?.generationId === "string" ? result.generationId : "";
  const assetId = typeof result?.assetId === "string" ? result.assetId : "";
  if (!generationId || !assetId) return null;
  const take =
    job.kind === "video" && typeof (job.payload as { qaTake?: number }).qaTake === "number"
      ? (job.payload as { qaTake: number }).qaTake
      : 1;
  const shotId = typeof (job.payload as { shotId?: string | null }).shotId === "string" ? (job.payload as { shotId: string }).shotId : null;
  return { generationId, assetId, shotId, take };
}

export async function retryQaJob(opts: {
  ownerId: string;
  jobId: string;
  queue: JobQueue;
}): Promise<Job<QaPayload>> {
  const job = await opts.queue.get(opts.jobId);
  if (!job || job.ownerId !== opts.ownerId) throw notFound("The take");
  if (job.kind !== "video" && job.kind !== "recast") {
    throw invalidInput("This take has no score.", "Score a finished draft.");
  }
  if (job.status !== "succeeded") throw invalidInput("Score a finished draft.", "");
  const clip = clipOf(job);
  if (!clip) throw invalidInput("This take has no clip to score.", "Run a draft, then score it.");
  const listed = await opts.queue.list({ ownerId: opts.ownerId, kind: ["qa"] }, { limit: 50 });
  const related = listed.items.filter((row) => {
    const payload = row.payload as QaPayload;
    return payload.generationId === clip.generationId || payload.sourceJobId === job.id;
  });
  const live = related.find((row) => row.status === "queued" || row.status === "running");
  if (live) return live as Job<QaPayload>;
  const latest = related[0];
  const take = latest ? (latest.payload as QaPayload).take : clip.take;
  return enqueueQaJob({
    ownerId: opts.ownerId,
    queue: opts.queue,
    generationId: clip.generationId,
    assetId: clip.assetId,
    shotId: clip.shotId,
    take,
    sourceJobId: job.id,
    groupId: job.groupId,
    attempt: related.length + 1,
  });
}
