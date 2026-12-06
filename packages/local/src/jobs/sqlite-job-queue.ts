import { randomBytes } from "node:crypto";
import {
  JOB_DEFAULTS,
  assertClaimOptions,
  assertEnqueue,
  assertHeartbeat,
  assertResult,
  compareKeys,
  iso,
  leaseLost,
  newId,
  pageSorted,
  systemClock,
  type ClaimedJob,
  type ClaimOptions,
  type Clock,
  type EnqueueInput,
  type HeartbeatUpdate,
  type Id,
  type IsoTime,
  type Job,
  type JobError,
  type JobFilter,
  type JobKind,
  type JobQueue,
  type Page,
  type PageRequest,
  LOCAL,
  deploymentRefusal,
  type Deployment,
} from "@riff/core";
import type { AppDatabase } from "../db/database.js";
import { INTERRUPTED_ERROR, json, TIMEOUT_ERROR, toClaimed, toJob, type JobRow } from "./rows.js";
import { logEvent } from "../worker/log.js";

const desc = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);

function isBusy(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "SQLITE_BUSY";
}

/** SQLite JobQueue. One write transaction per call. Time comes from `clock`. */
export class SqliteJobQueue implements JobQueue {
  constructor(
    private readonly db: AppDatabase,
    private readonly clock: Clock = systemClock,
    /** A job for a tool this deployment leaves out is refused here, whatever screen, link or MCP call asked for it. */
    private readonly deployment: Deployment = LOCAL,
  ) {}

  async enqueue<P>(input: EnqueueInput<P>): Promise<Job<P>> {
    assertEnqueue(input);
    const refusal = deploymentRefusal(this.deployment, input.kind, input.payload);
    if (refusal) throw refusal;
    const maxAttempts = input.maxAttempts ?? JOB_DEFAULTS.maxAttempts;
    const timeoutMs = input.timeoutMs ?? JOB_DEFAULTS.timeoutMs;
    if (input.idempotencyKey) {
      const existing = this.byIdem(input.ownerId, input.kind, input.idempotencyKey);
      if (existing && input.freshIfDead && (existing.status === "failed" || existing.status === "cancelled")) {
        this.db.prepare("UPDATE jobs SET idempotency_key = ? WHERE id = ?").run(`${existing.idempotency_key}:retired:${existing.id}`, existing.id);
      } else if (existing) return toJob<P>(existing);
    }
    const now = this.clock.now();
    const id = newId("job", this.clock);
    const row = {
      id,
      owner_id: input.ownerId,
      kind: input.kind,
      status: "queued",
      payload_json: JSON.stringify(input.payload),
      attempts: 0,
      max_attempts: maxAttempts,
      timeout_ms: timeoutMs,
      idempotency_key: input.idempotencyKey ?? null,
      group_id: input.groupId ?? null,
      run_after: iso(now + (input.delayMs ?? 0)),
      checkpoint_json: null,
      progress_json: null,
      result_json: null,
      error_json: null,
      cancel_requested: 0,
      claim_token: null,
      lease_ms: null,
      lease_expires_at: null,
      created_at: iso(now),
      updated_at: iso(now),
      started_at: null,
      finished_at: null,
    };
    try {
      this.db
        .prepare(
          `INSERT INTO jobs (id, owner_id, kind, status, payload_json, attempts, max_attempts, timeout_ms, idempotency_key, group_id, run_after, checkpoint_json, progress_json, result_json, error_json, cancel_requested, claim_token, lease_ms, lease_expires_at, created_at, updated_at, started_at, finished_at)
           VALUES (@id, @owner_id, @kind, @status, @payload_json, @attempts, @max_attempts, @timeout_ms, @idempotency_key, @group_id, @run_after, @checkpoint_json, @progress_json, @result_json, @error_json, @cancel_requested, @claim_token, @lease_ms, @lease_expires_at, @created_at, @updated_at, @started_at, @finished_at)`,
        )
        .run(row);
    } catch (e) {
      if (input.idempotencyKey && this.isUnique(e)) {
        const again = this.byIdem(input.ownerId, input.kind, input.idempotencyKey);
        if (again) return toJob<P>(again);
      }
      throw e;
    }
    return toJob<P>(row as JobRow);
  }

  async claim(opts: ClaimOptions = {}): Promise<ClaimedJob | null> {
    assertClaimOptions(opts);
    try {
      return this.claimOnce(opts);
    } catch (e) {
      if (isBusy(e)) {
        logEvent({ event: "claim_retry", jobId: null, kind: "worker", code: "sqlite_busy" });
        return this.claimOnce(opts);
      }
      throw e;
    }
  }

