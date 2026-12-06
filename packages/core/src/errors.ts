import type { ErrorCode, JobError } from "./types.js";

const RIFF_ERROR = Symbol.for("riff.error");

const RETRYABLE: ReadonlySet<ErrorCode> = new Set(["provider_rate_limited", "provider_unavailable", "storage_unavailable", "timeout"]);

/**
 * The one error type that crosses an interface boundary.
 * `message` says what failed and `hint` says what to do next; both are shown to the user as is,
 * so they never contain secrets, stack traces or raw provider payloads.
 */
export class RiffError extends Error {
  readonly [RIFF_ERROR] = true;
  readonly code: ErrorCode;
  readonly hint: string;
  readonly retryable: boolean;
  /** Seconds the caller should wait before retrying, when the provider said so. */
  readonly retryAfterSec: number | null;
  readonly networkCode?: string;
  readonly httpStatus?: number;

  constructor(code: ErrorCode, message: string, hint: string, opts: { retryable?: boolean; retryAfterSec?: number | null; cause?: unknown; networkCode?: string; httpStatus?: number } = {}) {
    super(message, opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = "RiffError";
    this.code = code;
    this.hint = hint;
    this.retryable = opts.retryable ?? RETRYABLE.has(code);
    this.retryAfterSec = opts.retryAfterSec ?? null;
    this.networkCode = opts.networkCode;
    this.httpStatus = opts.httpStatus;
  }

  toJobError(): JobError {
    return { code: this.code, message: this.message, hint: this.hint };
  }
}

export function isRiffError(e: unknown, code?: ErrorCode): e is RiffError {
  return (e instanceof RiffError || (e instanceof Error && (e as unknown as Record<symbol, unknown>)[Symbol.for("riff.error")] === true)) && (code === undefined || (e as RiffError).code === code);
}

/** Wraps anything thrown into a RiffError without leaking its text to the UI. */
export function toRiffError(e: unknown): RiffError {
  if (isRiffError(e)) return e;
  return new RiffError("internal", "Something went wrong.", "Try again. If it keeps happening, run npm run doctor.", { cause: e });
}

export const notFound = (what: string) => new RiffError("not_found", `${what} was not found.`, "Refresh the page and try again.");
export const conflict = (message: string, hint: string) => new RiffError("conflict", message, hint);
export const invalidInput = (message: string, hint: string) => new RiffError("invalid_input", message, hint);
export const leaseLost = () => new RiffError("lease_lost", "This job is no longer held by this worker.", "No action needed; another attempt owns it.");
export const storageLocalOnly = () =>
  new RiffError("storage_local_only", "Paid features need a bucket.", "Switch to S3 in Settings so models can fetch files.");
