import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { LOCAL, ONLINE, isRiffError, parseWorld, type ProviderClient, picksForTier, resolveRole } from "@riff/core";
import { nodeSha256 } from "../hash.js";
import { openLocal } from "../runtime.js";
import { createVideoHandler } from "../worker/handlers/video.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { cutShortChains, enqueueChainedShot, enqueueResumeShot } from "./chain-api.js";
import { enqueueReshootShot } from "./plan-api.js";
import { refreshShotRoutes } from "./shot-route.js";
import { clientForRole as defaultClientForRole } from "../provider/for-role.js";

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

  it("a run counts its retakes along with it, and leaves out a model that refused the next shot", async () => {
    const s = openLocal({ dataDir: tmp(), start: false }), { repository } = s, pick = resolveRole(picksForTier("medium"), "videoPreview");
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token")); s.settings.set("modelRoles", picksForTier("medium"));
    await twoShots(s);
    await s.getStorage().put("assets/local/ast_last/original.png", (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
    await repository.saveAsset({ id: "ast_last", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_last/original.png", contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: NOW });
    const carriedFrom = async (take: number | null) => {
      const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "group_chain", payload: payload(pick.id, { qaTake: take }) }), id = `gen_take_${take ?? 1}`;
      await repository.saveGeneration({ id, ownerId: "local", kind: "video", prompt: "walk", model: "fake", params: { lastAssetId: "ast_last" }, references: [], jobId: job.id, outputAssetId: null, seed: null, createdAt: NOW });
      const next = await enqueueChainedShot({ storage: s.getStorage(), dataDir: s.dataDir, ownerId: "local", groupId: "group_chain", nextShotId: "sht_b", previousGenerationId: id, lastAssetId: "ast_last", quality: "draft", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository, gates: s.gates, hash: nodeSha256 });
      return next!.payload as import("@riff/core").VideoPayload;
    };
    // Carried on from a second take, a shot is on its own second one: it has one retake less left.
    expect((await carriedFrom(null)).qaTake).toBeNull(); expect((await carriedFrom(2)).qaTake).toBe(2);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "before", payload: payload(pick.id, { shotId: "sht_b" }), priority: 9 } as never);
    for (let job = await s.jobQueue.claim({ kinds: ["video"] }); job; job = await s.jobQueue.claim({ kinds: ["video"] })) if (job.groupId === "before") await s.jobQueue.fail(job.id, job.claimToken, { code: "likeness_rejected", message: "Refused.", hint: "" }, { retry: false });
    const other = await carriedFrom(3);
    expect(other.rejectedFaceModels).toEqual([pick.id]); expect(other.faceModel?.id).not.toBe(pick.id);
    s.db.close();
  });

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

  it("a step of a run asked for over six hours ago finishes, but queues no next shot: it waits for Resume", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    await twoShots(s);
    const handler = createVideoHandler(() => ({
      sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(),
      repository: s.repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256,
    }));
    const old = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "group_chain", payload: payload(pick.id) });
    // Queued seven hours ago and resumed after a restart.
    s.db.prepare("UPDATE jobs SET created_at = ? WHERE id = ?").run(new Date(Date.now() - 7 * 60 * 60 * 1000).toISOString(), old.id);
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
    await handler(claimed!, ctx, new AbortController().signal);
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
    expect(listed.items).toHaveLength(1);
    expect((await s.log.list(old.id)).some((row) => /stops here/.test((row.detail as { message?: string }).message ?? ""))).toBe(true);
    // The person's Resume still carries it on.
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, (await s.jobQueue.get(claimed!.id))!.result as never).catch(() => undefined);
    const resumed = await enqueueResumeShot({ ownerId: "local", groupId: "group_chain", shotId: "sht_b", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, log: s.log });
    expect((resumed.payload as { shotId?: string }).shotId).toBe("sht_b");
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

  it("a cut-short run waits for the person: nothing is queued until Resume, which queues it once", async () => {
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
    const waiting = await cutShortChains({ ownerId: "local", queue: s.jobQueue, repository: s.repository });
    expect(waiting.map(row => row.shotId)).toEqual(["sht_b"]);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 })).items).toHaveLength(0);
    // Resume in the Planner is the person's request: it queues the shot, on the last frame of the shot before it.
    const resumed = await enqueueResumeShot({ ownerId: "local", groupId: "group_test", shotId: "sht_b", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, log: s.log });
    expect((resumed.payload as { startImageAssetId?: string | null }).startImageAssetId).toBe("ast_last");
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 })).items).toHaveLength(1);
    expect(await cutShortChains({ ownerId: "local", queue: s.jobQueue, repository: s.repository })).toEqual([]);
    s.db.close();
  });

  it("a hard cut, or a shot the take before it did not carry on into, is never listed as waiting", async () => {
    const sweep = async (s: ReturnType<typeof openLocal>) => (await cutShortChains({ ownerId: "local", queue: s.jobQueue, repository: s.repository })).length;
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
    // Before it only what keeps a model that cuts by itself to one view.
    expect(job.payload.prompt).toMatch(/^(?:One continuous shot[^.]*\. )?Continues directly from the previous shot: the boat tips over\./);
    s.db.close();
  });

  it("a shot that carries on is told how the one before left its people, when it is made and when it is made again", async () => {
    const dataDir = tmp(), s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token")); s.settings.set("modelRoles", picksForTier("medium"));
    await twoShots(s);
    const GLASS = "all of him clear green glass", subject = { castId: "cast_ivo", label: "Ivo", action: "" }, spec = { beats: [], camera: { motion: "static" }, durationSec: 4, aspect: "16:9", userText: "" };
    await s.getStorage().put("assets/local/ast_last/original.png", (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_last", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_last/original.png", contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: NOW });
    await s.repository.saveGeneration({ id: "gen_a", ownerId: "local", kind: "video", prompt: "walk", model: "fake", params: { lastAssetId: "ast_last" }, references: [], jobId: null, outputAssetId: null, seed: null, createdAt: NOW });
    await s.repository.updateShot("sht_a", { spec: { ...spec, subjects: [{ ...subject, turns: GLASS }] } as never, latestGenerationId: "gen_a", updatedAt: NOW });
    await s.repository.updateShot("sht_b", { prompt: "Ivo runs at Mara.", spec: { ...spec, subjects: [subject, { castId: "cast_mara", label: "Mara", action: "" }] } as never, updatedAt: NOW });
    const person = (id: string, name: string) => ({ id, name, kind: "person", pin: "named", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], identityAssets: [], description: `${name} in an orange vest` }), project = (await s.repository.getProject("prj_chain"))!;
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...parseWorld(project.world).memory!, cast: [person("cast_ivo", "Ivo"), person("cast_mara", "Mara")] as never } } });
    const deps = { ownerId: "local", groupId: "group_test", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
    const again = (await enqueueReshootShot({ ...deps, shotId: "sht_b" })).payload, chained = (await enqueueChainedShot({ ...deps, nextShotId: "sht_b", previousGenerationId: "gen_a", lastAssetId: "ast_last" }))!.payload as import("@riff/core").VideoPayload;
    for (const sent of [again, chained]) { expect(sent.prompt).toContain(`Ivo, as the clip begins: ${GLASS}.`); expect(sent.prompt).not.toContain("Ivo in an orange vest"); expect(sent.prompt).toContain("Mara in an orange vest"); }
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

  it.each([
    ["a cut with a picture of its own", { cut: "hard", startImageAssetId: "ast_own" }, "continue", "ast_last", "ast_own"],
    ["a shot that carries on", { cut: "continue", startImageAssetId: null }, "hard", "ast_own", "ast_last"],
    ["the join it was made with", { cut: "continue", startImageAssetId: null }, "continue", "ast_last", "ast_last"],
  ] as const)("a shot changed to %s since its clip starts that way when it is made again", async (_what, now, madeCut, madeFrom, start) => {
    const s = openLocal({ dataDir: tmp(), start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await twoShots(s);
    for (const id of ["ast_last", "ast_own"]) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: NOW });
    }
    const made = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "g_made", payload: payload(picksForTier("medium").videoPreview!.split(":")[1] ?? "m", { shotId: "sht_b", thenShotId: null, shotCut: madeCut, startImageAssetId: madeFrom, mode: "image" }) });
    await s.jobQueue.complete(made.id, (await s.jobQueue.claim({ kinds: ["video"] }))!.claimToken, { generationId: "gen_b" });
    await s.repository.saveGeneration({ id: "gen_a", ownerId: "local", kind: "video", prompt: "walk", model: "fake", params: { lastAssetId: "ast_last" }, references: [], jobId: null, outputAssetId: null, seed: null, createdAt: NOW });
    await s.repository.saveGeneration({ id: "gen_b", ownerId: "local", kind: "video", prompt: "walk", model: "fake", params: {}, references: [], jobId: made.id, outputAssetId: null, seed: null, createdAt: NOW });
    await s.repository.updateShot("sht_a", { latestGenerationId: "gen_a", updatedAt: NOW });
    await s.repository.updateShot("sht_b", { ...now, latestGenerationId: "gen_b", updatedAt: NOW });
    const job = await enqueueReshootShot({ ownerId: "local", groupId: "group_test", shotId: "sht_b", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 });
    expect(job.payload).toMatchObject({ startImageAssetId: start, shotCut: now.cut });
    if (now.cut === "hard") expect(job.payload.prompt).not.toContain("Continues directly from the previous shot"); else if (madeCut !== now.cut) expect(job.payload.prompt).toContain("Continues directly from the previous shot");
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

