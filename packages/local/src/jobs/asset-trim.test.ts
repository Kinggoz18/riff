import { it, expect } from "vitest";
import { MemoryRepository, MemoryJobQueue } from "@riff/core/testing";
import { enqueueAssetTrim } from "./editor-api.js";

const clip = { id: "src", ownerId: "local", kind: "video" as const, source: "upload" as const, storageKey: "assets/local/src/original.mp4", contentType: "video/mp4", bytes: 10, width: 16, height: 9, durationSec: 20, posterKey: null, createdAt: "2026-01-01T00:00:00.000Z" };

async function setup() {
  const repository = new MemoryRepository();
  const queue = new MemoryJobQueue();
  await repository.saveAsset(clip);
  return { repository, queue, base: { ownerId: "local", groupId: "g", assetId: "src", name: "Runner 4–10 s", repository, queue } };
}

it("queues one trim job for an owned clip and leaves the original alone", async () => {
  const { repository, base } = await setup();
  const job = await enqueueAssetTrim({ ...base, trimInMs: 4000, trimOutMs: 10000 });
  expect(job.kind).toBe("trim");
  expect(job.payload).toMatchObject({ assetId: "src", trimInMs: 4000, trimOutMs: 10000, name: "Runner 4–10 s" });
  const again = await enqueueAssetTrim({ ...base, trimInMs: 4000, trimOutMs: 10000 });
  expect(again.id).toBe(job.id);
  expect(await repository.getAsset("src")).toMatchObject({ durationSec: 20, source: "upload" });
});

it("refuses foreign clips, reversed ranges and lengths outside 3 to 30 seconds", async () => {
  const { repository, base } = await setup();
  await expect(enqueueAssetTrim({ ...base, trimInMs: 6000, trimOutMs: 5000 })).rejects.toThrow(/In before Out/);
  await expect(enqueueAssetTrim({ ...base, trimInMs: 0, trimOutMs: 2000 })).rejects.toThrow(/3 and 30 seconds/);
  await expect(enqueueAssetTrim({ ...base, trimInMs: 0, trimOutMs: 25000 })).rejects.toThrow(/In before Out/);
  await repository.saveAsset({ ...clip, id: "theirs", ownerId: "someone" });
  await expect(enqueueAssetTrim({ ...base, assetId: "theirs", trimInMs: 0, trimOutMs: 5000 })).rejects.toThrow(/missing/);
});

it("keeps a Recast trim to the lengths the Recast model takes", async () => {
  const { base } = await setup();
  const limits = { minSec: 5, maxSec: 12 };
  await expect(enqueueAssetTrim({ ...base, limits, trimInMs: 0, trimOutMs: 4000 })).rejects.toThrow(/between 5 and 12 seconds/);
  await expect(enqueueAssetTrim({ ...base, limits, trimInMs: 0, trimOutMs: 13000 })).rejects.toThrow(/between 5 and 12 seconds/);
  expect((await enqueueAssetTrim({ ...base, limits, trimInMs: 1000, trimOutMs: 13000 })).kind).toBe("trim");
});
