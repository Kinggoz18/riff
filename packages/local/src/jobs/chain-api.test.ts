import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { isRiffError, picksForTier, resolveRole } from "@riff/core";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { createVideoHandler } from "../worker/handlers/video.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { enqueueChainedShot, enqueueResumeShot, sweepPlannerChain } from "./chain-api.js";
import { enqueueReshootShot } from "./plan-api.js";

const dirs: string[] = [];
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-chain-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const NOW = "2026-01-01T00:00:00.000Z";

async function twoShots(s: ReturnType<typeof openLocal>, over: { shot2Cut?: "continue" | "hard"; shot2Start?: string | null } = {}) {
  await s.repository.saveProject({
    id: "prj_chain",
    ownerId: "local",
    title: "Short",
    aspectRatio: "16:9",
    world: { logline: "", story: "", scene: null, format: null, shots: [] },
    createdAt: NOW,
    updatedAt: NOW,
  });
  await s.repository.insertShot({
    id: "sht_a",
    projectId: "prj_chain",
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
    projectId: "prj_chain",
    index: 1,
    title: "Shot 2",
    prompt: "the boat",
    durationSec: 4,
    cameraPresetId: null,
    stylePresetId: null,
    startFrom: over.shot2Start ? "image" : "blank",
    startImageAssetId: over.shot2Start ?? null,
    mood: "",
    lighting: "",
    framing: "",
    cut: over.shot2Cut ?? "continue",
    references: [],
    latestGenerationId: null,
    trimInMs: 0,
    trimOutMs: null,
    createdAt: NOW,
    updatedAt: NOW,
  });
}

function payload(model: string, over: Record<string, unknown> = {}) {
  return {
    mode: "text",
    prompt: "walk",
    model,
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
    projectId: "prj_chain",
    thenShotId: "sht_b",
    reshoot: null,
    motionGuide: null,
    draftSha256: null,
    ...over,
  };
}

