import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { picksForTier } from "@riff/core";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { enqueuePlannerHd, enqueueStitchJob, joinTimeoutMs } from "./stitch-api.js";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-stitch-api-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const NOW = "2026-01-01T00:00:00.000Z";

describe("stitch api", () => {
  it("names a missing shot", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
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
      id: "sht_a",
      projectId: "prj_short",
      index: 0,
      title: "Shot 1",
      prompt: "walk",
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
    await expect(
      enqueueStitchJob({
        ownerId: "local",
        groupId: "group_1",
        queue: s.jobQueue,
        repository: s.repository,
        hash: nodeSha256,
      }),
    ).rejects.toMatchObject({ message: "Shot 1 has no clip yet." });
    s.db.close();
  });

  it("a trim change names a new stitch job", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    await s.repository.saveProject({
      id: "prj_short",
      ownerId: "local",
      title: "Short",
      aspectRatio: "16:9",
      world: { logline: "", story: "", scene: null, format: null, shots: [] },
      createdAt: NOW,
      updatedAt: NOW,
    });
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
    const first = await enqueueStitchJob({
      ownerId: "local",
      groupId: "group_trim",
      queue: s.jobQueue,
      repository: s.repository,
      hash: nodeSha256,
    });
    await s.repository.updateShot("sht_a", { trimOutMs: 400, updatedAt: NOW });
    const second = await enqueueStitchJob({
      ownerId: "local",
      groupId: "group_trim",
      queue: s.jobQueue,
      repository: s.repository,
      hash: nodeSha256,
    });
    expect(first.idempotencyKey).toBeTruthy();
    expect(second.idempotencyKey).toBeTruthy();
    expect(second.id).not.toBe(first.id);
    expect(second.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(first.payload.clips?.[0]?.assetId).toBe("ast_a");
    expect(second.payload.clips?.[0]?.outMs).toBe(400);
    s.db.close();
  });

  it("one tap enqueues one HD job per shot then a final stitch", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await s.repository.saveProject({
      id: "prj_hd",
      ownerId: "local",
      title: "Short",
      aspectRatio: "16:9",
      world: { logline: "", story: "", scene: null, format: null, shots: [] },
      createdAt: NOW,
      updatedAt: NOW,
    });
    await s.repository.insertShot({
      id: "sht_a",
      projectId: "prj_hd",
      index: 0,
      title: "Shot 1",
      prompt: "walk",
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
    await s.repository.insertShot({
      id: "sht_b",
      projectId: "prj_hd",
      index: 1,
      title: "Shot 2",
      prompt: "boat",
      durationSec: 4,
      cameraPresetId: null,
      stylePresetId: null,
      startFrom: "blank",
      startImageAssetId: null,
      mood: "",
      lighting: "",
      framing: "",
      cut: "continue",
      references: [],
      latestGenerationId: null,
      trimInMs: 0,
      trimOutMs: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
    const draft = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        mode: "text",
        prompt: "walk",
        model: "fake",
        durationSec: 4,
        aspectRatio: "16:9",
        resolution: "480p",
        startImageAssetId: null,
        seed: null,
        generateAudio: false,
        cameraPresetId: null,
        stylePresetId: null,
        references: [],
        quality: "draft",
        shotId: "sht_a",
        projectId: "prj_hd",
        thenShotId: "sht_b",
        reshoot: null,
        motionGuide: null,
        draftSha256: null,
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, {
      assetId: "ast_draft",
      generationId: "gen_draft",
      providerJobId: "p1",
      artifactSha256: "ab".repeat(32),
      costMicroUsd: 0,
      costSource: "not_reported",
      durationSec: 4,
      resolution: "480p",
    });
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...draft.payload as object, shotId: "sht_b", thenShotId: null } });
    const secondDraft = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    await s.jobQueue.complete(secondDraft.id, secondDraft.claimToken, { assetId: "ast_draft_b", generationId: "gen_draft_b", artifactSha256: "bc".repeat(32) });
    const stitch = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "stitch",
      payload: { projectId: "prj_hd", shotIds: ["sht_a", "sht_b"], quality: "draft", faststart: true },
    });
    const stitched = await s.jobQueue.claim({ kinds: ["stitch"] });
    await s.jobQueue.complete(stitched!.id, stitched!.claimToken, { assetId: "ast_cut", artifactSha256: "cd".repeat(32) });
    const hd = await enqueuePlannerHd({
      ownerId: "local",
      groupId: "group_hd",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    });
    expect(hd.kind).toBe("video");
    expect((hd.payload as { quality?: string; thenShotId?: string }).quality).toBe("final");
    expect((hd.payload as { thenShotId?: string }).thenShotId).toBe("sht_b");
    expect((hd.payload as { draftSha256?: string }).draftSha256).toBe("ab".repeat(32));
    expect(draft.id).toBeTruthy();
    expect(stitch.id).toBeTruthy();
    s.db.close();
  });
});

describe("how long a join may take", () => {
  it("is half an hour for a short film, more for a long one, and never without end", () => {
    const minute = 60_000, clip = (sec: number) => ({ inMs: 0, outMs: null, sourceDurationMs: sec * 1000 });
    expect(joinTimeoutMs([clip(10), clip(20)])).toBe(30 * minute);
    // A trimmed clip counts for what is left of it.
    expect(joinTimeoutMs([...Array(10)].map(() => clip(12)))).toBe(60 * minute);
    expect(joinTimeoutMs([...Array(10)].map(() => ({ inMs: 1000, outMs: 7000, sourceDurationMs: 12_000 })))).toBe(30 * minute);
    expect(joinTimeoutMs([...Array(200)].map(() => clip(15)))).toBe(180 * minute);
  });
});
