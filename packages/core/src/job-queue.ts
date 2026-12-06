import { invalidInput } from "./errors.js";
import { assertJson } from "./json.js";
import type { ClaimedJob, Id, IsoTime, Job, JobError, JobKind, JobProgress, JobStatus, Page, PageRequest } from "./types.js";

export interface EnqueueInput<P> {
  ownerId: Id;
  kind: JobKind;
  payload: P;
  /** Default 3. */
  maxAttempts?: number;
  /** Default 15 minutes. */
  timeoutMs?: number;
  idempotencyKey?: string;
  /**
   * For work a person starts and may start again: when the job already using this key failed or was cancelled,
   * start a fresh job instead of returning that dead one. The old job keeps its history under a retired key.
   */
  freshIfDead?: boolean;
  groupId?: Id;
  /** Delay before the first claim. Default 0. */
  delayMs?: number;
}

export interface ClaimOptions {
  /** Only claim these kinds. Default: any kind. */
  kinds?: JobKind[];
  /** How long the claim holds without a heartbeat. Default 60 s. */
  leaseMs?: number;
}

export interface HeartbeatUpdate {
  progress?: JobProgress;
  /** Replaces the stored checkpoint. */
  checkpoint?: unknown;
  /** Extends the lease by this much from now. Default: the lease length used at claim. */
  leaseMs?: number;
}

export interface JobFilter {
  ownerId: Id;
  status?: JobStatus[];
  kind?: JobKind[];
  groupId?: Id;
  projectId?: Id;
}

export const JOB_DEFAULTS = { maxAttempts: 3, timeoutMs: 15 * 60_000, leaseMs: 60_000 } as const;

/** How many model jobs the worker runs at the same time. Screens that start several read it, so they never ask for more. */
export const JOB_CONCURRENCY = 2;

/**
 * Durable work queue. Survives restarts: queued and running jobs are picked up again on boot.
 *
 * Contract:
 * - enqueue returns a "queued" job with attempts 0, progress/result/error/checkpoint null, cancelRequested false.
 *   Payload, checkpoint and result are plain JSON (see `assertJson`); anything else rejects with "invalid_input".
 *   maxAttempts is an integer >= 1, timeoutMs is > 0, delayMs is >= 0, and an idempotency key is 1..200 characters.
 *   With an idempotencyKey already used by the same owner and kind, it returns the existing job unchanged
 *   (a different owner or kind is a different job). The stored payload is not replaced.
 * - claim atomically takes the oldest claimable job (queued, runAfter <= now; ordered by runAfter, createdAt, id),
 *   sets "running", increments attempts, sets startedAt to now, issues a new claimToken and a lease, and returns it;
 *   null when nothing is claimable. Concurrent claims never return the same job. A job that was cancelled or
 *   finished is never claimed.
 * - Every write by a worker (heartbeat, complete, fail, ackCancel) needs the current claimToken and a lease that has
 *   not expired (`now < leaseExpiresAt`). A stale token or an expired lease rejects with RiffError "lease_lost" and
 *   changes nothing, including when `recover` has not run yet. A dead worker cannot extend its own lease.
 * - heartbeat extends the lease, stores progress and checkpoint, and reports cancelRequested. Progress fraction is
 *   0..1, the label is non-empty, and etaSec is null or >= 0.
 * - complete sets "succeeded", stores result, clears progress, sets finishedAt. It wins if the worker finishes before
 *   it acknowledges a cancel request.
 * - fail with retry true and attempts < maxAttempts sets "queued" with runAfter = now + retryInMs (default 0), keeps
 *   the checkpoint, keeps the error, and clears progress; otherwise sets "failed" with the error and finishedAt.
 * - cancel: queued -> "cancelled" now; running and finished jobs are unchanged (a running job is left to finish, so
 *   Stop never throws away a generation that is already being paid for). Returns the job, or null for an unknown id.
 * - ackCancel moves a running job to "cancelled".
 * - recover handles running jobs whose lease expired (worker died) or whose attempt ran past startedAt + timeoutMs
 *   (worker hung): it invalidates the claimToken, then requeues the job (keeping attempts and checkpoint) when
 *   attempts < maxAttempts, else fails it with code "timeout". A running job with cancelRequested becomes "cancelled"
 *   instead. Returns how many jobs it changed. The worker runs it on boot and every lease interval.
 * - list is scoped to ownerId, newest first (createdAt desc, id desc), paginated.
 * - purge deletes finished jobs (succeeded, failed, cancelled) with finishedAt strictly before the given time. A job
 *   finished at exactly that time stays. Returns the count. Running and queued jobs are never purged.
 * - Implementations call `assertEnqueue`, `assertClaimOptions`, `assertHeartbeat` and `assertResult` before writing.
 */
