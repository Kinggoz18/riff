import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyStyle, clearProviderCache, createProviderClient, FAL_PRICES, FAL_SCHEMA_SNAPSHOT, imageResolution, inputProblems, picksForTier, presetRatio, providerPresets, REPLICATE_SCHEMA_SNAPSHOT, resolveRole, RiffError, shapeRatio, type ProviderClient } from "@riff/core";
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { fakeStillBytes, createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../../hash.js";
import { openLocal } from "../../runtime.js";
import { createImageHandler } from "./image.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";

const dirs: string[] = [];
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-image-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

function payloadBase(model: string, over: Record<string, unknown> = {}) {
  return {
    prompt: "a paper boat",
    model,
    useAs: "keyframe",
    aspectRatio: "16:9",
    resolution: "1K",
    n: 1,
    references: [],
    projectId: null,
    shotId: null,
    reshoot: null,
    ...over,
  };
}

describe("image handler", () => {
  it("improving a picture sends that picture alone, named as the one to change, with no other reference", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "imageEdit");
    await s.getStorage().put("assets/local/ast_take/original.png", (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_take", ownerId: "local", kind: "image", source: "generated", storageKey: "assets/local/ast_take/original.png", contentType: "image/png", bytes: 3, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    const base = createFakeProvider({ kind: pick.provider === "fal" ? "fal" : "replicate" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { captured.input = body.input ?? {}; return base.submit(body, signal); } };
    const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }) }));
    await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(pick.id, { useAs: "edit", prompt: "Change this: make her smile. Keep everything else exactly as it is.", editSource: { assetId: "ast_take", sourceJobId: "job_take" } }) });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    await handler(claimed!, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) }, new AbortController().signal);
    const images = Object.values(captured.input).flat().filter((value): value is string => typeof value === "string" && value.includes("/assets/"));
    expect(images).toEqual(["https://files.example/fake/assets/ast_take"]);
    expect(String(captured.input.prompt)).toContain("make her smile");
    expect(String(captured.input.prompt)).toContain("Image 1: the picture to change.");
  });

  it("a picture edit the model refuses is made again on the next model that takes it", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "imageEdit");
    await s.getStorage().put("assets/local/ast_take/original.png", (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_take", ownerId: "local", kind: "image", source: "generated", storageKey: "assets/local/ast_take/original.png", contentType: "image/png", bytes: 3, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    const base = createFakeProvider({ kind: pick.provider === "fal" ? "fal" : "replicate" });
    const submitted: string[] = [];
    // Only the first model refuses: the fake refuses any prompt with the marker, so the marker is dropped for the others.
    const client = { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
      submitted.push(body.model ?? "");
      const input = { ...(body.input ?? {}) } as Record<string, unknown>;
      if (body.model !== pick.id && typeof input.prompt === "string") input.prompt = input.prompt.replace("[e005]", "");
      return base.submit({ ...body, input }, signal);
    } };
    const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }) }));
    await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(pick.id, { useAs: "edit", prompt: "Change this: [e005] a red coat. Keep everything else exactly as it is.", editSource: { assetId: "ast_take", sourceJobId: "job_take" } }) });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    const out = await handler(claimed!, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) }, new AbortController().signal);
    expect(submitted.length).toBe(2);
    expect(submitted[0]).toBe(pick.id);
    expect(submitted[1]).not.toBe(pick.id);
    expect((out as { assetIds?: string[] }).assetIds?.length).toBe(1);
  });

  it("an improved shot picture replaces the picture it came from while the shot still uses it", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "imageEdit");
    const NOW = new Date().toISOString();
    await s.getStorage().put("assets/local/ast_old/original.png", (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_old", ownerId: "local", kind: "image", source: "generated", storageKey: "assets/local/ast_old/original.png", contentType: "image/png", bytes: 3, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
    await s.repository.saveProject({ id: "prj_v", ownerId: "local", title: "Ad", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [] }, createdAt: NOW, updatedAt: NOW } as never);
    await s.repository.insertShot({ id: "sht_v", projectId: "prj_v", index: 0, title: "Shot 1", prompt: "A boat", durationSec: 4, cameraPresetId: null, stylePresetId: null, startFrom: "image", startImageAssetId: "ast_old", mood: "", lighting: "", framing: "", cut: "hard", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: NOW, updatedAt: NOW } as never);
    const client = createFakeProvider({ kind: pick.provider === "fal" ? "fal" : "replicate" });
    const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }) }));
    const improve = async () => {
      await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(pick.id, { useAs: "edit", prompt: "Change this: yellow boat.", projectId: "prj_v", shotId: "sht_v", shotPicture: "first", editSource: { assetId: "ast_old", sourceJobId: "" } }) });
      const claimed = await s.jobQueue.claim({ kinds: ["image"] });
      return (await handler(claimed!, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) }, new AbortController().signal)) as { assetIds: string[] };
    };
    const made = await improve();
    expect((await s.repository.getShot("sht_v"))!.startImageAssetId).toBe(made.assetIds[0]);
    // Another improvement of the old picture, after the shot moved on, does not take its place.
    const later = await improve();
    expect((await s.repository.getShot("sht_v"))!.startImageAssetId).toBe(made.assetIds[0]);
    expect(later.assetIds[0]).not.toBe(made.assetIds[0]);
  });

  it.each(["image", "avatars"])("%s routes supplied faces through the visual path", async (tool) => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "image");
    await s.getStorage().put("assets/local/ast_face/original.png", (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
      contentType: "image/png",
    });
    await s.repository.saveAsset({
      id: "ast_face",
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: "assets/local/ast_face/original.png",
      contentType: "image/png",
      bytes: 3,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: new Date().toISOString(),
    });
    const base = createFakeProvider({ kind: "replicate" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
    const handler = createImageHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
      clientFor: () => ({ client, pick }),
    }));
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "image",
      payload: payloadBase(pick.id, {
        avatarId: tool === "avatars" ? "avt_test" : null,
        references: [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1 }],
      }),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    expect((result as { providerJobId: string }).providerJobId).toContain("fake:visual:");
    expect(captured.input.image_input).toEqual(["https://files.example/fake/assets/ast_face"]);
    const assetIds = (result as { assetIds: string[] }).assetIds;
    expect(assetIds).toHaveLength(1);
    const asset = await s.repository.getAsset(assetIds[0]!);
    expect(asset?.kind).toBe("image");
    expect(asset?.contentType).toMatch(/png/);
    const usage = await s.usage.list("local", { jobId: claimed!.id });
    expect(usage.items.length).toBe(1);
    s.db.close();
  }, 45_000);

  it("an avatar sheet bake scores likeness against the source photo", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "image");
    const now = new Date().toISOString();
    await s.getStorage().put("assets/local/ast_face/original.png", (async function* () { yield new Uint8Array([1, 2, 3]); })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: "ast_face", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_face/original.png", contentType: "image/png", bytes: 3, width: null, height: null, durationSec: null, posterKey: null, createdAt: now });
    for (const [id, pack] of [["avt_photo", "realistic"], ["avt_cel", "cel"]] as const) {
      await s.repository.saveAvatar({ id, ownerId: "local", name: id, look: "a calm face", stylePackId: pack, traits: {}, sourceAssetId: "ast_face", locked: false, views: [], createdAt: now, updatedAt: now });
    }
    const client = createFakeProvider({ kind: "replicate" });
    const calls: string[] = [];
    const submit = client.submit;
    client.submit = async (body, signal) => { calls.push(body.model ?? ""); return submit(body, signal); };
    const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: ({ role }) => ({ client, pick: resolveRole(roles, role) }) }));
    const likenessOf = async (avatarId: string) => {
      await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(pick.id, { avatarId, viewLabels: ["Sheet"], aspectRatio: "4:3", references: [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 1 }] }) });
      const claimed = (await s.jobQueue.claim({ kinds: ["image"] }))!;
      const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) };
      return (await handler(claimed, ctx, new AbortController().signal)) as { likeness?: number | null };
    };
    expect((await likenessOf("avt_photo")).likeness).toBe(88);
    const submitsAfterPhoto = calls.length;
    expect(submitsAfterPhoto).toBe(2);
    // A cartoon pack skips the check: one submit, no score.
    expect((await likenessOf("avt_cel")).likeness).toBeUndefined();
    expect(calls.length - submitsAfterPhoto).toBe(1);
    s.db.close();
  }, 90_000);

  it("pick best makes two stills, asks once which is better, and puts that one first", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "image");
    const client = createFakeProvider({ kind: "replicate" });
    const calls: string[] = [];
    const submit = client.submit;
    client.submit = async (body, signal) => { calls.push(body.model ?? ""); return submit(body, signal); };
    const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: ({ role }) => ({ client, pick: resolveRole(roles, role) }) }));
    const run = async (prompt: string) => {
      await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(pick.id, { prompt, n: 2, pickBest: true }) });
      const claimed = (await s.jobQueue.claim({ kinds: ["image"] }))!;
      const ctx = { queue: s.jobQueue, heartbeat: (u?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, u) };
      return (await handler(claimed, ctx, new AbortController().signal)) as { assetIds: string[]; pick?: { index: number | null; reason: string } };
    };
    const first = await run("a boat");
    expect(first.assetIds).toHaveLength(2);
    expect(first.pick).toEqual({ index: 1, reason: "Closer to the prompt." });
    expect(calls).toHaveLength(2); // one image run, one check
    const second = await run("a boat [pick-2]");
    expect(second.pick?.index).toBe(2);
    const third = await run("a boat [pick-bad]");
    expect(third.pick?.index).toBeNull();
    expect(third.assetIds).toHaveLength(2);
    s.db.close();
  }, 90_000);

  it("image restart after predictionId does not submit again", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "image");
    const base = createFakeProvider({ kind: "replicate" });
    let submits = 0;
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        submits += 1;
        return base.submit(body, signal);
      },
    };
    const pred = await base.submit({ version: pick.id, model: pick.id, input: { prompt: "walk [restart]" } });
    const handler = createImageHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
      clientFor: () => ({ client, pick }),
    }));
    const job = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "image",
      payload: payloadBase(pick.id, { prompt: "walk [restart]" }),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    expect(claimed).toBeTruthy();
    await s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, {
      checkpoint: { predictionId: pred.id, callId: null },
    });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    expect(submits).toBe(0);
    expect((result as { providerJobId: string }).providerJobId).toBe(pred.id);
    expect((result as { assetIds: string[] }).assetIds).toHaveLength(1);
    const usage = await s.usage.list("local", { jobId: job.id });
    expect(usage.items.length).toBe(1);
    // Run once more after the picture was saved, as after a lost connection: the same picture, not a second one.
    const pictures = () => (s.db.prepare("SELECT count(*) AS n FROM assets").get() as { n: number }).n;
    const made = pictures();
    const again = await handler({ ...claimed!, ...(await s.jobQueue.get(job.id))! }, ctx, new AbortController().signal);
    expect(again).toMatchObject({ assetIds: (result as { assetIds: string[] }).assetIds, generationId: (result as { generationId: string }).generationId });
    expect(pictures()).toBe(made);
    expect(submits).toBe(0);
    s.db.close();
  }, 45_000);

  it("style pack images follow user refs on the live-schema field", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "image");
    const base = createFakeProvider({ kind: "replicate" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
    const handler = createImageHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
      clientFor: () => ({ client, pick }),
    }));
    const now = new Date().toISOString();
    const userIds = Array.from({ length: 12 }, (_, i) => `ast_u${i}`);
    const packIds = ["ast_s0", "ast_s1", "ast_s2", "ast_s3"];
    for (const id of [...userIds, ...packIds]) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () {
        yield new Uint8Array([1, 2, 3]);
      })(), { contentType: "image/png" });
      await s.repository.saveAsset({
        id,
        ownerId: "local",
        kind: "image",
        source: "upload",
        storageKey: `assets/local/${id}/original.png`,
        contentType: "image/png",
        bytes: 3,
        width: null,
        height: null,
        durationSec: null,
        posterKey: null,
        createdAt: now,
      });
    }
    await s.repository.saveReference({
      id: "ref_01USER00000000000000000000",
      ownerId: "local",
      kind: "character",
      name: "Hero",
      notes: "",
      assetIds: userIds,
      createdAt: now,
      updatedAt: now,
    });
    await s.repository.saveReference({
      id: "ref_01CEL000000000000000000000",
      ownerId: "local",
      kind: "style",
      name: "Cel",
      notes: "clean ink lines, flat color, cel look",
      assetIds: packIds,
      createdAt: now,
      updatedAt: now,
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "image",
      payload: payloadBase(pick.id, {
        stylePresetId: "cel",
        references: [{ source: { type: "reference", id: "ref_01USER00000000000000000000" }, role: "identity", strength: 0.8 }],
      }),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.image_input).toEqual(userIds.map((id) => `https://files.example/fake/assets/${id}`));
    expect(captured.input.style_reference_images).toEqual(
      packIds.slice(0, 2).map((id) => `https://files.example/fake/assets/${id}`),
    );
    expect(captured.input.image_weights).toEqual(Array.from({ length: 12 }, () => 0.8));
    expect(captured.input).not.toHaveProperty("input_references");
    s.db.close();
  }, 45_000);

  it("style phrase is on stills and video", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "image");
    const base = createFakeProvider({ kind: "replicate" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
    const handler = createImageHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
      clientFor: () => ({ client, pick }),
    }));
    const user = "a paper boat on rainwater";
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "image",
      payload: payloadBase(pick.id, { prompt: user, stylePresetId: "cel" }),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    const expected = applyStyle(user, "clean ink lines, flat color, cel look");
    expect(captured.input.prompt).toBe(`${expected}\n\nStyle Image 1: style only, use its look, not its content.`);
    expect(captured.input).not.toHaveProperty("input_references");
    s.db.close();
  }, 45_000);

  it("sheet cuts panels onto shots", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "image");
    const client = createFakeProvider({ kind: "replicate" });
    const handler = createImageHandler(() => ({
      sleep: async () => undefined,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      usage: s.usage,
      ledger: s.ledger,
      log: s.log,
      dataDir,
      clock: { now: () => Date.now() },
      hash: nodeSha256,
      clientFor: () => ({ client, pick }),
    }));
    const now = "2026-01-01T00:00:00.000Z";
    await s.repository.saveProject({
      id: "prj_sheet",
      ownerId: "local",
      title: "Short",
      aspectRatio: "16:9",
      world: { logline: "", story: "", scene: null, format: null, shots: [] },
      createdAt: now,
      updatedAt: now,
    });
    await s.repository.insertShot({
      id: "sht_a",
      projectId: "prj_sheet",
      index: 0,
      title: "Shot 1",
      prompt: "boat",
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
      createdAt: now,
      updatedAt: now,
    });
    await s.repository.insertShot({
      id: "sht_b",
      projectId: "prj_sheet",
      index: 1,
      title: "Shot 2",
      prompt: "bridge",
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
      createdAt: now,
      updatedAt: now,
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "image",
      payload: payloadBase(pick.id, {
        prompt: "One storyboard sheet, numbered panels",
        useAs: "sheet",
        projectId: "prj_sheet",
        panelShotIds: ["sht_a", "sht_b"],
      }),
    });
    const claimed = await s.jobQueue.claim({ kinds: ["image"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    const a = await s.repository.getShot("sht_a");
    const b = await s.repository.getShot("sht_b");
    expect(a?.startImageAssetId).toBeTruthy();
    expect(b?.startImageAssetId).toBeTruthy();
    expect(a?.startFrom).toBe("image");
    s.db.close();
  }, 45_000);
});

