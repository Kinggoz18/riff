import { iso, systemClock, type Clock } from "../clock.js";
import { leaseLost } from "../errors.js";
import { newId } from "../ids.js";
import { JOB_DEFAULTS, assertClaimOptions, assertEnqueue, assertHeartbeat, assertResult, type ClaimOptions, type EnqueueInput, type HeartbeatUpdate, type JobFilter, type JobQueue } from "../job-queue.js";
import { compareKeys, pageSorted } from "../page.js";
import type { ClaimedJob, Id, IsoTime, Job, JobError, Page, PageRequest } from "../types.js";

declare function structuredClone<T>(value: T): T;

interface Row {
  job: Job;
  claimToken: string | null;
  leaseMs: number;
  leaseExpiresAt: number;
}

const TIMEOUT: JobError = { code: "timeout", message: "The job took too long.", hint: "Reshoot, or try a shorter clip." };
const INTERRUPTED: JobError = { code: "lease_lost", message: "The app stopped while this job was running.", hint: "It picks up where it left off. If it does not, start it again." };
const desc = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);

/**
 * In-memory JobQueue for tests. Single-threaded JS makes each method atomic, which is the behavior the SQLite
 * queue gets from one write transaction per call.
 */
export class MemoryJobQueue implements JobQueue {
  private rows = new Map<Id, Row>();
  private tokens = 0;
  constructor(private readonly clock: Clock = systemClock) {}

  async enqueue<P>(input: EnqueueInput<P>): Promise<Job<P>> {
    assertEnqueue(input);
    const maxAttempts = input.maxAttempts ?? JOB_DEFAULTS.maxAttempts;
    const timeoutMs = input.timeoutMs ?? JOB_DEFAULTS.timeoutMs;
    if (input.idempotencyKey) {
      for (const r of this.rows.values()) {
        if (r.job.ownerId === input.ownerId && r.job.kind === input.kind && r.job.idempotencyKey === input.idempotencyKey) {
          if (input.freshIfDead && (r.job.status === "failed" || r.job.status === "cancelled")) r.job.idempotencyKey = `${input.idempotencyKey}:retired:${r.job.id}`;
          else return structuredClone(r.job) as Job<P>;
        }
      }
    }
    const now = this.clock.now();
    const job: Job<P> = {
      id: newId("job", this.clock), ownerId: input.ownerId, kind: input.kind, status: "queued", payload: structuredClone(input.payload),
      attempts: 0, maxAttempts, timeoutMs, idempotencyKey: input.idempotencyKey ?? null, groupId: input.groupId ?? null,
      runAfter: iso(now + (input.delayMs ?? 0)), checkpoint: null, progress: null, result: null, error: null, cancelRequested: false,
      createdAt: iso(now), updatedAt: iso(now), startedAt: null, finishedAt: null,
    };
    this.rows.set(job.id, { job, claimToken: null, leaseMs: 0, leaseExpiresAt: 0 });
    return structuredClone(job);
  }

  async claim(opts: ClaimOptions = {}): Promise<ClaimedJob | null> {
    assertClaimOptions(opts);
    const now = this.clock.now();
    const due = [...this.rows.values()]
      .filter((r) => r.job.status === "queued" && Date.parse(r.job.runAfter) <= now && (!opts.kinds || opts.kinds.includes(r.job.kind)))
      .sort((a, b) => compareKeys([a.job.runAfter, a.job.createdAt, a.job.id], [b.job.runAfter, b.job.createdAt, b.job.id]));
    const row = due[0];
    if (!row) return null;
    const leaseMs = opts.leaseMs ?? JOB_DEFAULTS.leaseMs;
    row.claimToken = `t${++this.tokens}`;
    row.leaseMs = leaseMs;
    row.leaseExpiresAt = now + leaseMs;
    row.job = { ...row.job, status: "running", error: null, attempts: row.job.attempts + 1, startedAt: iso(now), updatedAt: iso(now) };
    return structuredClone({ ...row.job, claimToken: row.claimToken, leaseExpiresAt: iso(row.leaseExpiresAt) });
  }

