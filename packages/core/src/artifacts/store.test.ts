import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import type { IncrementalHash } from "../hash.js";
import { MemoryStorage } from "../testing/memory-storage.js";
import type { ByteStream, ObjectBody, ObjectInfo, Storage } from "../storage.js";
import { ArtifactStore, type Artifact, type ArtifactRows } from "./store.js";

class SumHash implements IncrementalHash {
  private n = 0;
  update(chunk: Uint8Array): void {
    for (const b of chunk) this.n = (this.n + b) >>> 0;
  }
  digestHex(): string {
    return this.n.toString(16).padStart(64, "0");
  }
}

class MemoryRows implements ArtifactRows {
  private rows = new Map<string, Artifact>();
  private takes: Artifact[] = [];
  async get(sha256: string) {
    return this.rows.get(sha256) ?? null;
  }
  async insert(row: Artifact) {
    this.rows.set(row.sha256, row);
  }
  async insertTake(row: Artifact) {
    this.takes.push(row);
  }
  async latestTake(sha256: string) {
    for (let i = this.takes.length - 1; i >= 0; i--) {
      if (this.takes[i]!.sha256 === sha256) return this.takes[i]!;
    }
    return null;
  }
}

class DiscardStorage implements Storage {
  readonly kind = "s3" as const;
  private sizes = new Map<string, number>();
  async put(key: string, body: ByteStream | Uint8Array, opts: { contentType: string; contentLength?: number }): Promise<ObjectInfo> {
    let n = 0;
    if (body instanceof Uint8Array) n = body.byteLength;
    else for await (const c of body) n += c.byteLength;
    this.sizes.set(key, n);
    return { key, bytes: n, contentType: opts.contentType };
  }
  async get(key: string): Promise<ObjectBody | null> {
    const n = this.sizes.get(key);
    if (n === undefined) return null;
    async function* empty(): ByteStream {
      yield new Uint8Array(0);
    }
    return { info: { key, bytes: n, contentType: "video/mp4" }, body: empty(), range: null };
  }
  async head(key: string) {
    const n = this.sizes.get(key);
    return n === undefined ? null : { key, bytes: n, contentType: "video/mp4" };
  }
  async delete(key: string) {
    this.sizes.delete(key);
  }
  async list() {
    return { items: [...this.sizes.keys()].map((key) => ({ key, bytes: this.sizes.get(key) ?? 0, contentType: "video/mp4" })), nextCursor: null };
  }
  async signedUrl() {
    return "https://example.test/x";
  }
  async presignGet() {
    return "https://example.test/x";
  }
  async usage() {
    return { bytesUsed: 0, bytesFree: null };
  }
  async test() {
    return { ok: true as const, latencyMs: 0 };
  }
}

function store(kind: "local" | "s3" = "s3") {
  const storage = new MemoryStorage();
  (storage as { kind: "local" | "s3" }).kind = kind;
  const rows = new MemoryRows();
  return { storage, rows, artifacts: new ArtifactStore(storage, rows, () => new SumHash(), () => 1) };
}

describe("artifact store", () => {
  it("put streams and hashes a 500MB fixture without concatenating", async () => {
    class LenHash implements IncrementalHash {
      private n = 0;
      update(chunk: Uint8Array): void {
        this.n += chunk.byteLength;
      }
      digestHex(): string {
        return this.n.toString(16).padStart(64, "0");
      }
    }
    const rows = new MemoryRows();
    const artifacts = new ArtifactStore(new DiscardStorage(), rows, () => new LenHash(), () => 1);
    const chunk = new Uint8Array(1024 * 1024);
    const chunks = 500;
    async function* body() {
      for (let i = 0; i < chunks; i++) yield chunk;
    }
    const row = await artifacts.put(body(), { kind: "video", contentType: "video/mp4", inputs: { n: 1 } });
    expect(row.bytes).toBe(chunks * chunk.byteLength);
    expect(row.sha256).toHaveLength(64);
    expect(row.storageKey.startsWith("artifacts/")).toBe(true);
  }, 20_000);

  it("same bytes dedupe", async () => {
    const { artifacts, storage } = store();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const a = await artifacts.put(bytes, { kind: "image", contentType: "image/png", inputs: { a: 1 } });
    const b = await artifacts.put(bytes, { kind: "image", contentType: "image/png", inputs: { a: 1 } });
    expect(a.sha256).toBe(b.sha256);
    expect((await storage.list("artifacts/")).items.filter((i) => !i.key.includes("/tmp")).length).toBe(1);
  });

  it("same bytes keep this take's provenance", async () => {
    const { artifacts } = store();
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const a = await artifacts.put(bytes, {
      kind: "video",
      contentType: "video/mp4",
      inputs: { prompt: "first" },
      jobId: "job_a",
      quality: "draft",
    });
    const b = await artifacts.put(bytes, {
      kind: "video",
      contentType: "video/mp4",
      inputs: { prompt: "second" },
      jobId: "job_b",
      quality: "final",
      parents: [a.sha256],
    });
    expect(b.sha256).toBe(a.sha256);
    expect(b.jobId).toBe("job_b");
    expect(b.quality).toBe("final");
    expect(b.parents).toEqual([a.sha256]);
    expect(b.inputs).toEqual({ prompt: "second" });
    const got = await artifacts.get(b.sha256);
    expect(got?.jobId).toBe("job_b");
    expect(got?.inputs).toEqual({ prompt: "second" });
  });

  it("link on local-only throws storage_local_only", async () => {
    const { artifacts } = store("local");
    const row = await artifacts.put(new Uint8Array([9]), { kind: "image", contentType: "image/png", inputs: {} });
    try {
      await artifacts.link(row.sha256);
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "storage_local_only")).toBe(true);
    }
  });

  it("parents recorded", async () => {
    const { artifacts } = store();
    const parent = await artifacts.put(new Uint8Array([1]), { kind: "image", contentType: "image/png", inputs: { p: 1 } });
    const child = await artifacts.put(new Uint8Array([2]), {
      kind: "video",
      contentType: "video/mp4",
      inputs: { c: 1 },
      parents: [parent.sha256],
    });
    expect(child.parents).toEqual([parent.sha256]);
  });
});
