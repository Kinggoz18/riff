export type PollJob = { status: string; qa?: { status: string } | null };

/** A finished picture the check found a fault in, which the server makes once more (`remakeFaultyStill`); a remake is not made again. */
export function madeAgain(job: PollJob): boolean {
  const { payload, result } = job as { payload?: { replaces?: unknown } | null; result?: { check?: { faults?: unknown[] } } | null };
  return job.status === "succeeded" && !payload?.replaces && Boolean(result?.check?.faults?.length);
}

export function jobsNeedPolling(jobs: readonly PollJob[]): boolean {
  return jobs.some(job => job.status === "queued" || job.status === "running" || job.qa?.status === "running");
}

/**
 * How long a screen goes on looking after its last job ends. The server queues a job's next step (the join after a film's last
 * HD clip, the shots after a cast picture, a faulty picture made again) a moment after the job ends. A screen that stopped at
 * the first look with nothing at work could look in that moment, and then never showed what was made next.
 */
export const NEXT_STEP_MS = 8_000;

/** Whether a screen should look again: something is at work, or was a moment ago where one job leads to another (`leadsOn`). `seen` is when it last saw work. */
export function newsDue(seen: { at: number }, jobs: readonly PollJob[], leadsOn = true, now = Date.now()): boolean {
  if (jobsNeedPolling(jobs)) { seen.at = now; return true; }
  return leadsOn && seen.at > 0 && now - seen.at < NEXT_STEP_MS;
}

/** Schedule one read at a time, ending at an outcome or when the view is disposed. */
export function watchJobs(opts: {
  initial: readonly PollJob[];
  read: () => Promise<readonly PollJob[] | undefined>;
  immediate?: boolean;
  visible?: () => boolean;
  /** When this screen last saw work, and whether what it now shows may lead to another job (`newsDue`). Without it the watch ends at the first outcome. */
  next?: { seen: { at: number }; leadsOn: (jobs: readonly PollJob[]) => boolean };
}): () => void {
  const due = (jobs: readonly PollJob[]) => (opts.next ? newsDue(opts.next.seen, jobs, opts.next.leadsOn(jobs)) : jobsNeedPolling(jobs));
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    if (opts.visible && !opts.visible()) { schedule(); return; }
    try {
      const jobs = await opts.read();
      if (!stopped && jobs && due(jobs)) schedule();
    } catch {
      // An explicit refresh can recover a failed read without an idle loop.
    }
  };
  const schedule = () => { timer = setTimeout(() => void tick(), 1000); };
  if (opts.immediate) void tick();
  else if (due(opts.initial)) schedule();
  return () => { stopped = true; clearTimeout(timer); };
}
