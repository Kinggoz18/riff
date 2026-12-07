import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { DeleteObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { assertRejects, storageContract } from "@riff/core/contracts";
import { readAll } from "@riff/core";
import { openLocal } from "../runtime.js";
import { LocalStorage } from "./local-storage.js";
import { s3ClientConfig, S3Storage } from "./s3-storage.js";
import { migrateObjects } from "./migrate.js";

const t = { describe, it, beforeEach, afterEach };

storageContract(t, async () => {
  const root = mkdtempSync(join(tmpdir(), "riff-store-"));
  return { impl: new LocalStorage(root), cleanup: () => rmSync(root, { recursive: true, force: true }) };
});

if (process.env.RIFF_S3_TEST === "1") {
  storageContract(t, async () => {
    const impl = new S3Storage({
      bucket: process.env.RIFF_S3_BUCKET ?? "",
      region: process.env.RIFF_S3_REGION ?? "auto",
      endpoint: process.env.RIFF_S3_ENDPOINT ?? "",
      pathStyle: true,
      accessKeyId: process.env.RIFF_S3_ACCESS_KEY ?? "",
      secretAccessKey: process.env.RIFF_S3_SECRET_KEY ?? "",
    });
    return { impl };
  });
}

describe("LocalStorage extras", () => {
  let root: string;
  let s: LocalStorage;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "riff-store-x-"));
    s = new LocalStorage(root);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("local put streams 4 MB without readFile", async () => {
    const chunk = new Uint8Array(1024 * 1024).fill(9);
    async function* body() {
      for (let i = 0; i < 4; i++) yield chunk;
    }
    const info = await s.put("clip.bin", body(), { contentType: "video/mp4", contentLength: 4 * 1024 * 1024 });
    expect(info.bytes).toBe(4 * 1024 * 1024);
    const got = await s.get("clip.bin");
    expect(got).not.toBeNull();
    if (!got) return;
    let n = 0;
    for await (const c of got.body) n += c.byteLength;
    expect(n).toBe(4 * 1024 * 1024);
  });

  it("probe deletes riff-probe/check", async () => {
    expect((await s.test()).ok).toBe(true);
    expect(await s.head("riff-probe/check")).toBeNull();
    expect((await s.list("riff-probe/")).items).toEqual([]);

    const broken = new LocalStorage(root);
    broken.put = async () => {
      throw new Error("offline");
    };
    expect((await broken.test()).ok).toBe(false);
    expect(await s.head("riff-probe/check")).toBeNull();
    expect((await s.list("riff-probe/")).items).toEqual([]);
  });
});

function recordingS3() {
  const objects = new Map<string, { bytes: number; type: string }>();
  const puts: Array<{ body: unknown; length?: number }> = [];
  const client = {
    send: async (command: unknown) => {
      if (command instanceof PutObjectCommand) {
        puts.push({ body: command.input.Body, length: command.input.ContentLength });
        objects.set(command.input.Key ?? "", {
          bytes: command.input.ContentLength ?? 0,
          type: command.input.ContentType ?? "application/octet-stream",
        });
        return {};
      }
      if (command instanceof HeadObjectCommand) {
        const row = objects.get(command.input.Key ?? "");
        if (!row) throw Object.assign(new Error("NotFound"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });
        return { ContentLength: row.bytes, ContentType: row.type };
      }
      if (command instanceof DeleteObjectCommand) {
        objects.delete(command.input.Key ?? "");
        return {};
      }
      return {};
    },
  };
  const storage = new S3Storage({
    bucket: "b",
    region: "auto",
    endpoint: "https://example.test",
    pathStyle: true,
    accessKeyId: "id",
    secretAccessKey: "secret",
    client,
  });
  return { storage, puts };
}