describe("a picture with a reference on the online service's default picture model", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearProviderCache();
  });

  // Riff Online refuses to run a call with no price (its ledger needs an "up to" to hold), so a model with none failed every
  // picture: "Make the reference image more cyberpunk like", one reference picture, Auto, on a free generation.
  it("is priced from the model's recorded page when Fal's price list and schema pages are down, and runs", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    try {
      s.secrets.set("fal", Buffer.from("fake-token"));
      await s.getStorage().put("assets/local/ast_ref/original.png", (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id: "ast_ref", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_ref/original.png", contentType: "image/png", bytes: 3, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
      const pick = { provider: "fal" as const, id: "google/nano-banana-2.1/edit", version: null };
      // The real Fal adapter, with every read of Fal failing: its price list and its schema pages.
      vi.stubEnv("VITEST", "false");
      vi.stubEnv("NODE_ENV", "production");
      vi.stubEnv("RIFF_E2E", "");
      vi.stubEnv("RIFF_FAKE_PROVIDER", "");
      clearProviderCache();
      const asked: string[] = [];
      const fal = createProviderClient({ key: "fake-token", kind: "fal", fetch: (async (input: string | URL | Request) => { asked.push(String(input)); return new Response("down", { status: 503 }); }) as typeof fetch });
      vi.unstubAllEnvs();
      const base = createFakeProvider({ kind: "fal" });
      const captured: { input: Record<string, unknown> } = { input: {} };
      const client: ProviderClient = { ...base, getModel: (id, signal) => fal.getModel(id, signal), getVersion: (id, version, signal) => fal.getVersion(id, version, signal),
        submit: async (body, signal) => { captured.input = body.input ?? {}; return base.submit(body, signal); } };
      // The online ledger's rule: a call with no "up to" price is refused before it runs.
      const held: Array<number | null | undefined> = [];
      const ledger = new Proxy(s.ledger, { get: (target, key, receiver) => key === "reserve"
        ? async (input: Parameters<typeof s.ledger.reserve>[0]) => { held.push(input.upToMicroUsd); if (input.upToMicroUsd === null || input.upToMicroUsd === undefined) throw new RiffError("unsupported", "No price.", "Choose another model."); return target.reserve(input); }
        : Reflect.get(target, key, receiver) });
      const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }) }));
      await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(pick.id, { prompt: "Make the reference image more cyberpunk like", aspectRatio: "16:9", references: [{ source: { type: "asset", id: "ast_ref" }, role: "object", strength: 1 }] }) });
      const job = (await s.jobQueue.claim({ kinds: ["image"] }))!;
      const result = await handler(job, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(job.id, job.claimToken, update) }, new AbortController().signal) as { assetIds: string[] };
      expect(result.assetIds).toHaveLength(1);
      // Held at the price of the size the request names (1K here), not the top of the model's range.
      expect(captured.input.resolution).toBe("1K");
      expect(held).toEqual([90_000]);
      expect(captured.input.image_urls).toEqual(["https://files.example/fake/assets/ast_ref"]);
      // Fal's price list was never asked: the recorded price stands, so a call does not spend a read of it.
      expect(asked.filter((url) => url.includes(FAL_PRICES))).toEqual([]);
    } finally { s.db.close(); }
  }, 45_000);
});