describe("chain", () => {
  it("a continue run keeps one model and its prompt opens with the previous end state", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    await twoShots(s);
    await s.repository.updateShot("sht_a", { prompt: "walk. Ends with: the boat tips over.", cameraPresetId: "push-in", updatedAt: NOW });
    const handler = createVideoHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256 }));
    // The run started on a model other than the Settings pick; the continue shot must stay on it.
    const modelOverride = { provider: "replicate" as const, id: "kwaivgi/kling-v3-omni-video" };
    expect(pick.id).not.toBe(modelOverride.id);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "group_chain", payload: payload(modelOverride.id, { modelOverride }) });
    const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    await handler(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    const child = (await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 })).items.find((job) => (job.payload as { shotId?: string }).shotId === "sht_b")!;
    const sent = child.payload as import("@riff/core").VideoPayload;
    expect(sent.prompt.startsWith("Continues directly from the previous shot: the boat tips over. Keep the camera moving: slow push in.")).toBe(true);
    expect(sent.prompt).toContain("the boat");
    expect(sent.modelOverride).toEqual(modelOverride);
    expect(sent.model).toContain("kling-v3-omni-video");
    s.db.close();
  }, 60_000);

  it("success enqueues the next shot once", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    await twoShots(s);
    await s.repository.updateShot("sht_b", { stylePresetId: "cel", updatedAt: NOW });
    const handler = createVideoHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      gates: s.gates,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
    }));
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      groupId: "group_chain",
      payload: payload(pick.id, { stylePresetId: "cel" }),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    expect(listed.items).toHaveLength(2);
    const child = listed.items.find((job) => (job.payload as { shotId?: string }).shotId === "sht_b");
    expect(child).toBeTruthy();
    const frozen = (result as import("@riff/core").VideoResult).referenceSnapshot;
    expect(frozen?.legend).toContain("style only, use its look, not its content");
    expect((child!.payload as import("@riff/core").VideoPayload).referenceSnapshot).toEqual(frozen);
    expect(child?.idempotencyKey).toBe(`chain:sht_b:${(result as { generationId: string }).generationId}`);
    const again = await enqueueChainedShot({
      ownerId: "local",
      groupId: "group_chain",
      nextShotId: "sht_b",
      previousGenerationId: (result as { generationId: string }).generationId,
      lastAssetId: ((await s.repository.getGeneration((result as { generationId: string }).generationId))?.params as { lastAssetId?: string }).lastAssetId ?? null,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
      log: s.log,
    });
    expect(again?.id).toBe(child?.id);
    s.db.close();
  }, 45_000);

  it("failure enqueues nothing", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    await twoShots(s);
    const handler = createVideoHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      gates: s.gates,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
    }));
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      groupId: "group_chain",
      payload: payload(pick.id, { prompt: "walk [fail]" }),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await expect(handler(claimed!, ctx, new AbortController().signal)).rejects.toMatchObject({ code: "provider_rejected" });
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    expect(listed.items).toHaveLength(1);
    expect((listed.items[0]?.payload as { shotId?: string }).shotId).toBe("sht_a");
    s.db.close();
  }, 45_000);

  it("last frame is an artifact", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    await twoShots(s);
    const handler = createVideoHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      gates: s.gates,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
    }));
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      groupId: "group_chain",
      payload: payload(pick.id),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    const gen = await s.repository.getGeneration((result as { generationId: string }).generationId);
    const params = gen?.params as { lastAssetId?: string; lastArtifactSha256?: string };
    expect(params.lastAssetId).toMatch(/^ast_/);
    expect(params.lastArtifactSha256).toMatch(/^[a-f0-9]{64}$/);
    const asset = await s.repository.getAsset(params.lastAssetId ?? "");
    expect(asset?.kind).toBe("image");
    expect(asset?.source).toBe("frame");
    const art = await s.getArtifacts().get(params.lastArtifactSha256 ?? "");
    expect(art?.kind).toBe("image");
    s.db.close();
  }, 45_000);

  it("raise cap and resume continues once without rerendering completed shots", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    s.settings.set("budget", { perJobCalls: 8, perProjectCalls: 1, perJobRetries: 3, perProjectRetries: 12 });
    const pick = resolveRole(roles, "videoPreview");
    await twoShots(s);
    const handler = createVideoHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      gates: s.gates,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
    }));
    const hb = (claimed: { id: string; claimToken: string }) => ({
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update),
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      groupId: "group_chain",
      payload: payload(pick.id),
    });
    const first = await s.jobQueue.claim({ kinds: ["video"] });
    expect(first).toBeTruthy();
    const result = await handler(first!, hb(first!), new AbortController().signal);
    await s.jobQueue.complete(first!.id, first!.claimToken, result ?? null);
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    const child = listed.items.find((job) => (job.payload as { shotId?: string }).shotId === "sht_b");
    expect(child).toBeTruthy();
    const claimedChild = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimedChild?.id).toBe(child?.id);
    await expect(handler(claimedChild!, hb(claimedChild!), new AbortController().signal)).rejects.toSatisfy((e) => isRiffError(e, "budget"));
    await s.jobQueue.fail(
      claimedChild!.id,
      claimedChild!.claimToken,
      { code: "budget", message: "This project hit the call cap.", hint: "Raise the cap in Settings, or stop automatic retries." },
      { retry: false },
    );
    const failed = await s.jobQueue.get(claimedChild!.id);
    expect(failed?.status).toBe("failed");
    s.settings.set("budget", { perJobCalls: 8, perProjectCalls: 40, perJobRetries: 3, perProjectRetries: 12 });
    const resumed = await enqueueResumeShot({
      ownerId: "local",
      groupId: "group_chain",
      shotId: "sht_b",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
      log: s.log,
    });
    expect(resumed.id).not.toBe(child?.id);
    expect(resumed.status).toBe("queued");
    expect(resumed.idempotencyKey).toBe(`chain:sht_b:${(result as { generationId: string }).generationId}:r1`);
    const again = await enqueueResumeShot({
      ownerId: "local",
      groupId: "group_chain",
      shotId: "sht_b",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
      log: s.log,
    });
    expect(again.id).toBe(resumed.id);
    const videos = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    const shotOne = videos.items.filter((job) => (job.payload as { shotId?: string }).shotId === "sht_a");
    expect(shotOne.filter((job) => job.status === "succeeded")).toHaveLength(1);
    s.db.close();
  }, 45_000);

  it("sweep enqueues a missing child and skips an existing one", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    await twoShots(s);
    await s.getStorage().put(
      "assets/local/ast_last/original.png",
      (async function* () {
        yield new Uint8Array([1, 2, 3]);
      })(),
      { contentType: "image/png" },
    );
    await s.repository.saveAsset({
      id: "ast_last",
      ownerId: "local",
      kind: "image",
      source: "frame",
      storageKey: "assets/local/ast_last/original.png",
      contentType: "image/png",
      bytes: 3,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveGeneration({
      id: "gen_prev",
      ownerId: "local",
      kind: "video",
      prompt: "walk",
      model: "fake",
      params: { lastAssetId: "ast_last" },
      references: [],
      jobId: null,
      outputAssetId: null,
      seed: null,
      createdAt: NOW,
    });
    await s.repository.updateShot("sht_a", { latestGenerationId: "gen_prev", updatedAt: NOW });
    const first = await sweepPlannerChain({
      ownerId: "local",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
      log: s.log,
    });
    expect(first).toBe(1);
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    expect(listed.items).toHaveLength(1);
    const second = await sweepPlannerChain({
      ownerId: "local",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
      log: s.log,
    });
    expect(second).toBe(0);
    const again = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    expect(again.items).toHaveLength(1);
    s.db.close();
  });

  it("sweep never starts a hard cut, or a shot the take before it did not carry on into", async () => {
    const sweep = (s: ReturnType<typeof openLocal>) => sweepPlannerChain({ ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, log: s.log });
    for (const shot2Cut of ["hard", "continue"] as const) {
      const s = openLocal({ dataDir: tmp(), start: false });
      s.secrets.set("fal", Buffer.from("fake-token"));
      s.settings.set("modelRoles", picksForTier("medium"));
      for (const id of ["ast_last", "ast_set"]) {
        await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
        await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: id === "ast_last" ? "frame" : "generated", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: NOW });
      }
      await twoShots(s, { shot2Cut, shot2Start: shot2Cut === "hard" ? "ast_set" : null });
      // Shot 1 was made on its own (no next shot named), as a Draft clips run or a remake leaves it.
      const done = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "g_own", payload: { prompt: "walk", shotId: "sht_a", thenShotId: null, quality: "draft" } });
      const claimed = await s.jobQueue.claim({ kinds: ["video"] });
      await s.jobQueue.complete(done.id, claimed!.claimToken, { generationId: "gen_own" });
      await s.repository.saveGeneration({ id: "gen_own", ownerId: "local", kind: "video", prompt: "walk", model: "fake", params: { lastAssetId: "ast_last" }, references: [], jobId: done.id, outputAssetId: null, seed: null, createdAt: NOW });
      await s.repository.updateShot("sht_a", { latestGenerationId: "gen_own", updatedAt: NOW });
      expect([shot2Cut, await sweep(s)]).toEqual([shot2Cut, 0]);
      expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 })).items).toHaveLength(1);
      s.db.close();
    }
  });
});