describe("S3Storage extras", () => {
  it("signs an upload link for exactly one file's type and size, for 15 minutes, and nothing for a local folder", async () => {
    const s = new S3Storage({ bucket: "b", region: "auto", endpoint: "https://store.example.test", pathStyle: true, accessKeyId: "id", secretAccessKey: "secret" });
    const url = new URL((await s.presignPut("incoming/acc_1/1765065600000-0123456789abcdef01234567", { contentType: "video/mp4", contentLength: 1234 }))!);
    expect(url.pathname).toBe("/b/incoming/acc_1/1765065600000-0123456789abcdef01234567");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    expect(url.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(expect.arrayContaining(["content-length", "content-type", "host"]));
    await expect(s.presignPut("incoming/x", { contentType: "video/mp4", contentLength: 0 })).rejects.toMatchObject({ code: "invalid_input" });
    expect("presignPut" in new LocalStorage(mkdtempSync(join(tmpdir(), "riff-put-")))).toBe(false);
  });

  it("s3 error map returns storage_unavailable", async () => {
    const s = new S3Storage({
      bucket: "b",
      region: "us-east-1",
      endpoint: "https://example.test",
      pathStyle: true,
      accessKeyId: "id",
      secretAccessKey: "secret",
      client: {
        send: async () => {
          throw Object.assign(new Error("connect"), { name: "TimeoutError" });
        },
      },
      sleep: async () => undefined,
    });
    await assertRejects(s.put("a", new Uint8Array([1]), { contentType: "x/y" }), "storage_unavailable", "s3 put");
    expect(await s.test()).toEqual({ ok: false, message: "Could not reach storage.", hint: "Check the endpoint, bucket, and keys." });
  });

  it("disables optional checksums", () => {
    expect(s3ClientConfig({
      bucket: "b",
      region: "auto",
      endpoint: "https://example.test",
      pathStyle: true,
      accessKeyId: "id",
      secretAccessKey: "secret",
    })).toMatchObject({
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      forcePathStyle: true,
    });
  });

  it("puts a byte array as a buffer with its length", async () => {
    const { storage, puts } = recordingS3();
    await storage.put("a", new Uint8Array([1, 2, 3]), { contentType: "x/y" });
    expect(puts).toHaveLength(1);
    expect(Buffer.isBuffer(puts[0]?.body)).toBe(true);
    expect(puts[0]?.length).toBe(3);
  });

  it("spools an unknown-length stream and sends content length", async () => {
    const { storage, puts } = recordingS3();
    async function* body() {
      yield new Uint8Array([1, 2]);
      yield new Uint8Array([3, 4]);
    }
    await storage.put("clip.bin", body(), { contentType: "video/mp4" });
    expect(puts).toHaveLength(1);
    expect(puts[0]?.length).toBe(4);
    expect(puts[0]?.body).toBeInstanceOf(Readable);
  });

  it("probe put uses a length-known body", async () => {
    const { storage, puts } = recordingS3();
    expect((await storage.test()).ok).toBe(true);
    expect(puts[0]?.length).toBe(2);
    expect(Buffer.isBuffer(puts[0]?.body)).toBe(true);
  });

  it("s3 settings stay on s3 when the secret is missing", () => {
    const dir = mkdtempSync(join(tmpdir(), "riff-store-s3-"));
    mkdirSync(join(dir, "files"), { recursive: true });
    writeFileSync(join(dir, "secret.key"), randomBytes(32));
    try {
      const s = openLocal({ dataDir: dir, start: false });
      s.settings.set("storage", { kind: "s3", bucket: "b", region: "auto", endpoint: "https://example.test", pathStyle: true });
      expect(s.getStorage().kind).toBe("s3");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("migrate", () => {
  it("migrate resumes from the cursor and does not duplicate bytes", async () => {
    const a = mkdtempSync(join(tmpdir(), "riff-mig-a-"));
    const b = mkdtempSync(join(tmpdir(), "riff-mig-b-"));
    try {
      const from = new LocalStorage(a);
      const to = new LocalStorage(b);
      await from.put("n1", new Uint8Array([1]), { contentType: "x/y" });
      await from.put("n2", new Uint8Array([2, 2]), { contentType: "x/y" });
      await from.put("n3", new Uint8Array([3, 3, 3]), { contentType: "x/y" });
      const first = await migrateObjects(from, to, { cursor: "n1" });
      expect(first.copied).toBe(2);
      expect(first.skipped).toBe(0);
      const n2 = await to.get("n2");
      expect(n2).not.toBeNull();
      if (!n2) return;
      expect(await readAll(n2.body)).toEqual(new Uint8Array([2, 2]));
      expect(await to.head("n1")).toBeNull();
      const second = await migrateObjects(from, to);
      expect(second.copied).toBe(1);
      expect(second.skipped).toBe(2);
      expect((await to.head("n3"))?.bytes).toBe(3);
    } finally {
      rmSync(a, { recursive: true, force: true });
      rmSync(b, { recursive: true, force: true });
    }
  });
});

describe("a passing storage failure is tried again; one that will not pass fails at once, and says which", () => {
  const make = (send: (command: unknown) => Promise<unknown>, waits: number[] = []) => new S3Storage({ bucket: "b", region: "auto", endpoint: "https://example.test", pathStyle: true, accessKeyId: "id", secretAccessKey: "secret", client: { send }, sleep: async (ms) => { waits.push(ms); } });
  const named = (command: unknown) => (command as { constructor: { name: string } }).constructor.name;

  it("a connection that drops once is tried again and the call succeeds, for a read and for a write", async () => {
    let dropped = 0;
    const waits: number[] = [];
    const stored = new Map<string, number>();
    const storage = make(async (command) => {
      const input = (command as { input: { Key?: string; Body?: Buffer } }).input;
      if (dropped < 2 && (named(command) === "HeadObjectCommand" || named(command) === "PutObjectCommand")) { dropped += 1; throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }); }
      if (named(command) === "PutObjectCommand") { stored.set(input.Key!, input.Body!.byteLength); return {}; }
      if (named(command) === "HeadObjectCommand") { if (!stored.has(input.Key!)) throw Object.assign(new Error("no"), { name: "NotFound" }); return { ContentLength: stored.get(input.Key!), ContentType: "video/mp4" }; }
      return {};
    }, waits);
    expect((await storage.put("assets/a/clip.mp4", new Uint8Array([1, 2, 3]), { contentType: "video/mp4" })).bytes).toBe(3);
    expect(await storage.head("assets/a/clip.mp4")).toMatchObject({ bytes: 3 });
    expect(dropped).toBe(2);
    expect(waits.length).toBe(2);
  });

  it("a host that is busy is tried again too", async () => {
    let calls = 0;
    const storage = make(async () => { calls += 1; if (calls === 1) throw Object.assign(new Error("slow down"), { name: "SlowDown", $metadata: { httpStatusCode: 503 } }); return { ContentLength: 5, ContentType: "video/mp4" }; });
    expect(await storage.head("assets/a/clip.mp4")).toMatchObject({ bytes: 5 });
    expect(calls).toBe(2);
  });

  it("a refused key fails at once and says so, with the cause's code and nothing secret", async () => {
    let calls = 0;
    const storage = make(async () => { calls += 1; throw Object.assign(new Error("Access Denied for key secret-AKIA123 at https://example.test/b/assets"), { name: "AccessDenied", $metadata: { httpStatusCode: 403 } }); });
    const failed = await storage.head("assets/a/clip.mp4").catch((e: unknown) => e as { message: string; hint: string; code: string });
    expect(failed).toMatchObject({ code: "storage_unavailable", message: "Storage refused the key.", hint: "Check the storage keys in Settings. (AccessDenied)" });
    expect(`${(failed as { message: string }).message} ${(failed as { hint: string }).hint}`).not.toMatch(/AKIA|example\.test|secret/);
    expect(calls).toBe(1);
  });

  it("a connection that never comes back fails after its tries, and the error names the drop", async () => {
    let calls = 0;
    const waits: number[] = [];
    const storage = make(async () => { calls += 1; throw Object.assign(new Error("timed out"), { code: "ETIMEDOUT" }); }, waits);
    await expect(storage.head("assets/a/clip.mp4")).rejects.toMatchObject({ code: "storage_unavailable", message: "Storage could not be reached: the connection dropped.", hint: "Check your connection, then try again. (ETIMEDOUT)" });
    expect(calls).toBe(4);
    expect(waits).toEqual([400, 1500, 4000]);
  });

  it("a missing object is not a failure and is not tried again", async () => {
    let calls = 0;
    const storage = make(async () => { calls += 1; throw Object.assign(new Error("no"), { name: "NoSuchKey", $metadata: { httpStatusCode: 404 } }); });
    expect(await storage.head("assets/a/none.mp4")).toBeNull();
    expect(calls).toBe(1);
  });
});
