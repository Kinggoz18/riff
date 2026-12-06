import type { ClaimedJob, IsoTime, Job, JobError, JobKind, JobProgress, JobStatus } from "@riff/core";

export interface JobRow {
  id: string;
  owner_id: string;
  kind: string;
  status: string;
  payload_json: string;
  attempts: number;
  max_attempts: number;
  timeout_ms: number;
  idempotency_key: string | null;
  group_id: string | null;
  run_after: string;
  checkpoint_json: string | null;
  progress_json: string | null;
  result_json: string | null;
  error_json: string | null;
  cancel_requested: number;
  claim_token: string | null;
  lease_ms: number | null;
  lease_expires_at: string | null;
  created_at: string;
  updated_at: string;
  started_at: string | null;
  finished_at: string | null;
}

function parse<T>(text: string | null, fallback: T): T {
  if (text === null) return fallback;
  return JSON.parse(text) as T;
}

export function toJob<P = unknown>(row: JobRow): Job<P> {
  return {
    id: row.id,
    ownerId: row.owner_id,
    kind: row.kind as JobKind,
    status: row.status as JobStatus,
    payload: parse<P>(row.payload_json, null as P),
    attempts: row.attempts,
    maxAttempts: row.max_attempts,
    timeoutMs: row.timeout_ms,
    idempotencyKey: row.idempotency_key,
    groupId: row.group_id,
    runAfter: row.run_after as IsoTime,
    checkpoint: parse(row.checkpoint_json, null),
    progress: parse<JobProgress | null>(row.progress_json, null),
    result: parse(row.result_json, null),
    error: parse<JobError | null>(row.error_json, null),
    cancelRequested: row.cancel_requested === 1,
    createdAt: row.created_at as IsoTime,
    updatedAt: row.updated_at as IsoTime,
    startedAt: row.started_at as IsoTime | null,
    finishedAt: row.finished_at as IsoTime | null,
  };
}

export function toClaimed<P = unknown>(row: JobRow): ClaimedJob<P> {
  return {
    ...toJob<P>(row),
    claimToken: row.claim_token ?? "",
    leaseExpiresAt: (row.lease_expires_at ?? "") as IsoTime,
  };
}

export const TIMEOUT_ERROR: JobError = {
  code: "timeout",
  message: "The job took too long.",
  hint: "Reshoot, or try a shorter clip.",
};

/**
 * The app stopped (or its worker did) while the job was running: nothing took too long. The job is picked up again from
 * what it had saved, so this is a note on a waiting job, not a failure, unless its attempts are used up.
 */
export const INTERRUPTED_ERROR: JobError = {
  code: "lease_lost",
  message: "The app stopped while this job was running.",
  hint: "It picks up where it left off. If it does not, start it again.",
};

export const json = (v: unknown): string | null => (v === null || v === undefined ? null : JSON.stringify(v));
