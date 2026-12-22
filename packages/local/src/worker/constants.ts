import type { JobKind } from "@riff/core";

export { JOB_CONCURRENCY } from "@riff/core";
/** Scoring and tagging calls are short and cheap; they get their own slots so renders keep theirs. */
export const VISION_CONCURRENCY = 2;
export const FFMPEG_CONCURRENCY = 1;
export const HEARTBEAT_MS = 15_000;
/** How often a running job is checked for Stop, and how long it gets to wind down before it is finished as cancelled. */
export const CANCEL_POLL_MS = 2_000;
export const CANCEL_GRACE_MS = 8_000;
export const LEASE_MS = 60_000;
export const RECOVER_MS = 30_000;
export const SHUTDOWN_MS = 10_000;
export const HOUR_MS = 3_600_000;
/** How often costs waiting on a provider's bill are checked for a due look-up (the look-ups keep their own schedule). */
export const SETTLE_SWEEP_MS = 5_000;

export const EXCLUSIVE_KINDS: readonly JobKind[] = ["stitch", "export", "trim", "storage-migrate"];

export function isExclusiveKind(kind: JobKind): boolean {
  return (EXCLUSIVE_KINDS as readonly string[]).includes(kind);
}

export function retryInMs(attempts: number, retryAfterSec: number | null): number {
  const fromHeader = (retryAfterSec ?? 0) * 1000;
  const backoff = 2000 * 2 ** attempts;
  return Math.min(60_000, Math.max(fromHeader, backoff));
}

/** The first and the longest wait between tries while nothing can be reached, and what is left of a job's time to report it. */
export const OUTAGE_WAIT_MS = 2_000;
export const OUTAGE_WAIT_MAX_MS = 30_000;
export const OUTAGE_MARGIN_MS = 5_000;

export const WORKER_SYMBOL = Symbol.for("riff.worker");
