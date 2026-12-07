import { invalidInput } from "./errors.js";
import type { Page, PageRequest } from "./types.js";

/** Bytes in or out. Node streams, web ReadableStreams and async generators all satisfy it. */
export type ByteStream = AsyncIterable<Uint8Array>;

export interface ObjectInfo {
  key: string;
  bytes: number;
  contentType: string;
}

export interface ObjectBody {
  info: ObjectInfo;
  /** Must be consumed to the end or abandoned with `break`/`return()`, which releases the file handle or socket. */
  body: ByteStream;
  /** Inclusive byte range served, when a range was asked for. */
  range: { start: number; end: number } | null;
}

export type StorageTestResult = { ok: true; latencyMs: number } | { ok: false; message: string; hint: string };

/**
 * Object storage for clips, frames and images. Never holds a whole file in memory: bodies are streams.
 *
 * Keys: 1..512 chars of a-z 0-9 / _ . - starting with a letter or digit; no "//", no "..", no leading or trailing "/".
 * Invalid keys reject with RiffError "invalid_input" (see `assertStorageKey`).
 * contentType is a type/subtype such as "video/mp4" (see `assertContentType`).
 *
 * Contract:
 * - put streams `body` to `key` and returns its ObjectInfo. It is atomic: readers see the old object (or none) until
 *   the new one is complete; if `body` throws, the old object (or none) remains and the error is rethrown.
 *   With `contentLength` given and the stream yielding a different count, put rejects with "invalid_input".
 * - get returns null for a missing key. With `range`, `body` yields exactly bytes start..end (inclusive, end clamped
 *   to size - 1); a start past the end rejects with "invalid_input".
 * - head returns ObjectInfo or null, without reading the body.
 * - delete is idempotent.
 * - list returns objects under the prefix, sorted by key ascending, paginated.
 * - signedUrl and presignGet return a URL a third party can GET without credentials until `ttlSec` passes, or null when
 *   the key is missing or the backend cannot make one (local disk). `ttlSec` must be > 0. Default TTL is
 *   `DEFAULT_PRESIGN_TTL_SEC`.
 * - presignPut, where a backend has it, returns a URL a browser can PUT exactly `contentLength` bytes of `contentType`
 *   to, at `key`, until `ttlSec` passes; the type and length are signed, so the store refuses any other. Null where the
 *   backend cannot make one (local disk): the upload then goes through the app.
 * - usage reports bytes stored by this backend, and free bytes when knowable (null otherwise).
 * - test writes, reads back and deletes a probe object under "riff-probe/" and never throws; failures come back as
 *   { ok: false, message, hint }.
 * - Backend failures (disk full, network down, bad credentials) reject with RiffError "storage_unavailable".
 */
export interface Storage {
  readonly kind: "local" | "s3";
  put(key: string, body: ByteStream | Uint8Array, opts: { contentType: string; contentLength?: number }): Promise<ObjectInfo>;
  get(key: string, opts?: { range?: { start: number; end?: number } }): Promise<ObjectBody | null>;
  head(key: string): Promise<ObjectInfo | null>;
  delete(key: string): Promise<void>;
  list(prefix: string, page?: PageRequest): Promise<Page<ObjectInfo>>;
  signedUrl(key: string, ttlSec: number): Promise<string | null>;
  presignGet(key: string, ttlSec?: number): Promise<string | null>;
  presignPut?(key: string, opts: { contentType: string; contentLength: number; ttlSec?: number }): Promise<string | null>;
  usage(): Promise<{ bytesUsed: number; bytesFree: number | null }>;
  test(): Promise<StorageTestResult>;
}

/** Default lifetime for a presigned GET. */
export const DEFAULT_PRESIGN_TTL_SEC = 3600;

const KEY = /^[a-z0-9][a-z0-9/_.-]{0,511}$/;

export function isStorageKey(key: string): boolean {
  return KEY.test(key) && !key.includes("//") && !key.endsWith("/") && !key.split("/").some((p) => p === ".." || p === ".");
}

export function assertStorageKey(key: string): void {
  if (!isStorageKey(key)) throw invalidInput("That file name is not allowed.", "Use lowercase letters, digits, / _ . and - only.");
}

const CONTENT_TYPE = /^[\w.+-]+\/[\w.+-]+$/;

export function assertContentType(contentType: string): void {
  if (!CONTENT_TYPE.test(contentType)) throw invalidInput("The file type is missing.", "Set a type such as video/mp4.");
}

/** Reads a whole stream. Only for small objects (probes, JSON sidecars); never for video. */
export async function readAll(body: ByteStream, maxBytes = 1 << 20): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  let n = 0;
  for await (const chunk of body) {
    n += chunk.byteLength;
    if (n > maxBytes) throw invalidInput("The file is larger than expected.", "Use a smaller file.");
    parts.push(chunk);
  }
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.byteLength;
  }
  return out;
}
