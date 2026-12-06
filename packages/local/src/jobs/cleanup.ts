import type { Artifact, Job, JobQueue, Storage } from "@riff/core";
import type { ArtifactRowStore } from "@riff/core";
import { findOwnedRecastDraft } from "./recast-api.js";
import { jobTmpDir, removeDir, removeStoragePrefix } from "../ffmpeg/files.js";
import type { Ledger } from "../ledger/reservations.js";
import { SqliteJobQueue } from "./sqlite-job-queue.js";

function isLive(job: Job | null): boolean {
  return job?.status === "queued" || job?.status === "running";
}

async function jobForSlug(queue: JobQueue, slug: string): Promise<Job | null> {
  const direct = await queue.get(slug);
  if (direct) return direct;
  if (queue instanceof SqliteJobQueue) return queue.getByLowerId(slug);
  return null;
}

export async function cleanupTerminalJob(opts: {
  jobId: string;
  ledger: Ledger;
  storage: Storage;
  dataDir: string;
}): Promise<{ released: number; removed: number }> {
  const released = await opts.ledger.releaseHeldForJob(opts.jobId);
  await removeDir(jobTmpDir(opts.dataDir, opts.jobId));
  const removed = await removeStoragePrefix(opts.storage, `tmp/${opts.jobId.toLowerCase()}/`);
  return { released, removed };
}

export async function sweepTerminalJobs(opts: {
  ledger: Ledger;
  queue: JobQueue;
  storage: Storage;
  dataDir: string;
}): Promise<{ released: number; removed: number }> {
  let released = 0;
  let removed = 0;
  const seen = new Set<string>();
  for (const row of await opts.ledger.listHeld()) {
    const job = await opts.queue.get(row.jobId);
    if (isLive(job)) continue;
    const out = await cleanupTerminalJob({ jobId: row.jobId, ledger: opts.ledger, storage: opts.storage, dataDir: opts.dataDir });
    released += out.released;
    removed += out.removed;
    seen.add(row.jobId.toLowerCase());
  }
  let cursor: string | undefined;
  for (;;) {
    const page = await opts.storage.list("tmp/", cursor ? { cursor, limit: 200 } : { limit: 200 });
    for (const obj of page.items) {
      const slug = obj.key.split("/")[1];
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      const job = await jobForSlug(opts.queue, slug);
      if (isLive(job)) continue;
      await removeDir(jobTmpDir(opts.dataDir, slug));
      removed += await removeStoragePrefix(opts.storage, `tmp/${slug}/`);
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return { released, removed };
}

const RECAST_STAGE_KINDS = new Set<Artifact["kind"]>(["audio", "depth", "mask", "mesh", "landmarks", "composite"]);

/** Working files a Recast run makes on the way: intake, prepared silent clip, depth, mask, mesh, composite, audio and the motion guide. */
function isRecastIntermediate(art: Artifact): boolean {
  if (RECAST_STAGE_KINDS.has(art.kind)) return true;
  if (art.kind !== "video") return false;
  const inputs = art.inputs as Record<string, unknown> | null;
  if (!inputs || typeof inputs !== "object") return false;
  return inputs.stage === "intake" || inputs.guide === true || (inputs.fps === 24 && "longSide" in inputs);
}

/**
 * Once a Recast HD run succeeds, deletes the stage files left by that run and by the draft it came from.
 * Outputs, pieces, scores and Library clips stay. A blob some other job also produced stays.
 */
export async function cleanupRecastIntermediates(opts: {
  job: Job;
  queue: JobQueue;
  rows: ArtifactRowStore;
  storage: Storage;
}): Promise<{ removed: number }> {
  const { job } = opts;
  const payload = job.payload as { quality?: string; draftSha256?: string | null } | null;
  if (job.kind !== "recast" || job.status !== "succeeded" || payload?.quality !== "final") return { removed: 0 };
  const jobIds = [job.id];
  if (payload.draftSha256) {
    const draft = await findOwnedRecastDraft({ queue: opts.queue, ownerId: job.ownerId, draftSha256: payload.draftSha256 });
    if (draft) jobIds.push(draft.id);
  }
  let removed = 0;
  for (const art of await opts.rows.takesForJobs(jobIds)) {
    if (!isRecastIntermediate(art) || await opts.rows.usedOutside(art.sha256, jobIds)) continue;
    await opts.storage.delete(art.storageKey);
    await opts.rows.forget(art.sha256);
    removed += 1;
  }
  return { removed };
}