describe("a restart queues no paid work", () => {
  // A run cut short by a restart: shot 1 has its clip and last frame, shot 2 continues from it and has no take.
  async function cutShort(dataDir: string) {
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    await twoShots(s);
    await s.getStorage().put("assets/local/ast_last/original.png", (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_last", ownerId: "local", kind: "image", source: "frame", storageKey: "assets/local/ast_last/original.png", contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: NOW });
    await s.repository.saveGeneration({ id: "gen_prev", ownerId: "local", kind: "video", prompt: "walk", model: "fake", params: { lastAssetId: "ast_last" }, references: [], jobId: null, outputAssetId: null, seed: null, createdAt: NOW });
    await s.repository.updateShot("sht_a", { latestGenerationId: "gen_prev", updatedAt: NOW });
    expect(await cutShortChains({ ownerId: "local", queue: s.jobQueue, repository: s.repository })).toHaveLength(1);
    s.db.close();
  }

  for (const deployment of [LOCAL, ONLINE]) it(`starting the ${deployment === LOCAL ? "free app" : "online worker"} again leaves the cut-short shot waiting`, async () => {
    const dataDir = tmp();
    await cutShort(dataDir);
    const s = openLocal({ dataDir, start: true, deployment });
    try {
      // Upkeep runs in the background once the worker starts; give it time to do anything it would do.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const videos = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 });
      expect(videos.items).toHaveLength(0);
      expect(await cutShortChains({ ownerId: "local", queue: s.jobQueue, repository: s.repository })).toEqual([expect.objectContaining({ shotId: "sht_b", index: 1 })]);
      const notes = (s.db.prepare("SELECT detail_json FROM agent_log WHERE action = 'note'").all() as Array<{ detail_json: string }>).map(row => (JSON.parse(row.detail_json) as { message?: string }).message ?? "");
      if (deployment === LOCAL) expect(notes.some(note => /Shot 2 of Short waits for you/.test(note))).toBe(true);
    } finally {
      await s.worker.stop();
      s.db.close();
    }
  }, 30_000);
});

describe("a clip that ends without a clear view of who the next shot needs", () => {
  const KLING = "replicate:kwaivgi/kling-v4.5-preview", OMNI = "replicate:kwaivgi/kling-v3-omni-video";
  /** Two shots, the second carrying on from the first, with the first one's clip made and its last frame looked at. */
  async function run(answer: string | Error, over: { model?: string; look?: boolean; words?: string; kept?: boolean } = {}) {
    const dataDir = tmp(), s = openLocal({ dataDir, start: false }), model = over.model ?? KLING;
    s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token")); s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: model });
    if (over.look === false) s.settings.set("qa", { ...s.settings.getQa(), pictureCheck: false });
    await twoShots(s);
    const person = (id: string, name: string) => ({ id, name, kind: "person", pin: "named", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], identityAssets: [], description: `${name} in an orange vest` }), project = (await s.repository.getProject("prj_chain"))!;
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...parseWorld(project.world).memory!, cast: [person("cast_ivo", "Ivo"), person("cast_mara", "Mara")] as never } } });
    const spec = { subjects: ["Ivo", "Mara"].map((label) => ({ castId: `cast_${label.toLowerCase()}`, label, action: "" })), beats: [], camera: { motion: "static" }, durationSec: 4, aspect: "16:9", userText: "" };
    await s.repository.updateShot("sht_a", { prompt: "Mara throws Ivo at the pines.", spec: spec as never, updatedAt: NOW }); await s.repository.updateShot("sht_b", { prompt: over.words ?? "Ivo runs back at Mara.", spec: { ...spec, ...(over.kept ? { join: { kept: true } } : {}) } as never, updatedAt: NOW });
    const asked: string[] = [];
    const handler = createVideoHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256,
      clientFor: (opts: Parameters<typeof defaultClientForRole>[0]): ReturnType<typeof defaultClientForRole> => {
        const found = defaultClientForRole(opts); if (opts.role !== "qaVision") return found;
        const client: ProviderClient = { ...found.client, submit: async (body, signal) => { asked.push(String((body.input as { prompt?: unknown }).prompt ?? "")); if (answer instanceof Error) throw answer; return found.client.submit(body, signal); }, getPrediction: async (...args) => { const got = await found.client.getPrediction(...args); return got.status === "succeeded" ? { ...got, output: answer as string } : got; } };
        return { ...found, client };
      } }) as never);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "group_chain", payload: payload(model.split(":")[1]!, { prompt: "Mara throws Ivo at the pines." }) });
    const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!, result = await handler(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    const next = (await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 20 })).items.filter((job) => (job.payload as { shotId?: string }).shotId === "sht_b");
    const deps = { ownerId: "local", groupId: "group_test", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 };
    const settle = () => refreshShotRoutes({ settleJoins: true, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local", projectId: "prj_chain" });
    return { s, asked, made: next.length, first: (await s.repository.getShot("sht_a"))!, deps, settle, resume: () => enqueueResumeShot({ ...deps, projectId: "prj_chain", shotId: "sht_b" }) };
  }
  it("is not carried on from: the next shot becomes a cut with a picture of its own, and says why", async () => {
    const { s, asked, made, first, deps, settle, resume } = await run('{"characters":0}');
    expect(asked).toHaveLength(1); expect(asked[0]).toContain("count the characters somebody could recognise"); expect(made).toBe(0); expect(first.spec?.endsUnclear).toBe(first.latestGenerationId);
    // Its clip is there and is kept. What was not cut short is not offered to be carried on, and cannot be by mistake.
    expect(first.latestGenerationId).toBeTruthy(); expect(await cutShortChains(deps)).toEqual([]); await expect(resume()).rejects.toMatchObject({ message: "Shot 1 ends without a clear view of everyone in shot 2." });
    const after = (await settle()).shots[1]!;
    expect(after).toMatchObject({ cut: "hard", startFrom: "blank", spec: { join: { missing: ["Ivo", "Mara"] } } }); expect(after.spec?.route?.note).toContain("Starts on a cut: Ivo and Mara cannot be made out in the last frame of shot 1, so this shot's own picture shows them.");
    s.db.close();
  }, 30_000);
  it("leaves the choice with the person where they joined the two themselves", async () => {
    const { s, made, deps, settle, resume } = await run('{"characters":0}', { kept: true });
    expect(made).toBe(0); const after = (await settle()).shots[1]!; expect(after.cut).toBe("continue"); expect(after.spec?.route?.note).toContain("Change it to a cut so its picture can show them.");
    expect(await cutShortChains(deps)).toMatchObject([{ shotId: "sht_b" }]); expect((await resume()).payload).toMatchObject({ shotId: "sht_b" });
    s.db.close();
  }, 30_000);
  it("is not carried on from with one of the two in sight, and is with one where the next shot needs one", async () => {
    const one = await run('{"characters":1}'); expect([one.made, one.first.spec?.endsUnclear]).toEqual([0, one.first.latestGenerationId]); one.s.db.close();
    const alone = await run('{"characters":1}', { words: "Ivo runs back." }); expect([alone.asked.length, alone.made, alone.first.spec?.endsUnclear]).toEqual([1, 1, undefined]); alone.s.db.close();
  }, 60_000);
  it("is carried on from where everybody can be made out, and where the look fails or cannot be read", async () => {
    for (const answer of ['{"characters":2}', "I cannot say.", new Error("The provider is busy.")]) {
      const { s, asked, made, first } = await run(answer);
      expect([asked.length > 0, made, first.spec?.endsUnclear], String(answer)).toEqual([true, 1, undefined]); s.db.close();
    }
  }, 60_000);
  it("is not looked at, nor paid for, where it cannot matter or the picture check is off", async () => {
    for (const over of [{ look: false }, { model: OMNI }, { words: "The gate swings shut." }]) {
      const { s, asked, made } = await run('{"characters":0}', over);
      expect([asked, made], JSON.stringify(over)).toEqual([[], 1]); s.db.close();
    }
  }, 60_000);
});

