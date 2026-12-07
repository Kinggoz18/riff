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
