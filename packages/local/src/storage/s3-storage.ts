import { createReadStream } from "node:fs";
import { mkdtemp, open, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  assertContentType,
  assertStorageKey,
  DEFAULT_PRESIGN_TTL_SEC,
  decodeCursor,
  encodeCursor,
  invalidInput,
  isRiffError,
  pageLimit,
  type ByteStream,
  type ObjectBody,
  type ObjectInfo,
  type Page,
  type PageRequest,
  type Storage,
  type StorageTestResult,
} from "@riff/core";
import { passingStorageFailure, storageFailed, diskFull, PROBE_FAIL, saveFailed, storageUnavailable } from "./errors.js";
import { checkOutsideGet } from "./outside.js";

const PUT_IDLE_MS = 60_000;
const PROBE_MS = 10_000;
const SIGN_MIN = 60;
const SIGN_MAX = 86_400;
/** How long a browser has to start sending a file straight to the store. */
const DIRECT_UPLOAD_TTL_SEC = 15 * 60;

export type S3ClientLike = { send: (command: unknown) => Promise<unknown> };

function wrapClient(client: S3Client): S3ClientLike {
  return { send: (command) => client.send(command as Parameters<S3Client["send"]>[0]) };
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(storageUnavailable()), ms);
    t.unref?.();
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export type S3StorageOpts = {
  bucket: string;
  region: string;
  endpoint: string;
  pathStyle: boolean;
  accessKeyId: string;
  secretAccessKey: string;
  client?: S3ClientLike;
  fetch?: typeof fetch;
  /** Tests: how a retry waits. */
  sleep?: (ms: number) => Promise<void>;
};

export function defaultPathStyle(endpoint: string): boolean {
  try {
    return !new URL(endpoint).hostname.endsWith("amazonaws.com");
  } catch {
    return true;
  }
}

/** Some S3-compatible hosts reject default trailing checksums and chunked PUTs. */
export function s3ClientConfig(opts: Omit<S3StorageOpts, "client" | "fetch">): S3ClientConfig {
  return {
    region: opts.region,
    endpoint: opts.endpoint,
    forcePathStyle: opts.pathStyle,
    credentials: { accessKeyId: opts.accessKeyId, secretAccessKey: opts.secretAccessKey },
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  };
}

function isMissing(e: unknown): boolean {
  if (typeof e !== "object" || e === null) return false;
  const rec = e as { name?: string; $metadata?: { httpStatusCode?: number } };
  return rec.name === "NotFound" || rec.name === "NoSuchKey" || rec.$metadata?.httpStatusCode === 404;
}

function mapS3(e: unknown): never {
  if (isMissing(e)) throw e;
  throw storageFailed(e);
}

/** How long each further try waits. A dropped connection is often back within seconds. */
export const STORAGE_RETRY_MS = [400, 1500, 4000] as const;

async function* asBytes(body: AsyncIterable<Uint8Array | Buffer>): ByteStream {
  for await (const chunk of body) {
    yield chunk instanceof Uint8Array ? chunk : Uint8Array.from(chunk);
  }
}

function countedBody(body: ByteStream, expected: number, idleMs: number): Readable {
  return Readable.from(
    (async function* () {
      let n = 0;
      for await (const chunk of idleChunks(body, idleMs)) {
        n += chunk.byteLength;
        if (n > expected) throw saveFailed();
        yield Buffer.from(chunk);
      }
      if (n !== expected) throw saveFailed();
    })(),
  );
}

async function spoolToFile(body: ByteStream, idleMs: number): Promise<{ dir: string; path: string; bytes: number }> {
  const dir = await mkdtemp(join(tmpdir(), "riff-s3-"));
  const path = join(dir, "b");
  try {
    const fh = await open(path, "w");
    let n = 0;
    try {
      for await (const chunk of idleChunks(body, idleMs)) {
        n += chunk.byteLength;
        await fh.write(chunk);
      }
    } finally {
      await fh.close();
    }
    return { dir, path, bytes: n };
  } catch (e) {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    throw e;
  }
}

async function* idleChunks(body: ByteStream, idleMs: number): ByteStream {
  const it = body[Symbol.asyncIterator]();
  for (;;) {
    const next = it.next();
    const timer = new Promise<never>((_, rej) => {
      const t = setTimeout(() => rej(storageUnavailable()), idleMs);
      t.unref?.();
    });
    const step = await Promise.race([next, timer]);
    if (step.done) return;
    yield step.value;
  }
}

/** S3-compatible Storage. Bodies are streamed; probe never throws. */
export class S3Storage implements Storage {
  readonly kind = "s3" as const;
  private readonly bucket: string;
  private readonly client: S3ClientLike;
  private readonly native: S3Client | null;
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;

