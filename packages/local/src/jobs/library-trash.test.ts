import { describe, expect, it } from "vitest";
import { iso, RiffError, type Asset } from "@riff/core";
import { MemoryRepository, MemoryStorage } from "@riff/core/testing";
import { allTrashIds, deleteLibraryAudio, deleteLibraryGenerated, listLibraryTrash, purgeExpiredTrash, purgeLibraryTrash, restoreLibraryAsset } from "./library-api.js";

const DAY = 24 * 60 * 60 * 1000;
const T0 = Date.parse("2026-12-01T10:00:00.000Z");

const clip = (id: string, ownerId = "u1"): Asset => ({
  id, ownerId, kind: "video", source: "generated", name: `Clip ${id}`, storageKey: `assets/${ownerId}/${id}/original.mp4`, contentType: "video/mp4",
  bytes: 1000, width: 1280, height: 720, durationSec: 5, posterKey: `assets/${ownerId}/${id}/poster.png`, createdAt: iso(T0 - DAY),
});

async function setup(...ids: string[]) {
  const repository = new MemoryRepository();
  const storage = new MemoryStorage();
  for (const id of ids) {
    const row = clip(id);
    await repository.saveAsset(row);
    await storage.put(row.storageKey, new Uint8Array([1]), { contentType: "video/mp4" });
    await storage.put(row.posterKey!, new Uint8Array([1]), { contentType: "image/png" });
  }
  return { repository, storage };
}

describe("Trash", () => {
  it("takes a deleted file out of Assets but keeps its bytes, where the deployment has a Trash", async () => {
    const { repository, storage } = await setup("a", "b");
    expect(await deleteLibraryGenerated({ ownerId: "u1", id: "a", repository, storage, trashedAt: iso(T0) })).toBe(true);
    expect(await repository.getAsset("a")).toBeNull();
    expect(await storage.head("assets/u1/a/original.mp4")).not.toBeNull();
    // Without one (the free app), deleting removes the file at once.
    expect(await deleteLibraryGenerated({ ownerId: "u1", id: "b", repository, storage })).toBe(true);
    expect(await storage.head("assets/u1/b/original.mp4")).toBeNull();
    expect(await repository.getTrashedAsset("b")).toBeNull();
  });

  it("says how many days are left, newest deleted first, never less than one while the file is here", async () => {
    const { repository, storage } = await setup("old", "new");
    await deleteLibraryGenerated({ ownerId: "u1", id: "old", repository, storage, trashedAt: iso(T0) });
    await deleteLibraryGenerated({ ownerId: "u1", id: "new", repository, storage, trashedAt: iso(T0 + 2 * DAY) });
    const seen = await listLibraryTrash({ ownerId: "u1", repository, keepDays: 7, now: T0 + 2 * DAY });
    expect(seen.items.map((row) => [row.id, row.kind, row.name, row.daysLeft, row.hasPoster])).toEqual([
      ["new", "clip", "Clip new", 7, true],
      ["old", "clip", "Clip old", 5, true],
    ]);
    expect((await listLibraryTrash({ ownerId: "u1", repository, keepDays: 7, now: T0 + 7 * DAY - 1000 })).items.at(-1)?.daysLeft).toBe(1);
    expect((await listLibraryTrash({ ownerId: "u2", repository, keepDays: 7, now: T0 })).items).toEqual([]);
  });

  it("restores a file to Assets only for its owner, and only when there is room for it again", async () => {
    const { repository, storage } = await setup("a");
    await deleteLibraryGenerated({ ownerId: "u1", id: "a", repository, storage, trashedAt: iso(T0) });
    expect(await restoreLibraryAsset({ ownerId: "u2", id: "a", repository })).toBe(false);
    const full = async () => { throw new RiffError("storage_full", "Your storage is full.", "Delete something or upgrade."); };
    await expect(restoreLibraryAsset({ ownerId: "u1", id: "a", repository, assertRoom: full })).rejects.toThrow("Your storage is full.");
    expect(await repository.getAsset("a")).toBeNull();
    const asked: number[] = [];
    expect(await restoreLibraryAsset({ ownerId: "u1", id: "a", repository, assertRoom: async (bytes) => void asked.push(bytes) })).toBe(true);
    expect(asked).toEqual([1000]);
    expect(await repository.getAsset("a")).toEqual(clip("a"));
    expect(await restoreLibraryAsset({ ownerId: "u1", id: "a", repository })).toBe(false);
  });

  it("removes files for good with Delete now and Empty trash, only the owner's, and keeps bytes another row uses", async () => {
    const { repository, storage } = await setup("a", "b", "c");
    // Another of the person's files shares c's poster.
    await repository.saveAsset({ ...clip("d"), posterKey: "assets/u1/c/poster.png" });
    for (const id of ["a", "b", "c"]) await deleteLibraryGenerated({ ownerId: "u1", id, repository, storage, trashedAt: iso(T0) });
    expect(await purgeLibraryTrash({ ownerId: "u2", ids: ["a"], repository, storage })).toBe(0);
    expect(await purgeLibraryTrash({ ownerId: "u1", ids: ["a"], repository, storage })).toBe(1);
    expect(await storage.head("assets/u1/a/original.mp4")).toBeNull();
    expect(await purgeLibraryTrash({ ownerId: "u1", ids: await allTrashIds({ ownerId: "u1", repository }), repository, storage })).toBe(2);
    expect((await repository.listTrash("u1")).items).toEqual([]);
    expect(await storage.head("assets/u1/c/original.mp4")).toBeNull();
    expect(await storage.head("assets/u1/c/poster.png")).not.toBeNull();
  });

  it("is emptied by the worker once a file's days have passed, and never where there is no Trash", async () => {
    const { repository, storage } = await setup("due", "fresh");
    await deleteLibraryGenerated({ ownerId: "u1", id: "due", repository, storage, trashedAt: iso(T0) });
    await deleteLibraryGenerated({ ownerId: "u1", id: "fresh", repository, storage, trashedAt: iso(T0 + 3 * DAY) });
    expect(await purgeExpiredTrash({ repository, storage, keepDays: 0, now: T0 + 30 * DAY })).toBe(0);
    expect(await purgeExpiredTrash({ repository, storage, keepDays: 7, now: T0 + 7 * DAY + 1, batch: 1 })).toBe(1);
    expect((await repository.listTrash("u1")).items.map((row) => row.id)).toEqual(["fresh"]);
    expect(await storage.head("assets/u1/due/original.mp4")).toBeNull();
    expect(await storage.head("assets/u1/fresh/original.mp4")).not.toBeNull();
  });

  it("takes sounds to Trash too", async () => {
    const repository = new MemoryRepository();
    await repository.saveAsset({ ...clip("s"), kind: "audio", contentType: "audio/mpeg", posterKey: null, source: "upload" });
    expect(await deleteLibraryAudio({ ownerId: "u1", id: "s", repository, trashedAt: iso(T0) })).toBe(true);
    expect((await listLibraryTrash({ ownerId: "u1", repository, keepDays: 7, now: T0 })).items.map((row) => [row.kind, row.hasPoster])).toEqual([["audio", false]]);
  });
});