describe("a picture is held at the size its request names", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearProviderCache();
  });

  // Nano Banana 2.1 on both providers, read from its recorded schema and page: no size named is its full HD tier (2K),
  // and 4K chosen is 4K. The hold is that size's price.
  const CASES = [
    { provider: "fal" as const, id: "google/nano-banana-2.1/edit", sizes: { default: 110_000, "4K": 180_000 } },
    { provider: "replicate" as const, id: "google/nano-banana-2.1", sizes: { default: 50_400, "4K": 113_400 } },
  ];
  for (const row of CASES) {
    for (const [chosen, price] of Object.entries(row.sizes)) {
      it(`${row.provider} ${row.id} at ${chosen === "default" ? "its default size" : chosen}`, async () => {
        const dataDir = tmp();
        const s = openLocal({ dataDir, start: false });
        try {
          s.secrets.set(row.provider, Buffer.from("fake-token"));
          const pick = { provider: row.provider, id: row.id, version: null };
          vi.stubEnv("VITEST", "false");
          vi.stubEnv("NODE_ENV", "production");
          vi.stubEnv("RIFF_E2E", "");
          vi.stubEnv("RIFF_FAKE_PROVIDER", "");
          clearProviderCache();
          // The real adapter, every read of the provider failing: the recorded schema and prices stand in.
          const real = createProviderClient({ key: "fake-token", kind: row.provider, fetch: (async () => new Response("down", { status: 503 })) as unknown as typeof fetch });
          vi.unstubAllEnvs();
          const base = createFakeProvider({ kind: row.provider });
          const captured: { input: Record<string, unknown> } = { input: {} };
          const client: ProviderClient = { ...base, getModel: (id, signal) => real.getModel(id, signal), getVersion: (id, version, signal) => real.getVersion(id, version, signal),
            submit: async (body, signal) => { captured.input = body.input ?? {}; return base.submit(body, signal); } };
          const model = await client.getModel(row.id);
          const resolution = chosen === "default" ? imageResolution(model.schema) : chosen;
          const held: Array<number | null | undefined> = [];
          const atDefault: Array<boolean | undefined> = [];
          const ledger = new Proxy(s.ledger, { get: (target, key, receiver) => key === "reserve"
            ? async (input: Parameters<typeof s.ledger.reserve>[0]) => { held.push(input.upToMicroUsd); atDefault.push(input.atDefaultSize); return target.reserve(input); }
            : Reflect.get(target, key, receiver) });
          const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }) }));
          await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(row.id, { resolution }) });
          const job = (await s.jobQueue.claim({ kinds: ["image"] }))!;
          await handler(job, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(job.id, job.claimToken, update) }, new AbortController().signal);
          expect(captured.input.resolution).toBe(chosen === "default" ? "2K" : chosen);
          expect(held).toEqual([price]);
          // Free pictures are made at the default size only: the ledger is told which this is.
          expect(atDefault).toEqual([chosen === "default"]);
        } finally { s.db.close(); }
      }, 45_000);
    }
  }
});

