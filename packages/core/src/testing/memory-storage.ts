import { invalidInput } from "../errors.js";
import { compareKeys, pageSorted } from "../page.js";
import { assertContentType, assertStorageKey, DEFAULT_PRESIGN_TTL_SEC, type ByteStream, type ObjectBody, type ObjectInfo, type Storage } from "../storage.js";
import type { Page, PageRequest } from "../types.js";

interface Obj {
  info: ObjectInfo;
  chunks: Uint8Array[];
}

async function* yieldRange(chunks: Uint8Array[], start: number, end: number): ByteStream {
  let offset = 0;
  for (const c of chunks) {
    const from = Math.max(start - offset, 0);
    const to = Math.min(end + 1 - offset, c.length);
    if (from < to) yield c.slice(from, to);
    offset += c.length;
    if (offset > end) return;
  }
}

/** In-memory Storage for tests. Keeps chunks as written so large test objects are never concatenated. */
export class MemoryStorage implements Storage {
  readonly kind = "local" as const;
  private objects = new Map<string, Obj>();

  async put(key: string, body: ByteStream | Uint8Array, opts: { contentType: string; contentLength?: number }): Promise<ObjectInfo> {
    assertStorageKey(key);
    assertContentType(opts.contentType);
    const chunks: Uint8Array[] = [];
    let n = 0;
    if (body instanceof Uint8Array) {
      chunks.push(body.slice());
      n = body.length;
    } else {
      for await (const c of body) {
        chunks.push(c.slice());
        n += c.length;
      }
    }
    if (opts.contentLength !== undefined && opts.contentLength !== n) throw invalidInput("The upload was cut short.", "Upload the file again.");
    const info = { key, bytes: n, contentType: opts.contentType };
    this.objects.set(key, { info, chunks });
    return { ...info };
  }

  async get(key: string, opts?: { range?: { start: number; end?: number } }): Promise<ObjectBody | null> {
    assertStorageKey(key);
    const o = this.objects.get(key);
    if (!o) return null;
    if (!opts?.range) return { info: { ...o.info }, body: yieldRange(o.chunks, 0, o.info.bytes - 1), range: null };
    const { start } = opts.range;
    if (!(start >= 0) || start >= o.info.bytes) throw invalidInput("The requested part of the file is out of range.", "Reload the player.");
    const end = Math.min(opts.range.end ?? o.info.bytes - 1, o.info.bytes - 1);
    return { info: { ...o.info }, body: yieldRange(o.chunks, start, end), range: { start, end } };
  }

  async head(key: string) {
    assertStorageKey(key);
    const o = this.objects.get(key);
    return o ? { ...o.info } : null;
  }

  async delete(key: string) {
    assertStorageKey(key);
    this.objects.delete(key);
  }

  async list(prefix: string, page?: PageRequest): Promise<Page<ObjectInfo>> {
    const rows = [...this.objects.values()].map((o) => ({ ...o.info })).filter((i) => i.key.startsWith(prefix)).sort((a, b) => (a.key < b.key ? -1 : 1));
    return pageSorted(rows, page, (i) => [i.key], compareKeys);
  }

  async signedUrl(key: string, ttlSec: number) {
    return this.presignGet(key, ttlSec);
  }

  async presignGet(key: string, ttlSec = DEFAULT_PRESIGN_TTL_SEC) {
    assertStorageKey(key);
    if (!(ttlSec > 0)) throw invalidInput("The link lifetime is not valid.", "Choose a lifetime above zero.");
    if (!this.objects.has(key)) return null;
    return null;
  }

  async usage() {
    let bytesUsed = 0;
    for (const o of this.objects.values()) bytesUsed += o.info.bytes;
    return { bytesUsed, bytesFree: null };
  }

  async test() {
    const key = "riff-probe/check";
    await this.put(key, new Uint8Array([1]), { contentType: "application/octet-stream" });
    await this.delete(key);
    return { ok: true as const, latencyMs: 0 };
  }
}
