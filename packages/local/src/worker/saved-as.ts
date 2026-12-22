import type { JobQueue } from "@riff/core";

/**
 * What a job's result is saved as, chosen once and kept with the job. A job can be run again after its result was saved: the
 * connection dropped, the computer stalled, the app was closed. It then writes the same files. Under new ids a shot listed one
 * picture as two versions, and each copy was tagged at a price.
 */
export async function savedAs<T extends object>(job: { id: string }, queue: JobQueue, save: (update: { checkpoint: unknown }) => Promise<unknown>, choose: () => T): Promise<T> {
  const before = (await queue.get(job.id))?.checkpoint as { outputIds?: T } | null;
  if (before?.outputIds) return before.outputIds;
  const outputIds = choose();
  await save({ checkpoint: { ...before, outputIds } });
  return outputIds;
}