it("tags all four sheet outputs with one batched, idempotent job", async () => {
  const dataDir = tmp();
  const s = openLocal({ dataDir, start: false });
  try {
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const pick = resolveRole(s.settings.getModelRoles(), "image");
    const client = createFakeProvider({ kind: "replicate" });
    const captured: Record<string, unknown>[] = [];
    const submit = client.submit;
    client.submit = async (body, signal) => { captured.push(body.input ?? {}); return submit(body, signal); };
    const handler = createImageHandler(() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }), sleep: async () => undefined }));
    await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(pick.id, { n: 4 }) });
    const job = (await s.jobQueue.claim({ kinds: ["image"] }))!;
    const result = await handler(job, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(job.id, job.claimToken, update) }, new AbortController().signal) as { assetIds: string[]; generationId: string };
    expect(result.assetIds).toHaveLength(4);
    expect(captured).toHaveLength(1);
    expect(captured[0]).toHaveProperty("n", 4);
    const tags = (await s.jobQueue.list({ ownerId: "local", kind: ["tag"] })).items;
    expect(tags).toHaveLength(1);
    const payload = tags[0]!.payload as { assetId: string; assetIds: string[]; generationId: string };
    expect([...payload.assetIds].sort()).toEqual([...result.assetIds].sort());
    expect(payload.generationId).toBe(result.generationId);
    const { enqueueTagJob } = await import("../../jobs/tag-api.js");
    await enqueueTagJob({ ownerId: "local", queue: s.jobQueue, assetId: result.assetIds[0]!, assetIds: [...result.assetIds].reverse(), generationId: result.generationId, mediaKind: "image" });
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["tag"] })).items).toHaveLength(1);
  } finally { s.db.close(); }
});

