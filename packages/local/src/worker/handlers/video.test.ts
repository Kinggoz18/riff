import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { applyCamera, applyLook, isRiffError, picksForTier, resolveRole, type CatalogModel } from "@riff/core";
import { createFakeProvider as fakeProvider } from "@riff/core/testing";
import { project, shot } from "../../../../core/src/contracts/repository.contract.js";
import { schemaForRole } from "../../../../core/src/provider/fake/schemas.js";

// Exercise listed frame, style and weight fields with an explicit input schema.
function createFakeProvider(opts: Parameters<typeof fakeProvider>[0]) {
  const schema = schemaForRole("videoPreview");
  const props = schema.components!.schemas!.Input!.properties!;
  delete props.video; delete props.reference_video;
  props.reference_video_urls = { type: "array", items: { type: "string" }, maxItems: 5 };
  return fakeProvider({ ...opts, schemas: { "alibaba/wan-3.0/reference-to-video": schema, ...opts?.schemas } });
}
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { nodeSha256 } from "../../hash.js";
import { openLocal } from "../../runtime.js";
import { enqueueVideoJob } from "../../jobs/video-api.js";
import { createVideoHandler } from "./video.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";

const dirs: string[] = [];
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-video-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

describe("video handler", () => {
  it("restart from checkpoint does not submit twice", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    let submits = 0;
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        submits += 1;
        return base.submit(body, signal);
      },
    };
    const pred = await base.submit({ version: pick.id, model: pick.id, input: { prompt: "walk [restart]" } });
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
      clientFor: () => ({ client, pick }),
    }));
    await s.repository.saveProject(project("prj_edit", "local"));
    await s.repository.insertShot(shot("sht_authored", "prj_edit", 0, { prompt: "walk" }));
    await s.repository.initializeSequence("local", "prj_edit", [{ id: "clp_use", shotId: "sht_authored", generationId: null, assetId: null, title: "Use", sourceDurationMs: 4000, trimInMs: 0, trimOutMs: null }]);
    const job = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        mode: "text",
        prompt: "walk [restart]",
        model: pick.id,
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
        shotId: "sht_authored",
        projectId: "prj_edit",
        sequenceClip: { id: "clp_use", generationId: null },
        thenShotId: null,
        reshoot: null,
        motionGuide: null,
        draftSha256: null,
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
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
    expect(result).toMatchObject({ assetId: expect.stringMatching(/^ast_/), providerJobId: pred.id });
    const asset = await s.repository.getAsset((result as { assetId: string }).assetId);
    expect(asset?.kind).toBe("video");
    const usage = await s.usage.list("local", { jobId: job.id });
    expect(usage.items.length).toBe(1);
    const sequence = (await s.repository.getSequence("local", "prj_edit"))!;
    expect(sequence.clips[0]!.generationId).toBe((result as { generationId: string }).generationId);
    expect((await s.repository.getShot("sht_authored"))?.latestGenerationId).toBeNull();
    const undone = await s.repository.changeSequence("local", "prj_edit", sequence.revision, { action: "undo" });
    const replay = await handler({ ...claimed!, ...(await s.jobQueue.get(job.id))! }, ctx, new AbortController().signal);
    expect(replay).toMatchObject({ assetId: (result as { assetId: string }).assetId, generationId: (result as { generationId: string }).generationId });
    expect(await s.repository.getSequence("local", "prj_edit")).toEqual(undone);
    expect(submits).toBe(0);
    s.db.close();
  }, 45_000);

  it("two jobs with the same clip bytes get distinct assets", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const client = createFakeProvider({ kind: "fal" });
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
      clientFor: () => ({ client, pick }),
    }));
    const payload = {
      mode: "text",
      prompt: "walk",
      model: pick.id,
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
      shotId: null,
      projectId: null,
      thenShotId: null,
      reshoot: null,
      motionGuide: null,
      draftSha256: null,
    };
    const ids: string[] = [];
    for (const prompt of ["first clip", "second clip"]) {
      const job = await s.jobQueue.enqueue({
        ownerId: "local",
        kind: "video",
        payload: { ...payload, prompt },
      });
      const claimed = await s.jobQueue.claim({ kinds: ["video"] });
      expect(claimed).toBeTruthy();
      const ctx = {
        queue: s.jobQueue,
        heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
          s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
      };
      const result = await handler(claimed!, ctx, new AbortController().signal);
      const assetId = (result as { assetId: string }).assetId;
      ids.push(assetId);
      const asset = await s.repository.getAsset(assetId);
      expect(asset?.storageKey).toBe(`assets/local/${assetId.toLowerCase()}/original.mp4`);
      expect(asset?.storageKey).not.toContain("artifacts/");
      // Run once more after the clip was saved, as after a lost connection: the same clip and last frame, not a second set.
      const files = () => (s.db.prepare("SELECT count(*) AS n FROM assets").get() as { n: number }).n;
      const made = files();
      const again = await handler({ ...claimed!, ...(await s.jobQueue.get(job.id))! }, ctx, new AbortController().signal);
      expect(again).toMatchObject({ assetId, generationId: (result as { generationId: string }).generationId });
      expect(files()).toBe(made);
      await s.jobQueue.complete(job.id, claimed!.claimToken, result);
    }
    expect(ids[0]).not.toBe(ids[1]);
    s.db.close();
  }, 60_000);

  it("submit prompt contains the phrase and the user text", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const user = "a paper boat on rainwater";
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        mode: "text",
        prompt: user,
        model: pick.id,
        durationSec: 4,
        aspectRatio: "16:9",
        resolution: "480p",
        startImageAssetId: null,
        seed: null,
        generateAudio: false,
        cameraPresetId: "push-in",
        stylePresetId: null,
        references: [],
        quality: "draft",
        shotId: null,
        projectId: null,
        thenShotId: null,
        reshoot: null,
        motionGuide: null,
        draftSha256: null,
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    const expected = applyCamera(user, "push-in");
    expect(captured.input.prompt).toBe(expected);
    expect(String(captured.input.prompt)).toContain(user);
    expect(String(captured.input.prompt)).toContain("slow push in");
    const artifact = await s.getArtifacts().get((result as { artifactSha256: string }).artifactSha256);
    expect((artifact?.inputs as { prompt?: string } | null)?.prompt).toBe(expected);
    s.db.close();
  }, 45_000);

  it("video with references sends the live-schema reference field only", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const assetId = "ast_01REFIMAGE0000000000000000";
    await s.getStorage().put(`assets/local/${assetId.toLowerCase()}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
      contentType: "image/png",
    });
    await s.repository.saveAsset({
      id: assetId,
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: `assets/local/${assetId.toLowerCase()}/original.png`,
      contentType: "image/png",
      bytes: 3,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: new Date().toISOString(),
    });
    await s.repository.saveReference({
      id: "ref_01CHAR00000000000000000000",
      ownerId: "local",
      kind: "character",
      name: "Hero",
      notes: "",
      assetIds: [assetId],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walk with a face",
        references: [{ source: { type: "reference", id: "ref_01CHAR00000000000000000000" }, role: "identity", strength: 0.8 }],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    expect((result as { providerJobId: string }).providerJobId).toContain("fake:visual:");
    expect(captured.input.reference_images).toEqual([`https://files.example/fake/assets/${assetId}`]);
    expect(captured.input).not.toHaveProperty("input_references");
    expect(captured.input).not.toHaveProperty("image");
    expect((result as { generationId: string }).generationId).toMatch(/^gen_/);
    const qaJobs = await s.jobQueue.list({ ownerId: "local", kind: ["qa"] });
    expect(qaJobs.items).toHaveLength(1);
    expect(qaJobs.items[0]?.payload).toMatchObject({
      generationId: (result as { generationId: string }).generationId,
      take: 1,
      sourceJobId: claimed!.id,
    });
    s.db.close();
  }, 45_000);

  it("motion clip reaches the selected model guide field", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const clipId = "ast_01MOTIONCLIP00000000000000";
    await s.getStorage().put(`assets/local/${clipId.toLowerCase()}/original.mp4`, (async function* () { yield new Uint8Array([1, 2, 3, 4]); })(), {
      contentType: "video/mp4",
    });
    await s.repository.saveAsset({
      id: clipId,
      ownerId: "local",
      kind: "video",
      source: "upload",
      storageKey: `assets/local/${clipId.toLowerCase()}/original.mp4`,
      contentType: "video/mp4",
      bytes: 4,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: new Date().toISOString(),
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walk this motion",
        motionGuide: { clipAssetId: clipId, mode: "fast" },
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.reference_video_urls).toEqual([`https://files.example/fake/assets/${clipId}`]);
    s.db.close();
  }, 45_000);

  it("distinct strengths reach image_weights in the request", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { model?: string; input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.model = body.model;
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const now = new Date().toISOString();
    for (const id of ["ast_face", "ast_grade"]) {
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
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walk with a face",
        references: [
          { source: { type: "asset", id: "ast_face" }, role: "identity", strength: 0.3 },
          { source: { type: "asset", id: "ast_grade" }, role: "colour", strength: 1 },
        ],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.reference_images).toEqual(["https://files.example/fake/assets/ast_face"]);
    expect(captured.input.style_reference_images).toEqual(["https://files.example/fake/assets/ast_grade"]);
    expect(captured.input.image_weights).toEqual([0.3]);
    s.db.close();
  }, 45_000);

  it("a migrated project cast picture reaches the fake request and the reference legend", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { model?: string; input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.model = body.model;
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const now = new Date().toISOString();
    for (const id of ["ast_face", "ast_grade"]) {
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
    await s.repository.saveProject({ ...project("prj_cast", "local"), world: { logline: "", story: "", scene: null, format: null, shots: [], defaults: { references: [{ source: { type: "asset", id: "ast_face" }, role: "identity", strength: 0.3, character: "Maya" }], stylePresetId: null } } });
    await enqueueVideoJob({ ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir, gates: s.gates, hash: nodeSha256, body: { prompt: "Maya waves.", groupId: "cast-request", projectId: "prj_cast", durationSec: 4 } });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.reference_images).toEqual(["https://files.example/fake/assets/ast_face"]);
    expect(captured.input.image_weights).toEqual([0.3]);
    expect((claimed!.payload as { references: Array<{ character?: string }> }).references[0]?.character).toBe("Maya");
    expect(String(captured.input.prompt)).toContain("Image 1 waves.");
    expect(String(captured.input.prompt)).toMatch(/reference|image|character/i);
    s.db.close();
  }, 45_000);

  it("one strength is sent when no connected model lists weights", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    function dropWeights(model: CatalogModel): CatalogModel {
      if (!model.schema) return model;
      const schema = structuredClone(model.schema);
      const props = schema.components?.schemas?.Input?.properties;
      if (!props || !("image_weights" in props)) return model;
      delete props.image_weights;
      return { ...model, schema };
    }
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      getModel: async (id: string) => dropWeights(await base.getModel(id)),
      listModels: async () => (await base.listModels()).map(dropWeights),
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const now = new Date().toISOString();
    for (const id of ["ast_face", "ast_grade"]) {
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
    const job = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walk with a face",
        references: [
          { source: { type: "asset", id: "ast_face" }, role: "identity", strength: 0.3 },
          { source: { type: "asset", id: "ast_grade" }, role: "colour", strength: 1 },
        ],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.reference_images).toEqual(["https://files.example/fake/assets/ast_face"]);
    expect(captured.input.style_reference_images).toEqual(["https://files.example/fake/assets/ast_grade"]);
    expect(captured.input).not.toHaveProperty("image_weights");
    expect((result as { note?: string }).note).toBe("This model uses one reference strength.");
    expect((await s.log.list(job.id)).some((row) => row.action === "note")).toBe(true);
    s.db.close();
  }, 45_000);

  it("video with start frame keeps identity refs on the live-schema field", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const startId = "ast_01STARTFRAME00000000000000";
    const refAsset = "ast_01REFIMAGE0000000000000000";
    for (const id of [startId, refAsset]) {
      await s.getStorage().put(`assets/local/${id.toLowerCase()}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
        contentType: "image/png",
      });
      await s.repository.saveAsset({
        id,
        ownerId: "local",
        kind: "image",
        source: "upload",
        storageKey: `assets/local/${id.toLowerCase()}/original.png`,
        contentType: "image/png",
        bytes: 3,
        width: null,
        height: null,
        durationSec: null,
        posterKey: null,
        createdAt: new Date().toISOString(),
      });
    }
    await s.repository.saveReference({
      id: "ref_01CHAR00000000000000000000",
      ownerId: "local",
      kind: "character",
      name: "Hero",
      notes: "",
      assetIds: [refAsset],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walk from a still",
        mode: "image",
        startImageAssetId: startId,
        references: [{ source: { type: "reference", id: "ref_01CHAR00000000000000000000" }, role: "identity", strength: 0.8 }],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    expect((result as { providerJobId: string }).providerJobId).toContain("fake:visual:");
    expect(captured.input.start_image_url, JSON.stringify(captured.input)).toBe(`https://files.example/fake/assets/${startId}`);
    expect(captured.input.elements).toEqual([{ frontal_image_url: `https://files.example/fake/assets/${refAsset}`, reference_image_urls: [`https://files.example/fake/assets/${refAsset}`] }]);
    expect(captured.input).not.toHaveProperty("frame_images");
    const gen = await s.repository.getGeneration((result as { generationId: string }).generationId);
    expect(gen?.references).toHaveLength(1);
    s.db.close();
  }, 45_000);

  it("user last frame reaches the model last-frame field with identity refs", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const lastId = "ast_01LASTFRAME00000000000000";
    const refAsset = "ast_01LASTREF000000000000000";
    for (const id of [lastId, refAsset]) {
      await s.getStorage().put(`assets/local/${id.toLowerCase()}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
        contentType: "image/png",
      });
      await s.repository.saveAsset({
        id,
        ownerId: "local",
        kind: "image",
        source: "upload",
        storageKey: `assets/local/${id.toLowerCase()}/original.png`,
        contentType: "image/png",
        bytes: 3,
        width: null,
        height: null,
        durationSec: null,
        posterKey: null,
        createdAt: new Date().toISOString(),
      });
    }
    await s.repository.saveReference({
      id: "ref_01LASTCHAR000000000000000",
      ownerId: "local",
      kind: "character",
      name: "Hero",
      notes: "",
      assetIds: [refAsset],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "end on this still",
        lastImageAssetId: lastId,
        references: [{ source: { type: "reference", id: "ref_01LASTCHAR000000000000000" }, role: "identity", strength: 0.8 }],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.end_image_url, JSON.stringify(captured.input)).toBe(`https://files.example/fake/assets/${lastId}`);
    expect(captured.input.elements).toEqual([{ frontal_image_url: `https://files.example/fake/assets/${refAsset}`, reference_image_urls: [`https://files.example/fake/assets/${refAsset}`] }]);
    s.db.close();
  }, 45_000);

  it("locked avatar sends every view up to the cap", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const ids = ["ast_front", "ast_tq", "ast_side", "ast_back"];
    const now = new Date().toISOString();
    for (const id of ids) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
        contentType: "image/png",
      });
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
    await s.repository.saveAvatar({
      id: "avt_skipper",
      ownerId: "local",
      name: "Skipper",
      look: "a paper boat skipper in a yellow slicker",
      locked: true,
      views: [
        { id: "v0", label: "Front", assetId: "ast_front", position: 0 },
        { id: "v1", label: "Three-quarter", assetId: "ast_tq", position: 1 },
        { id: "v2", label: "Side", assetId: "ast_side", position: 2 },
        { id: "v3", label: "Back", assetId: "ast_back", position: 3 },
      ],
      createdAt: now,
      updatedAt: now,
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walks the gutter",
        references: [{ source: { type: "avatar", id: "avt_skipper" }, role: "identity", strength: 1 }],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.reference_images).toEqual(ids.map((id) => `https://files.example/fake/assets/${id}`));
    expect(captured.input.prompt).toBe("walks the gutter\n\nImage 1–4: identity of this character, keep face and features.");
    expect(captured.input).not.toHaveProperty("input_references");
    s.db.close();
  }, 45_000);

  it("unlocked avatar sends one image", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const now = new Date().toISOString();
    for (const id of ["ast_front", "ast_side"]) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
        contentType: "image/png",
      });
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
    await s.repository.saveAvatar({
      id: "avt_skipper",
      ownerId: "local",
      name: "Skipper",
      look: "a paper boat skipper in a yellow slicker",
      locked: false,
      views: [
        { id: "v0", label: "Front", assetId: "ast_front", position: 0 },
        { id: "v2", label: "Side", assetId: "ast_side", position: 2 },
      ],
      createdAt: now,
      updatedAt: now,
    });
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "Skipper walks the gutter, and @Skipper looks up",
        references: [{ source: { type: "avatar", id: "avt_skipper" }, role: "identity", strength: 1 }],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.reference_images).toEqual(["https://files.example/fake/assets/ast_front"]);
    expect(captured.input.prompt).toBe("Image 1 walks the gutter, and Image 1 looks up\n\nImage 1: identity of this character, keep face and features.");
    expect(String(captured.input.prompt)).not.toMatch(/skipper/i);
    expect(captured.input).not.toHaveProperty("input_references");
    s.db.close();
  }, 45_000);

  it("style pack images follow user refs on the live-schema field", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const now = new Date().toISOString();
    const userIds = ["ast_u0", "ast_u1", "ast_u2", "ast_u3"];
    const packIds = ["ast_s0", "ast_s1", "ast_s2"];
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
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walks the gutter",
        mode: "style",
        stylePresetId: "cel",
        references: [{ source: { type: "reference", id: "ref_01USER00000000000000000000" }, role: "identity", strength: 0.8 }],
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.reference_images).toEqual(userIds.map((id) => `https://files.example/fake/assets/${id}`));
    expect(captured.input.style_reference_images).toEqual(
      packIds.map((id) => `https://files.example/fake/assets/${id}`),
    );
    expect(captured.input.image_weights).toEqual([0.8, 0.8, 0.8, 0.8]);
    expect(captured.input).not.toHaveProperty("input_references");
    s.db.close();
  }, 45_000);

  it("style phrase is on stills and video", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const user = "a paper boat on rainwater";
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: user,
        mode: "style",
        cameraPresetId: "push-in",
        stylePresetId: "cel",
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    const expected = applyLook(user, "push-in", "clean ink lines, flat color, cel look");
    expect(captured.input.prompt).toBe(`${expected}\n\nStyle Image 1: style only, use its look, not its content.`);
    expect(String(captured.input.prompt).startsWith(user)).toBe(true);
    expect(String(captured.input.prompt)).toContain("slow push in");
    expect(String(captured.input.prompt)).toContain("clean ink lines, flat color, cel look");
    expect(captured.input).not.toHaveProperty("input_references");
    s.db.close();
  }, 45_000);

  it("never input_references", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const base = createFakeProvider({ kind: "fal" });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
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
      clientFor: () => ({ client, pick }),
    }));
    const now = new Date().toISOString();
    const packIds = ["ast_s0", "ast_s1", "ast_s2"];
    for (const id of packIds) {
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
      kind: "video",
      payload: {
        ...payloadBase(pick.id),
        prompt: "walks the gutter",
        mode: "style",
        stylePresetId: "cel",
      },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    expect(captured.input.style_reference_images).toEqual(packIds.map((id) => `https://files.example/fake/assets/${id}`));
    expect(captured.input).not.toHaveProperty("reference_images");
    expect(captured.input).not.toHaveProperty("input_references");
    expect(captured.input).not.toHaveProperty("frame_images");
    s.db.close();
  }, 45_000);

  it("HD at 1080p returns a larger clip than the draft", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const previewPick = resolveRole(roles, "videoPreview");
    const finalPick = resolveRole(roles, "videoFinal");
    const fal = createFakeProvider({ kind: "fal" });
    const replicate = createFakeProvider({ kind: "replicate" });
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
      clientFor: (opts) =>
        opts.role === "videoFinal" ? { client: replicate, pick: finalPick } : { client: fal, pick: previewPick },
    }));
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: payloadBase(previewPick.id) });
    const draftClaim = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(draftClaim!.id, draftClaim!.claimToken, update),
    };
    const draftResult = (await handler(draftClaim!, ctx, new AbortController().signal)) as {
      assetId: string;
      artifactSha256: string;
    };
    await s.jobQueue.complete(draftClaim!.id, draftClaim!.claimToken, draftResult);
    const draftAsset = await s.repository.getAsset(draftResult.assetId);
    const hdJob = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(finalPick.id),
        quality: "final",
        resolution: "1080p",
        draftSha256: draftResult.artifactSha256,
      },
    });
    await s.gates.approve(hdJob.id, "hd", draftResult.artifactSha256);
    const hdClaim = await s.jobQueue.claim({ kinds: ["video"] });
    const hdCtx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(hdClaim!.id, hdClaim!.claimToken, update),
    };
    const hdResult = (await handler(hdClaim!, hdCtx, new AbortController().signal)) as { assetId: string };
    const hdAsset = await s.repository.getAsset(hdResult.assetId);
    expect(hdAsset?.width).toBe(192);
    expect(hdAsset?.height).toBe(108);
    expect(hdAsset?.bytes ?? 0).toBeGreaterThan(draftAsset?.bytes ?? 0);
    s.db.close();
  }, 60_000);

  it("720p-only final plus references queues one upscale and returns its dimensions", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const previewPick = resolveRole(roles, "videoPreview");
    const finalPick = resolveRole(roles, "videoFinal");
    const upPick = resolveRole(roles, "upscale");
    const fal = createFakeProvider({ kind: "fal" });
    const replicate = createFakeProvider({ kind: "replicate" });
    const finalClient = {
      ...replicate,
      getModel: async (id: string) => {
        const m = await replicate.getModel(id);
        if (id !== finalPick.id) return m;
        return { ...m, caps: { ...m.caps, resolutions: ["480p", "720p"], output: { ...m.caps.output, resolutions: ["480p", "720p"] } } };
      },
    };
    const captured: Array<{ model?: string; input: Record<string, unknown> }> = [];
    const wrap = <T extends typeof replicate>(client: T) => ({
      ...client,
      submit: async (body: Parameters<typeof replicate.submit>[0], signal?: AbortSignal) => {
        captured.push({ model: body.model, input: body.input ?? {} });
        return client.submit(body, signal);
      },
    });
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
      clientFor: (opts) => {
        if (opts.role === "upscale") return { client: wrap(replicate), pick: upPick };
        if (opts.role === "videoFinal") return { client: wrap(finalClient), pick: finalPick };
        return { client: wrap(fal), pick: previewPick };
      },
    }));
    await s.getStorage().put("assets/local/ast_face/original.png", (async function* () {
      yield new Uint8Array([1, 2, 3]);
    })(), { contentType: "image/png" });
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
    const draftSha = "ab".repeat(32);
    const job = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "video",
      payload: {
        ...payloadBase(finalPick.id),
        quality: "final",
        resolution: "720p",
        draftSha256: draftSha,
        references: [{ source: { type: "asset", id: "ast_face" }, role: "scene", strength: 0.8 }],
      },
    });
    await s.gates.approve(job.id, "hd", draftSha);
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { assetId: string };
    const upscaleCalls = captured.filter((row) => row.model === upPick.id);
    expect(upscaleCalls).toHaveLength(1);
    expect(upscaleCalls[0]?.input.video).toBeTruthy();
    expect(upscaleCalls[0]?.input.target_resolution).toBe("1080p");
    expect(captured.some((row) => row.model === finalPick.id)).toBe(true);
    const asset = await s.repository.getAsset(result.assetId);
    expect(asset?.width).toBe(192);
    expect(asset?.height).toBe(108);
    const usage = await s.usage.list("local", { jobId: job.id });
    expect(usage.items.some((row) => row.kind === "upscale")).toBe(true);
    s.db.close();
  }, 60_000);

  it("finishing the approved draft upscales it and never calls the final model", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const finalPick = resolveRole(roles, "videoFinal");
    const upPick = resolveRole(roles, "upscale");
    const replicate = createFakeProvider({ kind: "replicate" });
    const captured: Array<{ model?: string; input: Record<string, unknown> }> = [];
    const wrap = <T extends typeof replicate>(client: T) => ({
      ...client,
      submit: async (body: Parameters<typeof replicate.submit>[0], signal?: AbortSignal) => {
        captured.push({ model: body.model, input: body.input ?? {} });
        return client.submit(body, signal);
      },
    });
    const handler = createVideoHandler(() => ({
      sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(),
      repository: s.repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256,
      clientFor: (opts) => ({ client: wrap(replicate), pick: opts.role === "upscale" ? upPick : finalPick }),
    }));
    // A real draft clip in the artifact store, smaller than the upscaler's output.
    const draftPath = join(dataDir, "draft.mp4");
    const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "color=c=gray:s=96x54:d=1:r=24", "-pix_fmt", "yuv420p", draftPath], { encoding: "utf8" });
    expect(made.status, made.stderr).toBe(0);
    const draft = await s.getArtifacts().put(new Uint8Array(readFileSync(draftPath)), { kind: "video", contentType: "video/mp4", inputs: { n: 1 }, jobId: "job_draft", projectId: null, quality: "draft", parents: [] });
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...payloadBase(finalPick.id), durationSec: 4, quality: "final", hdMode: "upscale-draft", resolution: "1080p", draftSha256: draft.sha256 } });
    await s.gates.approve(job.id, "hd", draft.sha256);
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { assetId: string };
    expect(captured.filter((row) => row.model === upPick.id)).toHaveLength(1);
    expect(captured.some((row) => row.model === finalPick.id)).toBe(false);
    const asset = await s.repository.getAsset(result.assetId);
    expect((asset?.width ?? 0) * (asset?.height ?? 0)).toBeGreaterThan(96 * 54);
    const usage = await s.usage.list("local", { jobId: job.id });
    expect(usage.items.map((row) => row.kind)).toEqual(["upscale"]);
    s.db.close();
  }, 60_000);

  it("rejects audio-only provider output", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    const roles = picksForTier("medium");
    s.settings.set("modelRoles", roles);
    const pick = resolveRole(roles, "videoPreview");
    const audioPath = join(dataDir, "audio-only.mp4");
    const made = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=0.5", "-c:a", "aac", "-vn", audioPath],
      { encoding: "utf8" },
    );
    expect(made.status, made.stderr).toBe(0);
    const bytes = readFileSync(audioPath);
    const base = createFakeProvider({ kind: "fal" });
    const client = {
      ...base,
      streamUrl: async () => ({
        contentType: "audio/mp4",
        body: (async function* () {
          yield new Uint8Array(bytes);
        })(),
      }),
    };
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
      clientFor: () => ({ client, pick }),
    }));
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: payloadBase(pick.id) });
    const claimed = await s.jobQueue.claim({ kinds: ["video"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await expect(handler(claimed!, ctx, new AbortController().signal)).rejects.toSatisfy((e) => isRiffError(e, "invalid_input"));
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 5 });
    expect(listed.items[0]?.status).not.toBe("succeeded");
    s.db.close();
  }, 45_000);
});

function payloadBase(model: string) {
  return {
    mode: "text",
    prompt: "walk",
    model,
    durationSec: 4,
    aspectRatio: "16:9",
    resolution: "480p",
    startImageAssetId: null,
    lastImageAssetId: null,
    seed: null,
    generateAudio: false,
    cameraPresetId: null,
    stylePresetId: null,
    references: [],
    quality: "draft",
    shotId: null,
    projectId: null,
    thenShotId: null,
    reshoot: null,
    motionGuide: null,
    draftSha256: null,
  };
}