  async heartbeat(id: Id, claimToken: string, update: HeartbeatUpdate = {}): Promise<{ cancelRequested: boolean }> {
    const row = this.owned(id, claimToken);
    assertHeartbeat(update);
    const now = this.clock.now();
    const leaseMs = update.leaseMs ?? row.lease_ms ?? JOB_DEFAULTS.leaseMs;
    this.db
      .prepare(
        `UPDATE jobs SET updated_at = ?, lease_ms = ?, lease_expires_at = ?, progress_json = ?, checkpoint_json = ? WHERE id = ?`,
      )
      .run(
        iso(now),
        leaseMs,
        iso(now + leaseMs),
        update.progress === undefined ? row.progress_json : JSON.stringify(update.progress),
        update.checkpoint === undefined ? row.checkpoint_json : JSON.stringify(update.checkpoint),
        id,
      );
    const next = this.row(id);
    return { cancelRequested: next?.cancel_requested === 1 };
  }

  async complete(id: Id, claimToken: string, result: unknown = null): Promise<Job> {
    this.owned(id, claimToken);
    assertResult(result);
    return this.finish(id, { status: "succeeded", result_json: json(result), error_json: null, progress_json: null });
  }

  async fail(id: Id, claimToken: string, error: JobError, opts: { retry?: boolean; retryInMs?: number } = {}): Promise<Job> {
    const row = this.owned(id, claimToken);
    if (opts.retry && row.attempts < row.max_attempts) {
      return this.requeue(row, error, opts.retryInMs ?? 0);
    }
    return this.finish(id, { status: "failed", error_json: JSON.stringify(error), progress_json: null });
  }

  async cancel(id: Id): Promise<Job | null> {
    const row = this.row(id);
    if (!row) return null;
    if (row.status === "queued") return this.finish(id, { status: "cancelled" });
    // A running job is already paid for and is left to finish; only work that has not started is cancelled.
    return toJob(row);
  }

  async ackCancel(id: Id, claimToken: string): Promise<Job> {
    this.owned(id, claimToken);
    return this.finish(id, { status: "cancelled", progress_json: null });
  }

  getByLowerId(id: string): Job | null {
    const row = this.db.prepare("SELECT * FROM jobs WHERE lower(id) = ?").get(id.toLowerCase()) as JobRow | undefined;
    return row ? toJob(row) : null;
  }

  async get(id: Id): Promise<Job | null> {
    const row = this.row(id);
    return row ? toJob(row) : null;
  }

  async list(filter: JobFilter, page?: PageRequest): Promise<Page<Job>> {
    const rows = (filter.projectId
      ? this.db.prepare("SELECT * FROM jobs WHERE owner_id = ? AND json_extract(payload_json, '$.projectId') = ?").all(filter.ownerId, filter.projectId)
      : this.db.prepare("SELECT * FROM jobs WHERE owner_id = ?").all(filter.ownerId)) as JobRow[];
    const jobs = rows
      .map((r) => toJob(r))
      .filter(
        (j) =>
          (!filter.status || filter.status.includes(j.status)) &&
          (!filter.kind || filter.kind.includes(j.kind)) &&
          (!filter.groupId || j.groupId === filter.groupId),
      )
      .sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return pageSorted(jobs, page, (j) => [j.createdAt, j.id], desc);
  }

  async recover(): Promise<number> {
    const now = this.clock.now();
    const running = this.db.prepare("SELECT * FROM jobs WHERE status = 'running'").all() as JobRow[];
    let n = 0;
    for (const row of running) {
      const leaseGone = row.lease_expires_at !== null && Date.parse(row.lease_expires_at) <= now;
      const overrun = row.started_at !== null && Date.parse(row.started_at) + row.timeout_ms <= now;
      if (!leaseGone && !overrun) continue;
      n++;
      // Only a job that ran past its own time limit took too long; a lost lease alone means its worker stopped.
      const why = overrun ? TIMEOUT_ERROR : INTERRUPTED_ERROR;
      if (row.cancel_requested === 1) this.finish(row.id, { status: "cancelled", progress_json: null });
      else if (row.attempts < row.max_attempts) this.requeue(row, why, 0);
      else this.finish(row.id, { status: "failed", error_json: JSON.stringify(why), progress_json: null });
    }
    return n;
  }

