import { mkdir, open, readdir, readFile, rename, rm, stat, statfs, unlink, writeFile } from "node:fs/promises";
import { randomBytes } from "node:crypto";
import { dirname, join } from "node:path";
import {
  assertContentType,
  assertStorageKey,
  DEFAULT_PRESIGN_TTL_SEC,
  compareKeys,
  invalidInput,
  pageSorted,
  type ByteStream,
  type ObjectBody,
  type ObjectInfo,
  type Page,
  type PageRequest,
  type Storage,
  type StorageTestResult,
} from "@riff/core";
import { PROBE_FAIL, mapFsError, saveFailed } from "./errors.js";
import { isObjectFile, metaPath, objectPath } from "./paths.js";

interface Meta {
  contentType: string;
  bytes: number;
}

async function* readRange(path: string, start: number, end: number): ByteStream {
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    let pos = start;
    while (pos <= end) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, end - pos + 1), pos);
      if (bytesRead === 0) break;
      yield Uint8Array.from(buf.subarray(0, bytesRead));
      pos += bytesRead;
    }
  } finally {
    await fh.close();
  }
}

function isGone(e: unknown): boolean {
  return typeof e === "object" && e !== null && "code" in e && (e as { code: string }).code === "ENOENT";
}

/** Disk-backed Storage. Puts write a sibling temp file and rename over the destination. */
export class LocalStorage implements Storage {
  readonly kind = "local" as const;
  private usageCache: { at: number; value: { bytesUsed: number; bytesFree: number | null } } | null = null;
  constructor(private readonly root: string) {}

  /** Where an object's file is on this computer, for the one person whose computer it is. */
  filePath(key: string): string {
    assertStorageKey(key);
    return objectPath(this.root, key);
  }

  async put(key: string, body: ByteStream | Uint8Array, opts: { contentType: string; contentLength?: number }): Promise<ObjectInfo> {
    assertStorageKey(key);
    assertContentType(opts.contentType);
    const dest = objectPath(this.root, key);
    const tmp = `${dest}.${randomBytes(8).toString("hex")}.tmp`;
    try {
      await mkdir(dirname(dest), { recursive: true });
      const fh = await open(tmp, "w");
      let n = 0;
      try {
        if (body instanceof Uint8Array) {
          await fh.write(body);
          n = body.byteLength;
        } else {
          for await (const chunk of body) {
            await fh.write(chunk);
            n += chunk.byteLength;
          }
        }
      } finally {
        await fh.close();
      }
      if (opts.contentLength !== undefined && opts.contentLength !== n) {
        await unlink(tmp).catch(() => undefined);
        throw saveFailed();
      }
      await this.replace(tmp, dest);
      await writeFile(metaPath(this.root, key), JSON.stringify({ contentType: opts.contentType, bytes: n } satisfies Meta));
      this.usageCache = null;
      return { key, bytes: n, contentType: opts.contentType };
    } catch (e) {
      await unlink(tmp).catch(() => undefined);
      mapFsError(e);
    }
  }

  async get(key: string, opts?: { range?: { start: number; end?: number } }): Promise<ObjectBody | null> {
    assertStorageKey(key);
    const info = await this.head(key);
    if (!info) return null;
    if (!opts?.range) return { info, body: readRange(objectPath(this.root, key), 0, info.bytes - 1), range: null };
    const { start } = opts.range;
    if (!(start >= 0) || start >= info.bytes) throw invalidInput("The requested part of the file is out of range.", "Reload the player.");
    const end = Math.min(opts.range.end ?? info.bytes - 1, info.bytes - 1);
    return { info, body: readRange(objectPath(this.root, key), start, end), range: { start, end } };
  }

  async head(key: string): Promise<ObjectInfo | null> {
    assertStorageKey(key);
    const dest = objectPath(this.root, key);
    try {
      const st = await stat(dest);
      if (!st.isFile()) return null;
      const meta = await this.readMeta(key, st.size);
      return { key, bytes: meta.bytes, contentType: meta.contentType };
    } catch (e) {
      if (isGone(e)) return null;
      mapFsError(e);
    }
  }

  async delete(key: string): Promise<void> {
    assertStorageKey(key);
    await unlink(objectPath(this.root, key)).catch(() => undefined);
    await unlink(metaPath(this.root, key)).catch(() => undefined);
    this.usageCache = null;
  }

  async list(prefix: string, page?: PageRequest): Promise<Page<ObjectInfo>> {
    const rows = (await this.allInfo()).filter((i) => i.key.startsWith(prefix)).sort((a, b) => (a.key < b.key ? -1 : 1));
    return pageSorted(rows, page, (i) => [i.key], compareKeys);
  }

  async signedUrl(key: string, ttlSec: number): Promise<string | null> {
    return this.presignGet(key, ttlSec);
  }

  async presignGet(key: string, ttlSec = DEFAULT_PRESIGN_TTL_SEC): Promise<string | null> {
    assertStorageKey(key);
    if (!(ttlSec > 0)) throw invalidInput("The link lifetime is not valid.", "Choose a lifetime above zero.");
    if (!(await this.head(key))) return null;
    return null;
  }

  async usage(): Promise<{ bytesUsed: number; bytesFree: number | null }> {
    const hit = this.usageCache;
    if (hit && Date.now() - hit.at < 60_000) return hit.value;
    const bytesUsed = (await this.allInfo()).reduce((s, i) => s + i.bytes, 0);
    let value: { bytesUsed: number; bytesFree: number | null };
    try {
      const s = await statfs(this.root);
      value = { bytesUsed, bytesFree: Number(s.bavail) * Number(s.bsize) };
    } catch {
      value = { bytesUsed, bytesFree: null };
    }
    this.usageCache = { at: Date.now(), value };
    return value;
  }

  async test(): Promise<StorageTestResult> {
    const key = "riff-probe/check";
    const t0 = Date.now();
    try {
      await this.put(key, new TextEncoder().encode("ok"), { contentType: "text/plain" });
      const h = await this.head(key);
      if (!h) throw new Error("probe missing");
      await this.delete(key);
      return { ok: true, latencyMs: Date.now() - t0 };
    } catch {
      await this.delete(key).catch(() => undefined);
      return PROBE_FAIL;
    }
  }

  private async replace(tmp: string, dest: string): Promise<void> {
    try {
      await rename(tmp, dest);
    } catch (e) {
      if (process.platform === "win32") {
        await rm(dest, { force: true });
        await rename(tmp, dest);
        return;
      }
      throw e;
    }
  }

  private async readMeta(key: string, fileBytes: number): Promise<Meta> {
    try {
      const parsed = JSON.parse(await readFile(metaPath(this.root, key), "utf8")) as Meta;
      if (typeof parsed.contentType === "string" && Number.isInteger(parsed.bytes)) return parsed;
    } catch {
      // Keep the file when meta was not written after a crash.
    }
    return { contentType: "application/octet-stream", bytes: fileBytes };
  }

  private async allInfo(): Promise<ObjectInfo[]> {
    const out: ObjectInfo[] = [];
    await this.walk(this.root, "", out);
    return out;
  }

  private async walk(dir: string, prefix: string, out: ObjectInfo[]): Promise<void> {
    try {
      for (const ent of await readdir(dir, { withFileTypes: true })) {
        const name = ent.name.toString();
        const rel = prefix ? `${prefix}/${name}` : name;
        if (ent.isDirectory()) await this.walk(join(dir, name), rel, out);
        else if (ent.isFile() && isObjectFile(name)) {
          const info = await this.head(rel);
          if (info) out.push(info);
        }
      }
    } catch {
      return;
    }
  }
}