  async heartbeat(id: Id, claimToken: string, update: HeartbeatUpdate = {}) {
    const row = this.owned(id, claimToken);
    assertHeartbeat(update);
    const now = this.clock.now();
    row.leaseExpiresAt = now + (update.leaseMs ?? row.leaseMs);
    row.job = {
      ...row.job,
      progress: update.progress === undefined ? row.job.progress : structuredClone(update.progress),
      checkpoint: update.checkpoint === undefined ? row.job.checkpoint : structuredClone(update.checkpoint),
      updatedAt: iso(now),
    };
    return { cancelRequested: row.job.cancelRequested };
  }

  async complete(id: Id, claimToken: string, result: unknown = null) {
    const row = this.owned(id, claimToken);
    assertResult(result);
    return this.finish(row, { status: "succeeded", result: structuredClone(result), error: null, progress: null });
  }

  async fail(id: Id, claimToken: string, error: JobError, opts: { retry?: boolean; retryInMs?: number } = {}) {
    const row = this.owned(id, claimToken);
    if (opts.retry && row.job.attempts < row.job.maxAttempts) return this.requeue(row, error, opts.retryInMs ?? 0);
    return this.finish(row, { status: "failed", error: structuredClone(error) });
  }

  async cancel(id: Id) {
    const row = this.rows.get(id);
    if (!row) return null;
    if (row.job.status === "queued") return this.finish(row, { status: "cancelled" });
    // A running job is already paid for and is left to finish; only work that has not started is cancelled.
    return structuredClone(row.job);
  }

  async ackCancel(id: Id, claimToken: string) {
    return this.finish(this.owned(id, claimToken), { status: "cancelled", progress: null });
  }

  async get(id: Id) {
    const row = this.rows.get(id);
    return row ? structuredClone(row.job) : null;
  }

  async list(filter: JobFilter, page?: PageRequest): Promise<Page<Job>> {
    const rows = [...this.rows.values()].map((r) => r.job)
      .filter((j) => j.ownerId === filter.ownerId && (!filter.status || filter.status.includes(j.status)) && (!filter.kind || filter.kind.includes(j.kind)) && (!filter.groupId || j.groupId === filter.groupId))
      .filter((j) => !filter.projectId || (j.payload as { projectId?: string } | null)?.projectId === filter.projectId)
      .sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return structuredClone(pageSorted(rows, page, (j) => [j.createdAt, j.id], desc));
  }

  async recover() {
    const now = this.clock.now();
    let n = 0;
    for (const row of this.rows.values()) {
      if (row.job.status !== "running") continue;
      const leaseGone = row.leaseExpiresAt <= now;
      const overrun = row.job.startedAt !== null && Date.parse(row.job.startedAt) + row.job.timeoutMs <= now;
      if (!leaseGone && !overrun) continue;
      n++;
      if (row.job.cancelRequested) this.finish(row, { status: "cancelled", progress: null });
      else if (row.job.attempts < row.job.maxAttempts) this.requeue(row, overrun ? TIMEOUT : INTERRUPTED, 0);
      else this.finish(row, { status: "failed", error: overrun ? TIMEOUT : INTERRUPTED });
    }
    return n;
  }

  async purge(finishedBefore: IsoTime) {
    const cutoff = Date.parse(finishedBefore);
    let n = 0;
    for (const [id, row] of this.rows) {
      const j = row.job;
      if ((j.status === "succeeded" || j.status === "failed" || j.status === "cancelled") && j.finishedAt !== null && Date.parse(j.finishedAt) < cutoff) {
        this.rows.delete(id);
        n++;
      }
    }
    return n;
  }

  private owned(id: Id, claimToken: string): Row {
    const row = this.rows.get(id);
    if (!row || row.job.status !== "running" || row.claimToken !== claimToken || row.leaseExpiresAt <= this.clock.now()) throw leaseLost();
    return row;
  }

  private requeue(row: Row, error: JobError, delayMs: number): Job {
    const now = this.clock.now();
    row.claimToken = null;
    row.job = { ...row.job, status: "queued", error: structuredClone(error), progress: null, runAfter: iso(now + delayMs), updatedAt: iso(now) };
    return structuredClone(row.job);
  }

  private finish(row: Row, patch: Partial<Job>): Job {
    const now = iso(this.clock.now());
    row.claimToken = null;
    row.job = { ...row.job, ...patch, updatedAt: now, finishedAt: now };
    return structuredClone(row.job);
  }
}
