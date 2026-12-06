export type PollJob = { status: string; qa?: { status: string } | null };

export function jobsNeedPolling(jobs: readonly PollJob[]): boolean {
  return jobs.some(job => job.status === "queued" || job.status === "running" || job.qa?.status === "running");
}

/** Schedule one read at a time, ending at an outcome or when the view is disposed. */
export function watchJobs(opts: {
  initial: readonly PollJob[];
  read: () => Promise<readonly PollJob[] | undefined>;
  immediate?: boolean;
  visible?: () => boolean;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tick = async () => {
    if (stopped) return;
    if (opts.visible && !opts.visible()) { schedule(); return; }
    try {
      const jobs = await opts.read();
      if (!stopped && jobs && jobsNeedPolling(jobs)) schedule();
    } catch {
      // An explicit refresh can recover a failed read without an idle loop.
    }
  };
  const schedule = () => { timer = setTimeout(() => void tick(), 1000); };
  if (opts.immediate) void tick();
  else if (jobsNeedPolling(opts.initial)) schedule();
  return () => { stopped = true; clearTimeout(timer); };
}
