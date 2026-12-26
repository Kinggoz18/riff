/** The most ffmpeg processes one export runs at the same time. A film's clips were once all measured together, one process or two each. */
export const PROCESSES_AT_ONCE = 2;

/** Runs `work` on every item, a few at a time, and gives the answers in the items' order. The first failure stops what has not started. */
export async function inTurns<T, R>(items: readonly T[], work: (item: T, index: number) => Promise<R>, atOnce = PROCESSES_AT_ONCE): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0, failed = false;
  await Promise.all(Array.from({ length: Math.min(atOnce, items.length) }, async () => {
    while (next < items.length && !failed) {
      const index = next++;
      try { out[index] = await work(items[index]!, index); } catch (error) { failed = true; throw error; }
    }
  }));
  return out;
}
