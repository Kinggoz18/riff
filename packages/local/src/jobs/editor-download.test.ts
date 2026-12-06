import { it, expect } from "vitest";
import { MemoryRepository, MemoryJobQueue } from "@riff/core/testing";
import { project } from "../../../core/src/contracts/repository.contract.js";
import { readEditor } from "./editor-api.js";

it("does not offer a deleted or foreign saved export as a Download", async () => {
  const repository = new MemoryRepository();
  const queue = new MemoryJobQueue();
  await repository.saveProject(project("edit", "local"));
  const job = await queue.enqueue({ ownerId: "local", kind: "export", payload: { projectId: "edit" } });
  const claim = await queue.claim({ kinds: ["export"] });
  await queue.complete(job.id, claim!.claimToken, { assetId: "saved" });
  const opts = { ownerId: "local", projectId: "edit", repository, queue, settings: { getModelRoles: () => ({}), getQa: () => ({ maxReshoots: 2, floor: 70, autoReshoot: false }), getBudget: () => ({}) }, secrets: { getText: () => null }, qa: { latestForGeneration: () => null } } as unknown as Parameters<typeof readEditor>[0];
  expect((await readEditor(opts)).stitchAssetId).toBeNull();
  const asset = { id: "saved", ownerId: "foreign", kind: "video" as const, source: "export" as const, storageKey: "assets/foreign/saved/original.mp4", contentType: "video/mp4", bytes: 10, width: 16, height: 9, durationSec: 1, posterKey: null, createdAt: "2026-01-01T00:00:00.000Z" };
  await repository.saveAsset(asset);
  expect((await readEditor(opts)).stitchAssetId).toBeNull();
  await repository.saveAsset({ ...asset, ownerId: "local" });
  expect((await readEditor(opts)).stitchAssetId).toBe("saved");
});

it("shows instance reshoot progress only on its targeted use", async () => {
  const { shot } = await import("../../../core/src/contracts/repository.contract.js");
  const repository = new MemoryRepository(); const queue = new MemoryJobQueue();
  await repository.saveProject(project("edit", "local"));
  await repository.insertShot(shot("authored", "edit", 0));
  await repository.initializeSequence("local", "edit", [{ id: "one", shotId: "authored", generationId: null, assetId: null, title: "One", sourceDurationMs: 4000, trimInMs: 0, trimOutMs: null }]);
  await repository.changeSequence("local", "edit", 0, { action: "duplicate", clipId: "one", newId: "two" });
  await queue.enqueue({ ownerId: "local", kind: "video", payload: { projectId: "edit", shotId: "authored", sequenceClip: { id: "two", generationId: null } } });
  const opts = { ownerId: "local", projectId: "edit", repository, queue, settings: { getModelRoles: () => ({}), getQa: () => ({ maxReshoots: 2, floor: 70, autoReshoot: false }), getBudget: () => ({}) }, secrets: { getText: () => null }, qa: { latestForGeneration: () => null } } as unknown as Parameters<typeof readEditor>[0];
  expect((await readEditor(opts)).shots.map(shot => shot.block)).toEqual(["missing", "queued"]);
});

it("lists the job of a take a clip shows when its shot shows another (an HD or picked take)", async () => {
  const { shot } = await import("../../../core/src/contracts/repository.contract.js");
  const repository = new MemoryRepository(); const queue = new MemoryJobQueue();
  await repository.saveProject(project("edit", "local"));
  await repository.insertShot(shot("authored", "edit", 0));
  await repository.saveAsset({ id: "hd", ownerId: "local", kind: "video", source: "generated", storageKey: "assets/local/hd/original.mp4", contentType: "video/mp4", bytes: 10, width: 16, height: 9, durationSec: 4, posterKey: null, createdAt: "2026-01-01T00:00:00.000Z" });
  await repository.saveGeneration({ id: "gen_hd", ownerId: "local", kind: "video", prompt: "boat", model: "fake", params: {}, references: [], jobId: null, outputAssetId: "hd", seed: null, createdAt: "2026-01-01T00:00:00.000Z" });
  await repository.initializeSequence("local", "edit", [{ id: "one", shotId: "authored", generationId: "gen_hd", assetId: "hd", title: "One", sourceDurationMs: 4000, trimInMs: 0, trimOutMs: null }]);
  // Made outside this project (a Create take finished in HD), so only the clip ties it to the edit.
  const hd = await queue.enqueue({ ownerId: "local", kind: "video", payload: { quality: "final" } });
  const claim = await queue.claim({ kinds: ["video"] });
  await queue.complete(hd.id, claim!.claimToken, { assetId: "hd", generationId: "gen_hd" });
  const elsewhere = await queue.enqueue({ ownerId: "local", kind: "video", payload: {} });
  const opts = { ownerId: "local", projectId: "edit", repository, queue, settings: { getModelRoles: () => ({}), getQa: () => ({ maxReshoots: 2, floor: 70, autoReshoot: false }), getBudget: () => ({}) }, secrets: { getText: () => null }, qa: { latestForGeneration: () => null } } as unknown as Parameters<typeof readEditor>[0];
  const view = await readEditor(opts);
  expect(view.jobs.map(job => job.id)).toContain(hd.id);
  expect(view.jobs.map(job => job.id)).not.toContain(elsewhere.id);
  expect(view.shots[0]?.quality).toBe("final");
});
