import { RiffError, invalidInput, isRiffError } from "@riff/core";

export function diskFull(cause?: unknown): RiffError {
  return new RiffError("storage_unavailable", "The disk is full.", "Free space or switch storage in Settings.", { cause });
}

export function storageUnavailable(cause?: unknown): RiffError {
  return new RiffError("storage_unavailable", "Storage could not be reached.", "Check the connection in Settings.", { cause });
}

export type StorageCause = { /** A short code from the failure itself (a network code, an S3 error name or an HTTP status). Never a key or a URL. */ code: string; kind: "network" | "busy" | "refused" | "bucket" | "other" };

const NETWORK = /^(?:ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ENETUNREACH|ENETDOWN|EHOSTUNREACH|EPIPE|UND_ERR_\w+|TimeoutError|NetworkingError|RequestTimeout|RequestTimeoutException|AbortError)$/;
const BUSY = /^(?:SlowDown|Throttling|ThrottlingException|TooManyRequestsException|ServiceUnavailable|InternalError|RequestThrottled)$/;
const REFUSED = /^(?:AccessDenied|InvalidAccessKeyId|SignatureDoesNotMatch|ExpiredToken|InvalidToken|Forbidden|CredentialsProviderError)$/;

/** What kind of failure a storage call met, read from its own error. A passing one (the network, a busy host) is worth trying again. */
export function storageCause(e: unknown): StorageCause {
  const rec = (typeof e === "object" && e !== null ? e : {}) as { code?: unknown; name?: unknown; $metadata?: { httpStatusCode?: number }; cause?: unknown };
  const inner = (typeof rec.cause === "object" && rec.cause !== null ? rec.cause : {}) as { code?: unknown };
  const status = rec.$metadata?.httpStatusCode;
  const names = [rec.code, inner.code, rec.name].filter((v): v is string => typeof v === "string" && /^[\w.-]{2,40}$/.test(v));
  const hit = (pattern: RegExp) => names.find((name) => pattern.test(name));
  if (hit(REFUSED) || status === 401 || status === 403) return { code: hit(REFUSED) ?? String(status), kind: "refused" };
  if (names.includes("NoSuchBucket")) return { code: "NoSuchBucket", kind: "bucket" };
  if (hit(BUSY) || status === 429 || (typeof status === "number" && status >= 500)) return { code: hit(BUSY) ?? String(status), kind: "busy" };
  if (hit(NETWORK)) return { code: hit(NETWORK)!, kind: "network" };
  return { code: names[0] ?? (typeof status === "number" ? String(status) : "unknown"), kind: "other" };
}

/** Whether a storage failure is one that passes: the network dropped, or the host is busy. */
export function passingStorageFailure(e: unknown): boolean {
  const kind = storageCause(e).kind;
  return kind === "network" || kind === "busy";
}

/** A storage failure in plain words, with the cause's own short code so a dropped network, a busy host and a wrong key are told apart. */
export function storageFailed(cause: unknown): RiffError {
  const { code, kind } = storageCause(cause);
  const tail = code === "unknown" ? "" : ` (${code})`;
  if (kind === "refused") return new RiffError("storage_unavailable", "Storage refused the key.", `Check the storage keys in Settings.${tail}`, { cause });
  if (kind === "bucket") return new RiffError("storage_unavailable", "The storage bucket was not found.", `Check the bucket name in Settings.${tail}`, { cause });
  if (kind === "busy") return new RiffError("storage_unavailable", "Storage is busy.", `Try again in a moment.${tail}`, { cause });
  if (kind === "network") return new RiffError("storage_unavailable", "Storage could not be reached: the connection dropped.", `Check your connection, then try again.${tail}`, { cause });
  return new RiffError("storage_unavailable", "Storage could not be reached.", `Check the connection in Settings.${tail}`, { cause });
}

export function saveFailed(): RiffError {
  return invalidInput("The file could not be saved.", "Try again.");
}

export function mapFsError(e: unknown): never {
  if (isRiffError(e)) throw e;
  const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
  if (code === "ENOSPC") throw diskFull(e);
  throw storageUnavailable(e);
}

export const PROBE_FAIL = { ok: false as const, message: "Could not reach storage.", hint: "Check the endpoint, bucket, and keys." };
