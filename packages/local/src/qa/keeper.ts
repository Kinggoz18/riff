import { overallScore, type Job, type QaPayload, type QaResult, type Repository, type JobQueue, type VideoPayload, type VideoResult } from "@riff/core";
import type { AgentLog } from "../ledger/agent-log.js";
import { trimForKeeper } from "./trim.js";

export type TakeScore = { index: number; generationId: string; result: QaResult | null };

/** The take to keep: the best score over every axis that applies; a tie goes to the earlier take. Null when none was scored. */
export function pickKeeper(rows: readonly TakeScore[]): TakeScore | null {
  const scored = rows.filter((row) => row.result && row.result.status !== "unreadable");
  if (!scored.length) return null;
  const score = (row: TakeScore) => overallScore({ identity: row.result!.identity, style: row.result!.style, motion: row.result!.motion });
  return [...scored].sort((a, b) => score(b) - score(a) || a.index - b.index)[0]!;
}

/**
 * Called when a take of a set has been checked. Once every take of the set has finished and been checked, the best one
 * becomes the shot's clip; the others stay as versions. A clip the person chose from outside the set is left alone.
 */
export async function keepBestTake(opts: {
  ownerId: string;
  source: Job;
  /** This take's own score. Its check job is still running, so the score is passed in. */
  current: { qaJobId: string; result: QaResult };
  /** The shot's trim follows the kept take when the person has not set one. */
  trimEnabled?: boolean;
  queue: JobQueue;
  repository: Repository;
  log: AgentLog;
}): Promise<string | null> {
  const payload = opts.source.payload as VideoPayload;
  const set = payload.takeSet;
  if (!set || !payload.shotId) return null;
  const filter = { ownerId: opts.ownerId, ...(opts.source.groupId ? { groupId: opts.source.groupId } : {}) };
  const takes = (await opts.queue.list({ ...filter, kind: ["video"] }, { limit: 200 })).items.filter((job) => (job.payload as VideoPayload).takeSet?.id === set.id);
  if (takes.length < set.count || takes.some((job) => job.status === "queued" || job.status === "running")) return null;
  const checks = (await opts.queue.list({ ...filter, kind: ["qa"] }, { limit: 200 })).items;
  const rows: TakeScore[] = [];
  for (const take of takes) {
    const generationId = (take.result as VideoResult | null)?.generationId;
    if (take.status !== "succeeded" || typeof generationId !== "string") continue;
    if (take.id === opts.source.id) { rows.push({ index: (take.payload as VideoPayload).takeSet!.index, generationId, result: opts.current.result }); continue; }
    const check = checks.filter((row) => (row.payload as QaPayload).sourceJobId === take.id && row.id !== opts.current.qaJobId).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    // A take whose check has not finished yet decides nothing; its own check will.
    if (!check || check.status === "queued" || check.status === "running") return null;
    rows.push({ index: (take.payload as VideoPayload).takeSet!.index, generationId, result: check.status === "succeeded" ? (check.result as QaResult) : null });
  }
  const best = pickKeeper(rows);
  if (!best) return null;
  const shot = await opts.repository.getShot(payload.shotId);
  if (!shot) return null;
  const ours = new Set(rows.map((row) => row.generationId));
  if (shot.latestGenerationId && !ours.has(shot.latestGenerationId)) return null;
  if (shot.latestGenerationId !== best.generationId) {
    const previous = rows.find((row) => row.generationId === shot.latestGenerationId)?.result?.trim;
    const trim = trimForKeeper(shot, previous, best.result?.trim, opts.trimEnabled === true);
    await opts.repository.updateShot(shot.id, { latestGenerationId: best.generationId, ...(trim ?? {}), updatedAt: new Date().toISOString() });
  }
  opts.log.append({ jobId: opts.source.id, projectId: payload.projectId, actor: "qa", action: "keep-take", stage: "qa", detail: { shotId: shot.id, take: best.index, of: set.count } });
  return best.generationId;
}