export interface JobQueue {
  enqueue<P>(input: EnqueueInput<P>): Promise<Job<P>>;
  claim(opts?: ClaimOptions): Promise<ClaimedJob | null>;
  heartbeat(id: Id, claimToken: string, update?: HeartbeatUpdate): Promise<{ cancelRequested: boolean }>;
  complete(id: Id, claimToken: string, result?: unknown): Promise<Job>;
  fail(id: Id, claimToken: string, error: JobError, opts?: { retry?: boolean; retryInMs?: number }): Promise<Job>;
  cancel(id: Id): Promise<Job | null>;
  ackCancel(id: Id, claimToken: string): Promise<Job>;
  get(id: Id): Promise<Job | null>;
  list(filter: JobFilter, page?: PageRequest): Promise<Page<Job>>;
  recover(): Promise<number>;
  purge(finishedBefore: IsoTime): Promise<number>;
}

/** Shared checks so every JobQueue rejects the same input. Call at the start of `enqueue`. */
export function assertEnqueue<P>(input: EnqueueInput<P>): void {
  const maxAttempts = input.maxAttempts ?? JOB_DEFAULTS.maxAttempts;
  const timeoutMs = input.timeoutMs ?? JOB_DEFAULTS.timeoutMs;
  const delayMs = input.delayMs ?? 0;
  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) throw invalidInput("The job settings are not valid.", "Use at least one attempt.");
  if (!(timeoutMs > 0)) throw invalidInput("The job settings are not valid.", "Use a positive timeout.");
  if (!(delayMs >= 0)) throw invalidInput("The job settings are not valid.", "Use a delay of zero or more.");
  if (input.idempotencyKey !== undefined && (input.idempotencyKey.length < 1 || input.idempotencyKey.length > 200)) {
    throw invalidInput("The idempotency key is not valid.", "Use 1 to 200 characters, or leave it out.");
  }
  assertJson(input.payload, "The job payload");
}

/** Call at the start of `claim`. */
export function assertClaimOptions(opts: ClaimOptions | undefined): void {
  if (opts?.leaseMs !== undefined && !(opts.leaseMs > 0)) throw invalidInput("The job settings are not valid.", "Use a positive lease.");
}

/** Call after the lease check succeeds and before writing. A dead lease still rejects with "lease_lost". */
export function assertHeartbeat(update: HeartbeatUpdate | undefined): void {
  if (!update) return;
  if (update.leaseMs !== undefined && !(update.leaseMs > 0)) throw invalidInput("The job settings are not valid.", "Use a positive lease.");
  if (update.progress !== undefined) {
    assertJson(update.progress, "The job progress");
    const { fraction, label, etaSec } = update.progress;
    if (!(fraction >= 0 && fraction <= 1) || label.trim().length === 0 || !(etaSec === null || etaSec >= 0)) {
      throw invalidInput("The progress update is not valid.", "Report a fraction from 0 to 1 and a short label.");
    }
  }
  if (update.checkpoint !== undefined) assertJson(update.checkpoint, "The job checkpoint");
}

/** Call at the start of `complete`. `null` means the job succeeded with no result body. */
export function assertResult(result: unknown): void {
  if (result !== null) assertJson(result, "The job result");
}