describe("an improved picture keeps its own shape on every pinned picture edit model", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    clearProviderCache();
  });

  /** A picture file of this size, made with ffmpeg, so its shape can only be read from the file. */
  function pictureFile(dir: string, width: number, height: number): Buffer {
    const path = join(dir, `pic-${width}x${height}.png`);
    const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `color=c=red:s=${width}x${height}`, "-frames:v", "1", path], { encoding: "utf8" });
    if (made.status !== 0) throw new Error(made.stderr);
    return readFileSync(path);
  }

  /** The width over height a request asks for; a match value when it asks the model to keep the input's own shape. */
  function shapeAsked(input: Record<string, unknown>): number | "match" | null {
    if (input.match_input_image === true) return "match";
    for (const key of ["image_size", "size", "resolution"]) {
      const v = input[key];
      if (v && typeof v === "object") { const { width, height } = v as { width: number; height: number }; return width / height; }
      if (typeof v === "string" && presetRatio(v) !== null) return presetRatio(v);
    }
    const a = input.aspect_ratio;
    if (a === "match_input_image" || a === "auto") return "match";
    return typeof a === "string" ? shapeRatio(a) : null;
  }

  const SHAPES = { portrait: [1080, 1920], square: [1024, 1024], odd: [1600, 1000] } as const;
  const PINS = [...new Set(providerPresets().filter((pin) => pin.role === "imageEdit").map((pin) => `${pin.provider} ${pin.id}`))].sort();

  it("each pin is sent the upload's own shape, measured from the file, in a request its schema takes", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    try {
      for (const [name, [width, height]] of Object.entries(SHAPES)) {
        const key = `assets/local/ast_${name}/original.png`;
        const bytes = pictureFile(join(dataDir, "tmp"), width, height);
        await s.getStorage().put(key, (async function* () { yield new Uint8Array(bytes); })(), { contentType: "image/png" });
        // An upload whose size was never recorded.
        await s.repository.saveAsset({ id: `ast_${name}`, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: null, height: null, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
      }
      expect(PINS).toHaveLength(14);
      for (const row of PINS) {
        const [provider, id] = row.split(" ") as ["fal" | "replicate", string];
        const schema = (provider === "fal" ? FAL_SCHEMA_SNAPSHOT : REPLICATE_SCHEMA_SNAPSHOT)[id]!;
        s.secrets.set(provider, Buffer.from("fake-token"));
        const pick = { provider, id, version: null };
        const base = createFakeProvider({ kind: provider, schemas: { [id]: schema } });
        const captured: { input: Record<string, unknown> } = { input: {} };
        const client: ProviderClient = { ...base, submit: async (body, signal) => { captured.input = body.input ?? {}; return base.submit(body, signal); } };
        const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }) }));
        for (const [name, [width, height]] of Object.entries(SHAPES)) {
          await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(id, { useAs: "edit", prompt: "Change this: warmer light.", resolution: imageResolution(schema), editSource: { assetId: `ast_${name}`, sourceJobId: "" }, keepShape: { assetId: `ast_${name}`, width: null, height: null } }) });
          const job = (await s.jobQueue.claim({ kinds: ["image"] }))!;
          await handler(job, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(job.id, job.claimToken, update) }, new AbortController().signal);
          const label = `${row} ${name}`;
          expect(inputProblems(captured.input, schema), label).toEqual([]);
          const asked = shapeAsked(captured.input);
          // The shape itself within 3%, or the model's own match where nothing it lists is that close.
          if (asked === "match") expect(name, label).toBe("odd");
          else expect(Math.abs(Math.log(asked! / (width / height))), label).toBeLessThan(0.03);
        }
      }
    } finally { s.db.close(); }
  }, 90_000);

  // The hold follows the size, never the shape: the picture's own shape is held at the price of the same size picked any shape.
  const PRICED = [
    { provider: "fal" as const, id: "openai/gpt-image-2/edit", sizes: ["1080p", "1440p"] },
    // Qwen's page prices 1K and 2K pictures: Full HD and 2K frames are both past 1K, so both are held at the 2K price.
    { provider: "fal" as const, id: "alibaba/qwen-image-3/edit", sizes: ["1080p", "1440p"], same: true },
    { provider: "replicate" as const, id: "google/nano-banana-2.1", sizes: ["2K", "4K"] },
  ];
  for (const row of PRICED) {
    it(`${row.provider} ${row.id} holds the size asked, and covers only the default as free`, async () => {
      const dataDir = tmp();
      const s = openLocal({ dataDir, start: false });
      try {
        s.secrets.set(row.provider, Buffer.from("fake-token"));
        const pick = { provider: row.provider, id: row.id, version: null };
        vi.stubEnv("VITEST", "false");
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("RIFF_E2E", "");
        vi.stubEnv("RIFF_FAKE_PROVIDER", "");
        clearProviderCache();
        const real = createProviderClient({ key: "fake-token", kind: row.provider, fetch: (async () => new Response("down", { status: 503 })) as unknown as typeof fetch });
        vi.unstubAllEnvs();
        const base = createFakeProvider({ kind: row.provider });
        const sent: Record<string, unknown>[] = [];
        const client: ProviderClient = { ...base, getModel: (id, signal) => real.getModel(id, signal), getVersion: (id, version, signal) => real.getVersion(id, version, signal),
          submit: async (body, signal) => { sent.push(body.input ?? {}); return base.submit(body, signal); } };
        const held: Array<{ microUsd: number | null | undefined; free: boolean | undefined }> = [];
        const ledger = new Proxy(s.ledger, { get: (target, key, receiver) => key === "reserve"
          ? async (input: Parameters<typeof s.ledger.reserve>[0]) => { held.push({ microUsd: input.upToMicroUsd, free: input.atDefaultSize }); return target.reserve(input); }
          : Reflect.get(target, key, receiver) });
        await s.getStorage().put("assets/local/ast_p/original.png", (async function* () { yield fakeStillBytes(); })(), { contentType: "image/png" });
        await s.repository.saveAsset({ id: "ast_p", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_p/original.png", contentType: "image/png", bytes: 3, width: 1080, height: 1920, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
        const handler = createImageHandler(() => ({ sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, clientFor: () => ({ client, pick }) }));
        const run = async (over: Record<string, unknown>) => {
          await s.jobQueue.enqueue({ ownerId: "local", kind: "image", payload: payloadBase(row.id, { useAs: "edit", prompt: "Change this: warmer light.", editSource: { assetId: "ast_p", sourceJobId: "" }, ...over }) });
          const job = (await s.jobQueue.claim({ kinds: ["image"] }))!;
          await handler(job, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(job.id, job.claimToken, update) }, new AbortController().signal);
          return held.at(-1)!;
        };
        const [small, large] = row.sizes as [string, string];
        const keptSmall = await run({ resolution: small, keepShape: { assetId: "ast_p", width: 1080, height: 1920 } });
        const pickedSmall = await run({ resolution: small, aspectRatio: "16:9" });
        const keptLarge = await run({ resolution: large, keepShape: { assetId: "ast_p", width: 1080, height: 1920 } });
        const pickedLarge = await run({ resolution: large, aspectRatio: "16:9" });
        expect(keptSmall).toEqual(pickedSmall);
        expect(keptLarge).toEqual(pickedLarge);
        expect(keptSmall.free).toBe(true);
        expect(keptLarge.free).toBe(false);
        if ("same" in row) expect(keptLarge.microUsd).toBe(keptSmall.microUsd);
        else expect(keptLarge.microUsd!).toBeGreaterThan(keptSmall.microUsd!);
        // The picked shape wins: 16:9 is sent, not the picture's portrait.
        const shape = shapeAsked(sent[1]!);
        expect(typeof shape === "number" && Math.abs(Math.log(shape / (16 / 9))) < 0.03).toBe(true);
      } finally { s.db.close(); }
    }, 45_000);
  }
});