  async purge(finishedBefore: IsoTime): Promise<number> {
    const r = this.db
      .prepare(
        `DELETE FROM jobs WHERE status IN ('succeeded', 'failed', 'cancelled') AND finished_at IS NOT NULL AND finished_at < ?`,
      )
      .run(finishedBefore);
    return r.changes;
  }

  private claimOnce(opts: ClaimOptions): ClaimedJob | null {
    const now = this.clock.now();
    const nowIso = iso(now);
    const leaseMs = opts.leaseMs ?? JOB_DEFAULTS.leaseMs;
    const token = randomBytes(16).toString("hex");
    const leaseExpires = iso(now + leaseMs);
    const kinds = opts.kinds;
    const run = this.db.transaction(() => {
      let row: JobRow | undefined;
      if (kinds && kinds.length > 0) {
        const ph = kinds.map(() => "?").join(", ");
        row = this.db
          .prepare(
            `UPDATE jobs SET status = 'running', error_json = NULL, attempts = attempts + 1, started_at = ?, updated_at = ?, claim_token = ?, lease_ms = ?, lease_expires_at = ?
             WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_after <= ? AND kind IN (${ph}) ORDER BY run_after, created_at, id LIMIT 1)
             RETURNING *`,
          )
          .get(nowIso, nowIso, token, leaseMs, leaseExpires, nowIso, ...kinds) as JobRow | undefined;
      } else {
        row = this.db
          .prepare(
            `UPDATE jobs SET status = 'running', error_json = NULL, attempts = attempts + 1, started_at = ?, updated_at = ?, claim_token = ?, lease_ms = ?, lease_expires_at = ?
             WHERE id = (SELECT id FROM jobs WHERE status = 'queued' AND run_after <= ? ORDER BY run_after, created_at, id LIMIT 1)
             RETURNING *`,
          )
          .get(nowIso, nowIso, token, leaseMs, leaseExpires, nowIso) as JobRow | undefined;
      }
      return row ?? null;
    });
    const row = run();
    return row ? toClaimed(row) : null;
  }

  private owned(id: Id, claimToken: string): JobRow {
    const row = this.row(id);
    if (
      !row ||
      row.status !== "running" ||
      row.claim_token !== claimToken ||
      row.lease_expires_at === null ||
      Date.parse(row.lease_expires_at) <= this.clock.now()
    ) {
      throw leaseLost();
    }
    return row;
  }

  private requeue(row: JobRow, error: JobError, delayMs: number): Job {
    const now = iso(this.clock.now());
    this.db
      .prepare(
        `UPDATE jobs SET status = 'queued', error_json = ?, progress_json = NULL, run_after = ?, updated_at = ?, claim_token = NULL, lease_ms = NULL, lease_expires_at = NULL WHERE id = ?`,
      )
      .run(JSON.stringify(error), iso(this.clock.now() + delayMs), now, row.id);
    return toJob(this.row(row.id) as JobRow);
  }

  private finish(id: Id, patch: { status: string; result_json?: string | null; error_json?: string | null; progress_json?: string | null }): Job {
    const now = iso(this.clock.now());
    const current = this.row(id) as JobRow;
    this.db
      .prepare(
        `UPDATE jobs SET status = ?, result_json = ?, error_json = ?, progress_json = ?, updated_at = ?, finished_at = ?, claim_token = NULL, lease_ms = NULL, lease_expires_at = NULL WHERE id = ?`,
      )
      .run(
        patch.status,
        patch.result_json === undefined ? current.result_json : patch.result_json,
        patch.error_json === undefined ? current.error_json : patch.error_json,
        patch.progress_json === undefined ? current.progress_json : patch.progress_json,
        now,
        now,
        id,
      );
    return toJob(this.row(id) as JobRow);
  }

  private row(id: Id): JobRow | undefined {
    return this.db.prepare("SELECT * FROM jobs WHERE id = ?").get(id) as JobRow | undefined;
  }

  private byIdem(ownerId: Id, kind: JobKind, key: string): JobRow | undefined {
    return this.db
      .prepare("SELECT * FROM jobs WHERE owner_id = ? AND kind = ? AND idempotency_key = ?")
      .get(ownerId, kind, key) as JobRow | undefined;
  }

  private isUnique(e: unknown): boolean {
    const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
    return code === "SQLITE_CONSTRAINT_UNIQUE" || code === "SQLITE_CONSTRAINT";
  }
}
