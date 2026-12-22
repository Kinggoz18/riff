import { plannerProjectOf, type Repository } from "@riff/core";

/**
 * How long a person's request keeps a run going by itself. A step queued longer ago than this belongs to a run nobody has
 * asked for since: when it finishes after a restart, the run stops there and its next step waits for the person (Resume in
 * Planner), the same as a run cut short. It holds for every kind of film; it only stops old work starting new paid calls.
 */
export const STALE_RUN_MS = 6 * 60 * 60 * 1000;

/** Whether this finished step was asked for so long ago that the run must not carry on by itself. */
export function staleRun(job: { createdAt: string }, nowMs: number): boolean {
  const at = Date.parse(job.createdAt);
  return Number.isFinite(at) && nowMs - at > STALE_RUN_MS;
}

/**
 * Whether the person pressed Stop in this short since the step was asked for. What was running then finishes and is paid for;
 * the shot, picture or new take it would have started next is not.
 */
export async function stoppedRun(job: { createdAt: string; payload: unknown }, repository: Repository): Promise<boolean> {
  const project = plannerProjectOf(job.payload);
  const at = project ? (await repository.getProject(project))?.world.stoppedAt : undefined;
  return typeof at === "string" && job.createdAt <= at;
}

/** Why a run ends with the step that just finished, in words for the log; null when it goes on to its next one. */
export async function runOver(job: { createdAt: string; payload: unknown }, nowMs: number, repository: Repository): Promise<string | null> {
  if (staleRun(job, nowMs)) return "This run was asked for over six hours ago, so it stops here. Carry it on from Planner.";
  return (await stoppedRun(job, repository)) ? "Stop was pressed while this was being made, so the run ends with it." : null;
}
