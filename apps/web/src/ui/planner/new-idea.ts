/** What a job says of a plan made from another idea. */
type PlanJob = {
  id: string; kind: string; status: string; createdAt: string;
  error?: { message: string; hint: string } | null;
  payload: { projectId?: string; mode?: string; variant?: unknown; newIdea?: unknown };
};

/**
 * The plan from another idea this film waits for: one being written, or one that failed or was stopped with nothing made of the
 * film since. The film keeps its last plan until the new one is ready, so until then the idea is on its job and nowhere else.
 */
export function openIdea<J extends PlanJob>(jobs: readonly J[], projectId: string | undefined): J | null {
  const last = jobs.filter(job => job.kind === "plan" && job.payload.projectId === projectId && !job.payload.mode && !job.payload.variant)
    .reduce<J | null>((newest, job) => (!newest || job.createdAt > newest.createdAt ? job : newest), null);
  if (!last?.payload.newIdea || last.status === "succeeded") return null;
  return beingWritten(last) || !jobs.some(job => job.createdAt > last.createdAt) ? last : null;
}

export const beingWritten = (job: { status: string }): boolean => job.status === "queued" || job.status === "running";

/** What is said when it failed: why, and, where the film has shots (`planned`), that nothing was lost. */
export function ideaFailed(job: PlanJob, planned: boolean): { message: string; hint: string; jobId: string } {
  return { message: job.error?.message ?? "That did not finish.", hint: `${job.error?.hint || "Try again."}${planned ? " Your last plan is still here." : ""}`, jobId: job.id };
}

const LEFT = "riff.planner.left-idea:";
/** The person went back from an idea to the film as it is, so opening Planner does not bring that idea up again. */
export function leaveIdea(projectId: string, jobId: string) {
  try { localStorage.setItem(LEFT + projectId, jobId); } catch { /* It is offered once more next time. */ }
}
export function ideaLeft(projectId: string, jobId: string): boolean {
  try { return localStorage.getItem(LEFT + projectId) === jobId; } catch { return false; }
}
