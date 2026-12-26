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
import { addEditorClip, reorderEditorShot, pickEditorTake, saveEditorMarkup, enqueueEditorExport, enqueueEditorReshoot, finishAvailability, readEditor } from "./editor-api.js";
import { addPlannerShot, duplicatePlannerShot, movePlannerShot, removePlannerShot } from "./shot-authoring.js";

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


it("offers a finishing step only where this ffmpeg has every filter the export runs for it", () => {
  const all = { loudness: true, colourMatch: true, grade: true, grain: true, deflicker: true };
  expect(finishAvailability(() => true)).toEqual(all);
  for (const [filter, step] of [["loudnorm", "loudness"], ["alimiter", "loudness"], ["ebur128", "loudness"], ["colorchannelmixer", "colourMatch"], ["eq", "grade"], ["noise", "grain"], ["deflicker", "deflicker"]] as const) expect(finishAvailability((name) => name !== filter), filter).toEqual({ ...all, [step]: false });
});

describe("the names and the order the Editor shows", () => {
  /** A film of two shots whose Editor has been opened, so its timeline is there before anything else happens in the Planner. */
  async function opened() {
    const s = openLocal({ dataDir: tmp(), start: false }), scope = { ownerId: "local", repository: s.repository };
    const first = await addPlannerShot({ ...scope, prompt: "one" }), projectId = first.projectId;
    const second = await addPlannerShot({ ...scope, projectId, prompt: "two" });
    const read = () => readEditor({ ...scope, projectId, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, qa: s.qa });
    await read();
    const sequence = () => ensureEditorSequence({ ...scope, projectId });
    const edit = async (change: Parameters<typeof editEditorSequence>[0]["edit"]) => editEditorSequence({ ...scope, projectId, expectedRevision: (await sequence()).revision, edit: change });
    /** Every clip on the timeline as [its shot, the name it is shown with]. */
    const names = async () => (await read()).shots.map((clip) => [clip.sourceShotId, clip.title]);
    return { s, scope, projectId, first, second, read, sequence, edit, names };
  }

  it("calls a clip what the Planner calls its shot now, whatever was added, copied, moved or taken out since", async () => {
    const { s, scope, projectId, first, second, names } = await opened();
    const opening = await addPlannerShot({ ...scope, projectId, atIndex: 0, prompt: "before one" });
    const copy = await duplicatePlannerShot({ ...scope, shotId: first.id });
    expect(await names()).toEqual([[opening.id, "Shot 1"], [first.id, "Shot 2"], [copy.id, "Shot 3"], [second.id, "Shot 4"]]);
    await movePlannerShot({ ...scope, shotId: second.id, toIndex: 0 });
    expect(await names()).toEqual([[second.id, "Shot 1"], [opening.id, "Shot 2"], [first.id, "Shot 3"], [copy.id, "Shot 4"]]);
    // A clip whose shot is gone keeps the name it was saved with; the rest go by the numbers there are now.
    await removePlannerShot({ ...scope, shotId: opening.id });
    expect(await names()).toEqual([[second.id, "Shot 1"], [opening.id, "Shot 1"], [first.id, "Shot 2"], [copy.id, "Shot 3"]]);
    s.db.close();
  });

  it("keeps a name somebody typed, and shows a film saved with old names right without changing what is saved", async () => {
    const { s, scope, projectId, first, second, sequence, edit, names } = await opened();
    await seedClip(s, { id: "cutaway", prompt: "gulls" });
    const typed = await addEditorClip({ ...scope, projectId, assetId: "ast_cutaway", name: "Gulls over the pier" });
    await edit({ action: "duplicate", clipId: first.id, newId: "clp_again" });
    await movePlannerShot({ ...scope, shotId: first.id, toIndex: 1 });
    expect((await names()).map((row) => row[1])).toEqual(["Shot 1", "Shot 2", "Shot 2", "Gulls over the pier"]);
    expect((await sequence()).clips.map((clip) => [clip.id, clip.title])).toEqual([[second.id, "Shot 2"], [first.id, "Shot 1"], ["clp_again", "Shot 1"], [typed.shotId, "Gulls over the pier"]]);
    s.db.close();
  });

  it("goes by the same names in the media list, on the other tracks and in what stops an export", async () => {
    const { s, scope, projectId, second, read, edit } = await opened();
    await seedClip(s, { id: "two", prompt: "two" });
    await s.repository.updateShot(second.id, { latestGenerationId: "gen_two" });
    const placed = { assetId: "ast_two", title: "Shot 2", sourceDurationMs: 1000, trimInMs: 0, trimOutMs: null, startMs: 0, volume: 1 };
    await edit({ action: "overlayAdd", overlay: { ...placed, id: "ov", x: 0.8, y: 0.8, scale: 0.3, opacity: 1 } });
    await edit({ action: "musicAdd", music: { ...placed, id: "snd" } });
    await edit({ action: "musicAdd", music: { ...placed, id: "own", title: "Her humming" } });
    await addPlannerShot({ ...scope, projectId, atIndex: 0, prompt: "before one" });
    await edit({ action: "move", clipId: second.id, toIndex: 0 });
    const view = await read();
    expect(view.media.map((row) => [row.assetId, row.title])).toEqual([["ast_two", "Shot 3"]]);
    expect([view.overlays, view.music].flat().map((row) => [row.id, row.title])).toEqual([["ov", "Shot 3"], ["snd", "Shot 3"], ["own", "Her humming"]]);
    expect(view.shots.map((clip) => clip.title)).toEqual(["Shot 3", "Shot 1", "Shot 2"]);
    // The second place on the timeline is shot 1's, and that is the shot to finish.
    await expect(enqueueEditorExport({ ...scope, projectId, groupId: "export", queue: s.jobQueue, hash: nodeSha256 })).rejects.toMatchObject({ message: "Shot 1 has no clip yet." });
    s.db.close();
  });

  it("moves a shot's clips when it moves in the Planner, once, and lets the Editor undo that", async () => {
    const { s, scope, projectId, first, second, sequence, edit } = await opened();
    const third = await addPlannerShot({ ...scope, projectId, prompt: "three" }), before = await sequence();
    const ids = async () => (await sequence()).clips.map((clip) => clip.id);
    await reorderEditorShot({ ...scope, shotId: third.id, toIndex: 0 });
    expect(await ids()).toEqual([third.id, first.id, second.id]); expect((await sequence()).revision).toBe(before.revision + 1);
    await edit({ action: "undo" }); expect(await ids()).toEqual([first.id, second.id, third.id]);
    // The timeline is in another order than the film now, so it is the person's own and moves no more.
    await movePlannerShot({ ...scope, shotId: second.id, toIndex: 0 });
    expect(await ids()).toEqual([first.id, second.id, third.id]);
    s.db.close();
  });
});