describe("manual reshoot", () => {
  it("making a failed continue shot again picks up from the last frame of the shot before it", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await twoShots(s);
    await s.getStorage().put("assets/local/ast_last/original.png", (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_last", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_last/original.png", contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: NOW });
    await s.repository.saveGeneration({ id: "gen_a", ownerId: "local", kind: "video", prompt: "walk", model: "fake", params: { lastAssetId: "ast_last" }, references: [], jobId: null, outputAssetId: null, seed: null, createdAt: NOW });
    await s.repository.updateShot("sht_a", { prompt: "walk. Ends with: the boat tips over.", latestGenerationId: "gen_a", updatedAt: NOW });
    const job = await enqueueReshootShot({ ownerId: "local", groupId: "group_test", shotId: "sht_b", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 });
    expect(job.payload.startImageAssetId).toBe("ast_last");
    expect(job.payload.mode).toBe("image");
    expect(job.payload.prompt.startsWith("Continues directly from the previous shot: the boat tips over.")).toBe(true);
    s.db.close();
  });

  it("making a shot again after its only take failed keeps the sequence it ran with and its current picture", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await twoShots(s, { shot2Cut: "hard", shot2Start: "ast_old" });
    for (const id of ["ast_old", "ast_new"]) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: NOW });
    }
    const sequence = { references: [], stylePresetId: null, mood: "dusk calm", lighting: "low sun", seedPolicy: "fixed", seed: 4242 };
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "group_chain", payload: payload(picksForTier("medium").videoPreview!.split(":")[1] ?? "m", { shotId: "sht_b", thenShotId: null, shotCut: "hard", startImageAssetId: "ast_old", mode: "image", seed: 4242, sequence }) });
    const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    await s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "provider_unavailable", message: "The model failed.", hint: "" }, { retry: false });
    // The person makes a new picture for the shot after the failure.
    await s.repository.updateShot("sht_b", { startImageAssetId: "ast_new", updatedAt: NOW });
    const job = await enqueueReshootShot({ ownerId: "local", groupId: "group_test", shotId: "sht_b", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 });
    expect(job.payload.seed).toBe(4242);
    expect(job.payload.sequence?.mood).toBe("dusk calm");
    expect(job.payload.prompt).toContain("Mood: dusk calm.");
    expect(job.payload.prompt).not.toContain("Sequence mood");
    expect(job.payload.startImageAssetId).toBe("ast_new");
    s.db.close();
  });

  it("copies stored references onto a new draft take", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await twoShots(s);
    await s.getStorage().put("assets/local/ast_hero/original.png", (async function* () {
      yield new Uint8Array([1, 2, 3]);
    })(), { contentType: "image/png" });
    await s.repository.saveAsset({
      id: "ast_hero",
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: "assets/local/ast_hero/original.png",
      contentType: "image/png",
      bytes: 3,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveReference({
      id: "ref_hero",
      ownerId: "local",
      kind: "character",
      name: "Hero",
      notes: "",
      assetIds: ["ast_hero"],
      createdAt: NOW,
      updatedAt: NOW,
    });
    const uses = [{ source: { type: "reference" as const, id: "ref_hero" }, role: "identity" as const, strength: 0.8 }];
    await s.repository.saveGeneration({
      id: "gen_prev",
      ownerId: "local",
      kind: "video",
      prompt: "walk",
      model: "fake",
      params: {},
      references: uses,
      jobId: null,
      outputAssetId: null,
      seed: null,
      createdAt: NOW,
    });
    await s.repository.updateShot("sht_a", { latestGenerationId: "gen_prev", updatedAt: NOW });
    const job = await enqueueReshootShot({
      ownerId: "local",
      groupId: "group_test",
      shotId: "sht_a",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: nodeSha256,
    });
    expect(job.payload.references).toEqual([
      { source: { type: "asset", id: "ast_hero" }, role: "identity", strength: 0.8, character: "Hero", characterSource: "reference:ref_hero" },
    ]);
    expect(job.payload.reshoot).toBeTruthy();
    expect(job.payload.quality).toBe("draft");
    expect(job.payload.qaTake).toBeNull();
    s.db.close();
  });
});
