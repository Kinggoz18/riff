import { deadTrim, iso, systemClock, type ClipMeasures, type JobQueue, type QaPayload, type QaResult, type Repository } from "@riff/core";
import type { AgentLog } from "../ledger/agent-log.js";
import { projectShots } from "../jobs/sequence-api.js";

export type TakeTrim = NonNullable<QaResult["trim"]>;

/**
 * Proposes where a take's dead head and tail would be cut, and puts that trim on the shot when the take is the shot's clip,
 * the person has set no trim, the setting is on, and this is the first check of the take (an undone trim is not put back by
 * scoring the take again). A continue join is never trimmed on either side.
 */
export async function trimDeadTime(opts: {
  ownerId: string;
  shotId: string;
  generationId: string;
  qaJobId: string;
  measures: ClipMeasures;
  enabled: boolean;
  repository: Repository;
  queue: JobQueue;
  log: AgentLog;
}): Promise<TakeTrim | undefined> {
  const shot = await opts.repository.getShot(opts.shotId);
  if (!shot) return undefined;
  const shots = await projectShots(opts.repository, shot.projectId);
  const next = shots.find((row) => row.index === shot.index + 1);
  const proposal = deadTrim(opts.measures, { keepHead: shot.index > 0 && shot.cut === "continue", keepTail: next?.cut === "continue" });
  if (!proposal) return undefined;
  const earlier = (await opts.queue.list({ ownerId: opts.ownerId, kind: ["qa"], status: ["succeeded"] }, { limit: 200 })).items
    .some((job) => job.id !== opts.qaJobId && (job.payload as QaPayload).generationId === opts.generationId && (job.result as QaResult | null)?.trim);
  const applied = opts.enabled && !earlier && shot.latestGenerationId === opts.generationId && shot.trimInMs === 0 && shot.trimOutMs === null;
  if (applied) {
    await opts.repository.updateShot(shot.id, { trimInMs: proposal.inMs, trimOutMs: proposal.outMs, updatedAt: iso(systemClock.now()) });
    opts.log.append({ jobId: opts.qaJobId, projectId: shot.projectId, actor: "qa", action: "auto-trim", stage: "qa", detail: { shotId: shot.id, inMs: proposal.inMs, outMs: proposal.outMs } });
  }
  return { ...proposal, applied };
}

/**
 * When the keeper switches a shot to another take, the shot's trim follows: the new take's own trim, or none. A trim the
 * person set themselves stays.
 */
export function trimForKeeper(shot: { trimInMs: number; trimOutMs: number | null }, previous: TakeTrim | undefined, best: TakeTrim | undefined, enabled: boolean): { trimInMs: number; trimOutMs: number | null } | null {
  const untouched = (shot.trimInMs === 0 && shot.trimOutMs === null) || (previous?.applied === true && shot.trimInMs === previous.inMs && shot.trimOutMs === previous.outMs);
  if (!untouched) return null;
  return enabled && best ? { trimInMs: best.inMs, trimOutMs: best.outMs } : { trimInMs: 0, trimOutMs: null };
}
