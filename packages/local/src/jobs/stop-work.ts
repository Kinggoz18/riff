import { iso, plannerProjectOf, systemClock, type Clock, type Job, type JobQueue, type Repository } from "@riff/core";
import { findPlannerProject } from "./plan-api.js";

/**
 * Stops the work of one short: everything waiting is cancelled, and what is running starts nothing after it. The mark goes on
 * the short first, so a clip that ends while the rest is being cancelled does not slip its next one in. Returns how many were.
 */
export async function stopPlannerWork(opts: { ownerId: string; projectId?: string; queue: JobQueue; repository: Repository; clock?: Clock }): Promise<number> {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) return 0;
  const now = iso((opts.clock ?? systemClock).now());
  await opts.repository.saveProject({ ...project, world: { ...project.world, stoppedAt: now }, updatedAt: now });
  const all: Job[] = [];
  let cursor: string | undefined;
  do { const page = await opts.queue.list({ ownerId: opts.ownerId }, { limit: 200, cursor }); all.push(...page.items); cursor = page.nextCursor ?? undefined; } while (cursor);
  const mine = new Set(all.filter((job) => plannerProjectOf(job.payload) === project.id).map((job) => job.id));
  const waiting = all.filter((job) => job.status === "queued" && (mine.has(job.id) || mine.has((job.payload as { sourceJobId?: string } | null)?.sourceJobId ?? "")));
  for (const job of waiting) await opts.queue.cancel(job.id);
  return waiting.length;
}
