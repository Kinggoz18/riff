import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { openLocal } from "../runtime.js";
import { deleteLibraryGenerated, listLibraryGenerated } from "./library-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-library-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const NOW = "2026-01-01T00:00:00.000Z";

describe("listLibraryGenerated", () => {
  it("all generated outputs remain in Library when tagging off/fails", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    await s.repository.saveAsset({
      id: "ast_tagged",
      ownerId: "local",
      kind: "image",
      source: "generated",
      storageKey: "assets/local/ast_tagged/original.png",
      contentType: "image/png",
      bytes: 8,
      width: 64,
      height: 64,
      durationSec: null,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveAsset({
      id: "ast_plain",
      ownerId: "local",
      kind: "video",
      source: "generated",
      storageKey: "assets/local/ast_plain/original.mp4",
      contentType: "video/mp4",
      bytes: 24,
      width: 64,
      height: 36,
      durationSec: 1,
      posterKey: null,
      createdAt: "2026-01-01T00:00:01.000Z",
    });
    await s.repository.saveAsset({
      id: "ast_upload",
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: "assets/local/ast_upload/original.png",
      contentType: "image/png",
      bytes: 8,
      width: 64,
      height: 64,
      durationSec: null,
      posterKey: null,
      createdAt: NOW,
    });
    await s.tags.replace("ast_tagged", ["rain"]);
    const listed = await listLibraryGenerated({
      ownerId: "local",
      repository: s.repository,
      tags: s.tags,
    });
    expect(listed.items.map((row) => row.id).sort()).toEqual(["ast_plain", "ast_tagged"]);
    expect(listed.nextCursor).toBeNull();
    const plain = listed.items.find((row) => row.id === "ast_plain");
    expect(plain?.name).toBe("Clip");
    expect(plain?.tags).toEqual([]);
    expect(listed.items.find((row) => row.id === "ast_tagged")?.name).toBe("rain");
    const page = await listLibraryGenerated({
      ownerId: "local",
      repository: s.repository,
      tags: s.tags,
      page: { limit: 1 },
    });
    expect(page.items).toHaveLength(1);
    expect(page.nextCursor).toBeTruthy();
    const rest = await listLibraryGenerated({
      ownerId: "local",
      repository: s.repository,
      tags: s.tags,
      page: { limit: 1, cursor: page.nextCursor ?? undefined },
    });
    expect(rest.items).toHaveLength(1);
    expect(rest.nextCursor).toBeNull();
    expect([page.items[0]?.id, rest.items[0]?.id].sort()).toEqual(["ast_plain", "ast_tagged"]);
    s.db.close();
  });

  it("includes imported media without listing unfiled start pictures", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    const media = { ownerId: "local", kind: "image" as const, source: "upload" as const, contentType: "image/png", bytes: 8, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW };
    await s.repository.saveAsset({ ...media, id: "ast_input", storageKey: "assets/local/ast_input/original.png" });
    await s.repository.saveAsset({ ...media, id: "ast_named", name: "Window light", storageKey: "assets/local/ast_named/original.png" });
    await s.repository.saveAsset({ ...media, id: "ast_foreign", ownerId: "another", name: "Window light", storageKey: "assets/another/ast_foreign/original.png" });
    const scope = { ownerId: "local", repository: s.repository, includeUploads: true };
    const list = await listLibraryGenerated({ ...scope, page: { limit: 1 } });
    expect(list.items.map(row => row.id)).toEqual(["ast_named"]);
    expect(list.nextCursor).toBeNull();
    expect((await listLibraryGenerated({ ...scope, q: "window" })).items.map(row => row.id)).toEqual(["ast_named"]);
    s.db.close();
  });

  it("deletes generated media and leaves uploads", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    await s.repository.saveAsset({
      id: "ast_plain",
      ownerId: "local",
      kind: "video",
      source: "generated",
      storageKey: "assets/local/ast_plain/original.mp4",
      contentType: "video/mp4",
      bytes: 24,
      width: 64,
      height: 36,
      durationSec: 1,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveAsset({
      id: "ast_upload",
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: "assets/local/ast_upload/original.png",
      contentType: "image/png",
      bytes: 8,
      width: 64,
      height: 64,
      durationSec: null,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveGeneration({
      id: "gen_keep",
      ownerId: "local",
      kind: "video",
      prompt: "keep",
      model: "fake",
      params: {},
      references: [{ source: { type: "asset", id: "ast_plain" }, role: "identity", strength: 1 }],
      jobId: "job_1",
      outputAssetId: "ast_plain",
      seed: null,
      createdAt: NOW,
    });
    expect(await deleteLibraryGenerated({ ownerId: "local", id: "ast_plain", repository: s.repository })).toBe(true);
    expect(await s.repository.getAsset("ast_plain")).toBeNull();
    expect((await s.repository.getGeneration("gen_keep"))?.outputAssetId).toBe("ast_plain");
    expect(await deleteLibraryGenerated({ ownerId: "local", id: "ast_upload", repository: s.repository })).toBe(false);
    expect(await s.repository.getAsset("ast_upload")).not.toBeNull();
    expect(await deleteLibraryGenerated({ ownerId: "other", id: "ast_plain", repository: s.repository })).toBe(false);
    s.db.close();
  });
});

describe("deleteLibraryGenerated storage cleanup", () => {
  it("removes the file and poster, and keeps a key another row still uses", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    const storage = s.getStorage();
    const put = (key: string) => storage.put(key, new Uint8Array([1, 2, 3]), { contentType: "image/png" });
    const base = { ownerId: "local", kind: "image" as const, source: "generated" as const, contentType: "image/png", bytes: 3, width: 8, height: 8, durationSec: null, createdAt: NOW };
    await put("assets/local/a1/original.png");
    await put("assets/local/a1/poster.png");
    await s.repository.saveAsset({ ...base, id: "a1", storageKey: "assets/local/a1/original.png", posterKey: "assets/local/a1/poster.png" });
    expect(await deleteLibraryGenerated({ ownerId: "local", id: "a1", repository: s.repository, storage })).toBe(true);
    expect(await storage.head("assets/local/a1/original.png")).toBeNull();
    expect(await storage.head("assets/local/a1/poster.png")).toBeNull();

    await put("assets/local/a2/original.png");
    await s.repository.saveAsset({ ...base, id: "a2", storageKey: "assets/local/a2/original.png", posterKey: null });
    await s.repository.saveAsset({ ...base, id: "a3", storageKey: "assets/local/a3/original.png", posterKey: "assets/local/a2/original.png" });
    expect(await deleteLibraryGenerated({ ownerId: "local", id: "a2", repository: s.repository, storage })).toBe(true);
    expect(await storage.head("assets/local/a2/original.png")).not.toBeNull();
    s.db.close();
  });
});
