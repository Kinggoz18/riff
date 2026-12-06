import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { picksForTier, type VideoPayload } from "@riff/core";
import { nodeSha256 } from "../hash.js";
import { ensureEditorSequence, editEditorSequence } from "./sequence-api.js";
import { enqueueVideoJob } from "./video-api.js";
import { openLocal } from "../runtime.js";
import { addEditorClip, reorderEditorShot, pickEditorTake, saveEditorMarkup, enqueueEditorReshoot } from "./editor-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-editor-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const NOW = "2026-01-01T00:00:00.000Z";

describe("editor markup", () => {
  it("stores mark-up on the generation", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    await s.repository.saveAsset({
      id: "ast_a",
      ownerId: "local",
      kind: "video",
      source: "generated",
      storageKey: "assets/local/ast_a/original.mp4",
      contentType: "video/mp4",
      bytes: 12,
      width: 64,
      height: 64,
      durationSec: 1,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveProject({
      id: "prj_short",
      ownerId: "local",
      title: "Short",
      aspectRatio: "16:9",
      world: { logline: "", story: "", scene: null, format: null, shots: [] },
      createdAt: NOW,
      updatedAt: NOW,
    });
    await s.repository.saveGeneration({
      id: "gen_a",
      ownerId: "local",
      kind: "video",
      prompt: "walk",
      model: "fake",
      params: { quality: "draft" },
      references: [],
      jobId: null,
      outputAssetId: "ast_a",
      seed: null,
      createdAt: NOW,
    });
    await s.repository.insertShot({
      id: "sht_a",
      projectId: "prj_short",
      index: 0,
      title: "Shot 1",
      prompt: "walk",
      durationSec: 1,
      cameraPresetId: null,
      stylePresetId: null,
      startFrom: "blank",
      startImageAssetId: null,
      mood: "",
      lighting: "",
      framing: "",
      cut: "hard",
      references: [],
      latestGenerationId: "gen_a",
      trimInMs: 0,
      trimOutMs: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const items = await saveEditorMarkup({
      ownerId: "local",
      shotId: "sht_a",
      markup: [{ kind: "arrow", x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9 }],
      repository: s.repository,
    });
    expect(items).toHaveLength(1);
    const gen = await s.repository.getGeneration("gen_a");
    expect(gen?.params.markup).toEqual([{ kind: "arrow", x1: 0.1, y1: 0.2, x2: 0.8, y2: 0.9 }]);
    await s.repository.saveGeneration({
      ...gen!,
      id: "gen_b",
      outputAssetId: "ast_a",
    });
    const shot = await pickEditorTake({
      ownerId: "local",
      shotId: "sht_a",
      generationId: "gen_b",
      repository: s.repository,
    });
    expect(shot.latestGenerationId).toBe("gen_b");
    s.db.close();
  });
});

async function seedClip(
  s: ReturnType<typeof openLocal>,
  opts: { id: string; prompt: string; recast?: boolean },
) {
  await s.repository.saveAsset({
    id: `ast_${opts.id}`,
    ownerId: "local",
    kind: "video",
    source: "generated",
    storageKey: `assets/local/ast_${opts.id}/original.mp4`,
    contentType: "video/mp4",
    bytes: 24,
    width: 64,
    height: 36,
    durationSec: 1,
    posterKey: null,
    createdAt: NOW,
  });
  await s.repository.saveGeneration({
    id: `gen_${opts.id}`,
    ownerId: "local",
    kind: "video",
    prompt: opts.prompt,
    model: opts.recast ? "recast" : "fake",
    params: { quality: "draft" },
    references: [],
    jobId: null,
    outputAssetId: `ast_${opts.id}`,
    seed: null,
    recastMode: opts.recast ? "transfer" : null,
    createdAt: NOW,
  });
}

describe("addEditorClip", () => {
  it("Generate/Recast result adds to existing edit", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    await s.repository.saveProject({
      id: "prj_short",
      ownerId: "local",
      title: "Short",
      aspectRatio: "16:9",
      world: { logline: "", story: "", scene: null, format: null, shots: [] },
      createdAt: NOW,
      updatedAt: NOW,
    });
    await s.repository.insertShot({
      id: "sht_existing",
      projectId: "prj_short",
      index: 0,
      title: "Shot 1",
      prompt: "plan",
      durationSec: 4,
      cameraPresetId: null,
      stylePresetId: null,
      startFrom: "blank",
      startImageAssetId: null,
      mood: "",
      lighting: "",
      framing: "",
      cut: "hard",
      references: [],
      latestGenerationId: null,
      trimInMs: 0,
      trimOutMs: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    await seedClip(s, { id: "gen", prompt: "rain alley" });
    const video = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: { prompt: "rain alley" },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, {
      assetId: "ast_gen",
      generationId: "gen_gen",
    });
    const fromGenerate = await addEditorClip({
      ownerId: "local",
      jobId: video.id,
      repository: s.repository,
      queue: s.jobQueue,
    });
    await seedClip(s, { id: "recast", prompt: "swap the lead", recast: true });
    const fromRecast = await addEditorClip({
      ownerId: "local",
      assetId: "ast_recast",
      repository: s.repository,
    });
    const shots = await s.repository.listShots("prj_short", { limit: 20 });
    expect(shots.items).toHaveLength(3);
    expect(fromGenerate.shotId).not.toBe("sht_existing");
    expect(fromRecast.shotId).not.toBe(fromGenerate.shotId);
    const ordered = await reorderEditorShot({ ownerId: "local", shotId: fromRecast.shotId, toIndex: 0, repository: s.repository });
    expect(ordered.map(row => row.id)).toEqual([fromRecast.shotId, "sht_existing", fromGenerate.shotId]);
    expect(ordered.map(row => row.index)).toEqual([0, 1, 2]);
    await expect(reorderEditorShot({ ownerId: "someone-else", shotId: fromRecast.shotId, toIndex: 1, repository: s.repository })).rejects.toMatchObject({ code: "invalid_input" });
    expect((await s.repository.listShots("prj_short")).items.map(row => row.id)).toEqual(ordered.map(row => row.id));
    const again = await addEditorClip({
      ownerId: "local",
      jobId: video.id,
      repository: s.repository,
      queue: s.jobQueue,
    });
    expect(again.shotId).toBe(fromGenerate.shotId);
    const listed = await s.repository.listShots("prj_short", { limit: 20 });
    expect(listed.items).toHaveLength(3);
    s.db.close();
  });

  it("puts a clip right after the one it was made from, and at the end otherwise", async () => {
    const s = openLocal({ dataDir: tmp(), start: false });
    await seedClip(s, { id: "one", prompt: "walk" });
    await seedClip(s, { id: "two", prompt: "run" });
    await seedClip(s, { id: "recast", prompt: "swap the lead", recast: true });
    await seedClip(s, { id: "last", prompt: "stop" });
    const one = await addEditorClip({ ownerId: "local", assetId: "ast_one", repository: s.repository });
    const two = await addEditorClip({ ownerId: "local", projectId: one.projectId, assetId: "ast_two", repository: s.repository });
    const recast = await addEditorClip({ ownerId: "local", projectId: one.projectId, assetId: "ast_recast", afterClipId: one.shotId, repository: s.repository });
    const last = await addEditorClip({ ownerId: "local", projectId: one.projectId, assetId: "ast_last", afterClipId: "clp_gone", repository: s.repository });
    const sequence = await ensureEditorSequence({ ownerId: "local", projectId: one.projectId, repository: s.repository });
    expect(sequence.clips.map(clip => clip.id)).toEqual([one.shotId, recast.shotId, two.shotId, last.shotId]);
    s.db.close();
  });
});


it("binds mark-up, reshoot and HD to the selected instance without changing authored take selection", async () => {
  const s = openLocal({ dataDir: tmp(), start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  await seedClip(s, { id: "first", prompt: "walk" });
  const added = await addEditorClip({ ownerId: "local", assetId: "ast_first", repository: s.repository });
  await seedClip(s, { id: "other", prompt: "different take" });
  let sequence = await ensureEditorSequence({ ownerId: "local", projectId: added.projectId, repository: s.repository });
  sequence = await editEditorSequence({ ownerId: "local", projectId: added.projectId, repository: s.repository, expectedRevision: sequence.revision, edit: { action: "duplicate", clipId: added.shotId, newId: "clp_other" } });
  sequence = await editEditorSequence({ ownerId: "local", projectId: added.projectId, repository: s.repository, expectedRevision: sequence.revision, edit: { action: "replace", clipId: "clp_other", assetId: "ast_other", generationId: "gen_other", sourceDurationMs: 1000 } });
  const sourceShotId = sequence.clips[0]!.shotId!;
  await saveEditorMarkup({ ownerId: "local", projectId: added.projectId, shotId: sourceShotId, clipId: "clp_other", expectedRevision: sequence.revision, markup: [{ kind: "note", x: 0.2, y: 0.3, text: "Fix hand" }], repository: s.repository });
  expect((await s.repository.getGeneration("gen_other"))?.params.markup).toHaveLength(1);
  expect((await s.repository.getGeneration("gen_first"))?.params.markup).toBeUndefined();
  const common = { ownerId: "local", projectId: added.projectId, groupId: "selected-take", shotId: sourceShotId, clipId: "clp_other", expectedRevision: sequence.revision, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
  await expect(enqueueEditorReshoot({ ...common, expectedRevision: 0 })).rejects.toMatchObject({ code: "conflict" });
  const draft = await enqueueEditorReshoot(common);
  expect((draft.payload as VideoPayload).sequenceClip).toEqual({ id: "clp_other", generationId: "gen_other" });
  expect((await s.repository.getShot(sourceShotId))?.latestGenerationId).toBe("gen_first");
  const claim = await s.jobQueue.claim({ kinds: ["video"] });
  await s.jobQueue.complete(draft.id, claim!.claimToken, { artifactSha256: "a".repeat(64), generationId: "gen_new" });
  const hd = await enqueueVideoJob({ ...common, body: { groupId: "selected-take", quality: "final", draftJobId: draft.id } });
  expect((hd.payload as VideoPayload).sequenceClip).toEqual({ id: "clp_other", generationId: "gen_new" });
  expect((hd.payload as VideoPayload).prompt).toBe((draft.payload as VideoPayload).prompt);
  s.db.close();
});
