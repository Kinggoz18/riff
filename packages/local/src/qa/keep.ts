import {
  notFound,
  invalidInput,
  type JobQueue,
  type VideoPayload,
  type VideoResult,
  type RecastResult,
} from "@riff/core";
import type { AgentLog } from "../ledger/agent-log.js";
import type { QaScoreStatus, QaStore } from "./store.js";

async function markTake<S extends Extract<QaScoreStatus, "held" | "approved">>(opts: {
  ownerId: string;
  jobId: string;
  queue: JobQueue;
  qa: QaStore;
  log: AgentLog;
  action: "keep_take" | "use_take";
  status: S;
}): Promise<{ generationId: string; status: S }> {
  const job = await opts.queue.get(opts.jobId);
  if (!job || job.ownerId !== opts.ownerId) throw notFound("The take");
  const generationId =
    job.result && typeof job.result === "object" && "generationId" in job.result
      ? String((job.result as VideoResult).generationId ?? "")
      : job.kind === "stitch" ? job.id : "";
  if (!generationId) throw notFound("The take");
  if (job.status !== "succeeded") throw invalidInput("That take is not ready.", "Wait for it to finish.");
  if (opts.action === "use_take") {
    const sha = job.kind === "recast" ? (job.result as RecastResult | null)?.draftSha256 : (job.result as VideoResult | null)?.artifactSha256;
    if (!sha) throw invalidInput("That take is not ready.", "Wait for it to finish.");
    await opts.qa.approveTake(job.id, sha);
  }
  const saved = await opts.qa.latestForGeneration(generationId);
  if (saved && saved.status !== "pass") {
    await opts.qa.save({ ...saved, status: opts.status });
  }
  const listed = await opts.queue.list({ ownerId: opts.ownerId, kind: ["video"] }, { limit: 200 });
  for (const row of listed.items) {
    const payload = row.payload as VideoPayload;
    if (payload.reshoot === generationId && (row.status === "queued" || row.status === "running")) {
      await opts.queue.cancel(row.id);
    }
  }
  opts.log.append({
    jobId: opts.jobId,
    projectId: null,
    actor: "user",
    action: opts.action,
    stage: null,
    detail: { generationId },
  });
  return { generationId, status: opts.status };
}

export async function keepTake(opts: {
  ownerId: string;
  jobId: string;
  queue: JobQueue;
  qa: QaStore;
  log: AgentLog;
}): Promise<{ generationId: string; status: "held" }> {
  return markTake({ ...opts, action: "keep_take", status: "held" });
}

export async function useTake(opts: {
  ownerId: string;
  jobId: string;
  queue: JobQueue;
  qa: QaStore;
  log: AgentLog;
}): Promise<{ generationId: string; status: "approved" }> {
  return markTake({ ...opts, action: "use_take", status: "approved" });
}