  /**
   * One storage call, tried again when the failure is one that passes (the connection dropped, the host is busy), with
   * a longer wait each time. `make` builds the command afresh for each try. A missing object, a refused key and anything
   * else that will not pass fail at once.
   */
  private async send<T>(make: () => unknown, tries: number = STORAGE_RETRY_MS.length + 1): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      try {
        return (await this.client.send(make())) as T;
      } catch (e) {
        if (attempt >= tries - 1 || isMissing(e) || isRiffError(e) || !passingStorageFailure(e)) throw e;
        await this.sleep(STORAGE_RETRY_MS[Math.min(attempt, STORAGE_RETRY_MS.length - 1)]!);
      }
    }
  }

  constructor(opts: S3StorageOpts) {
    this.bucket = opts.bucket;
    this.sleep = opts.sleep ?? ((ms) => new Promise((resolve) => { const t = setTimeout(resolve, ms); t.unref?.(); }));
    this.fetchFn = opts.fetch ?? fetch;
    if (opts.client) {
      this.client = opts.client;
      this.native = opts.client instanceof S3Client ? opts.client : null;
    } else {
      this.native = new S3Client(s3ClientConfig(opts));
      this.client = wrapClient(this.native);
    }
  }

  async put(key: string, body: ByteStream | Uint8Array, opts: { contentType: string; contentLength?: number }): Promise<ObjectInfo> {
    assertStorageKey(key);
    assertContentType(opts.contentType);
    let tmpDir: string | null = null;
    let fileStream: Readable | null = null;
    let spooledPath: string | null = null;
    try {
      try {
        let payload: Buffer | Readable;
        let length: number;
        if (body instanceof Uint8Array) {
          if (opts.contentLength !== undefined && opts.contentLength !== body.byteLength) throw saveFailed();
          payload = Buffer.from(body);
          length = body.byteLength;
        } else if (opts.contentLength !== undefined) {
          payload = countedBody(body, opts.contentLength, PUT_IDLE_MS);
          length = opts.contentLength;
        } else {
          const spooled = await spoolToFile(body, PUT_IDLE_MS);
          tmpDir = spooled.dir;
          length = spooled.bytes;
          fileStream = createReadStream(spooled.path);
          payload = fileStream;
          spooledPath = spooled.path;
        }
        // Bytes held in memory or spooled to a file can be sent again; a stream handed in can be read only once.
        const again = payload instanceof Buffer || spooledPath !== null;
        let first = true;
        await this.send(() => {
          if (!first && spooledPath) { fileStream?.destroy(); fileStream = createReadStream(spooledPath); payload = fileStream; }
          first = false;
          return new PutObjectCommand({ Bucket: this.bucket, Key: key, Body: payload, ContentType: opts.contentType, ContentLength: length });
        }, again ? undefined : 1);
        const info = await this.head(key);
        if (!info) throw storageUnavailable();
        if (info.bytes !== length) {
          await this.delete(key);
          throw saveFailed();
        }
        return info;
      } finally {
        fileStream?.destroy();
        if (tmpDir) await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
      }
    } catch (e) {
      if (isRiffError(e)) throw e;
      const code = typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
      if (code === "ENOSPC") throw diskFull(e);
      mapS3(e);
    }
  }

  async get(key: string, opts?: { range?: { start: number; end?: number } }): Promise<ObjectBody | null> {
    assertStorageKey(key);
    try {
      const info = await this.head(key);
      if (!info) return null;
      let range: { start: number; end: number } | null = null;
      const extra: { Range?: string } = {};
      if (opts?.range) {
        const { start } = opts.range;
        if (!(start >= 0) || start >= info.bytes) throw invalidInput("The requested part of the file is out of range.", "Reload the player.");
        const end = Math.min(opts.range.end ?? info.bytes - 1, info.bytes - 1);
        range = { start, end };
        extra.Range = `bytes=${start}-${end}`;
      }
      const out = await this.send<{ Body?: AsyncIterable<Uint8Array | Buffer> }>(() => new GetObjectCommand({ Bucket: this.bucket, Key: key, ...extra }));
      if (!out.Body) return null;
      return { info, body: asBytes(out.Body), range };
    } catch (e) {
      if (isMissing(e)) return null;
      if (isRiffError(e)) throw e;
      mapS3(e);
    }
  }

  async head(key: string): Promise<ObjectInfo | null> {
    assertStorageKey(key);
    try {
      const out = await this.send<{ ContentLength?: number; ContentType?: string }>(() => new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return { key, bytes: out.ContentLength ?? 0, contentType: out.ContentType ?? "application/octet-stream" };
    } catch (e) {
      if (isMissing(e)) return null;
      mapS3(e);
    }
  }

  async delete(key: string): Promise<void> {
    assertStorageKey(key);
    try {
      await this.send(() => new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
    } catch (e) {
      if (isMissing(e)) return;
      mapS3(e);
    }
  }

  async list(prefix: string, page?: PageRequest): Promise<Page<ObjectInfo>> {
    const limit = pageLimit(page);
    const after = decodeCursor(page?.cursor);
    const startAfter = after ? String(after[0]) : undefined;
    try {
      const out = await this.send<{ Contents?: Array<{ Key?: string; Size?: number }>; IsTruncated?: boolean }>(() => new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, MaxKeys: limit, StartAfter: startAfter }));
      const items: ObjectInfo[] = (out.Contents ?? [])
        .filter((o) => o.Key)
        .map((o) => ({ key: o.Key as string, bytes: o.Size ?? 0, contentType: "application/octet-stream" }));
      const last = items[items.length - 1];
      const nextCursor = out.IsTruncated && last ? encodeCursor([last.key]) : null;
      return { items, nextCursor };
    } catch (e) {
      mapS3(e);
    }
  }

  async signedUrl(key: string, ttlSec: number): Promise<string | null> {
    return this.presignGet(key, ttlSec);
  }

  async presignPut(key: string, opts: { contentType: string; contentLength: number; ttlSec?: number }): Promise<string | null> {
    assertStorageKey(key);
    assertContentType(opts.contentType);
    if (!(Number.isSafeInteger(opts.contentLength) && opts.contentLength > 0)) throw invalidInput("The file size is not valid.", "Choose the file again.");
    const expiresIn = Math.min(SIGN_MAX, Math.max(SIGN_MIN, Math.trunc(opts.ttlSec ?? DIRECT_UPLOAD_TTL_SEC)));
    if (!this.native) return `https://example.test/${this.bucket}/${key}?put=1&ttl=${expiresIn}`;
    // The type and the exact length are part of the signature, so the store refuses a different file.
    return getSignedUrl(this.native, new PutObjectCommand({ Bucket: this.bucket, Key: key, ContentType: opts.contentType, ContentLength: opts.contentLength }), {
      expiresIn,
      signableHeaders: new Set(["content-type", "content-length"]),
    });
  }

  async presignGet(key: string, ttlSec = DEFAULT_PRESIGN_TTL_SEC): Promise<string | null> {
    assertStorageKey(key);
    if (!(ttlSec > 0)) throw invalidInput("The link lifetime is not valid.", "Choose a lifetime above zero.");
    if (!(await this.head(key))) return null;
    const expiresIn = Math.min(SIGN_MAX, Math.max(SIGN_MIN, Math.trunc(ttlSec)));
    if (!this.native) return `https://example.test/${this.bucket}/${key}?ttl=${expiresIn}`;
    return getSignedUrl(this.native, new GetObjectCommand({ Bucket: this.bucket, Key: key }), { expiresIn });
  }

  async usage(): Promise<{ bytesUsed: number; bytesFree: number | null }> {
    let bytesUsed = 0;
    let cursor: string | undefined;
    for (;;) {
      const page = await this.list("", cursor === undefined ? { limit: 200 } : { limit: 200, cursor });
      for (const i of page.items) bytesUsed += i.bytes;
      if (page.nextCursor === null) return { bytesUsed, bytesFree: null };
      cursor = page.nextCursor;
    }
  }

  async test(): Promise<StorageTestResult> {
    const key = "riff-probe/check";
    const t0 = Date.now();
    try {
      await withTimeout(this.put(key, new TextEncoder().encode("ok"), { contentType: "text/plain" }), PROBE_MS);
      if (this.native) {
        const url = await this.presignGet(key, 60);
        if (!url) {
          await this.delete(key).catch(() => undefined);
          return { ok: false, message: "The bucket link could not be fetched.", hint: "Allow GET on the signed URL, then test again." };
        }
        const outside = await checkOutsideGet(url, this.fetchFn, { bytes: 2, contentType: "text/plain" });
        if (!outside.ok) {
          await this.delete(key).catch(() => undefined);
          return outside;
        }
      }
      await withTimeout(this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key })), PROBE_MS);
      return { ok: true, latencyMs: Date.now() - t0 };
    } catch {
      try {
        await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
      } catch {
        // Probe cleanup is best-effort.
      }
      return PROBE_FAIL;
    }
  }
}
