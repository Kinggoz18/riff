import type { ProviderClient } from "@riff/core";
import { probeMedia } from "../../ffmpeg/poster.js";
import { createReadStream } from "node:fs";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { normalizeOpenApi, picksForTier, RECAST_VOCALS_LINE, resolveRole, type OpenApiSchema } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../../hash.js";
import { openLocal } from "../../runtime.js";
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { writeObjectFile } from "../../ffmpeg/files.js";
import { enqueueRecastJob, saveSourceClip } from "../../jobs/recast-api.js";
import { createRecastHandler } from "./recast.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";
import segmentSchema from "../../../../core/src/provider/fixtures/fal/public/fal-ai__sam-3__video.json";
import depthSchema from "../../../../core/src/provider/fixtures/fal/public/fal-ai__depth-anything-video.json";
import stemSchema from "../../../../core/src/provider/fixtures/fal/public/fal-ai__demucs.json";
import { setFaceDetectorForTests } from "../../recast/track.js";

let trackedSubject = false;
vi.mock("../../person-track/tracks.js", () => ({ trackPersons: async ({ path, directory, sourceHash }: { path: string; directory: string; sourceHash: string }) => {
  const durationSec = (await probeMedia(path)).durationSec ?? 0;
  const analysis = { version: 1, durationSec, sampleFps: 8, modelHash: "fixture", persons: trackedSubject ? [{ id: "P1", embeddings: [], visibleSec: durationSec, firstClearX: 0.5, clearFaceArea: 0, observations: Array.from({ length: Math.ceil(durationSec * 8) }, (_, i) => ({ tSec: i / 8, box: [0.1, 0.1, 0.9, 0.9], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0, presence: "observed", kind: "instance" })) }] : [] };
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(directory, "persons.json"), JSON.stringify({ ...analysis, sourceHash }));
  return analysis;
} }));
vi.mock("../../face-track/detector.js", () => ({ RECAST_LANDMARKER: {}, RECAST_SOURCE_LANDMARKER: {}, loadLandmarker: async () => ({ detect: async () => [], close: async () => {} }) }));
vi.mock("../../person-track/vision.js", () => ({ faceBox: () => [0.1, 0.1, 0.3, 0.3], openPersonVision: async () => ({ embed: async () => [], close: async () => {} }) }));
const dirs: string[] = [];
beforeEach(() => setFaceDetectorForTests(async () => []));
afterEach(async () => {
  trackedSubject = false;
  setFaceDetectorForTests(null);
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-recast-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

function makeClip(path: string, { sound = true }: { sound?: boolean } = {}): void {
  const r = spawnSync(
    resolveFfmpeg(),
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=3.2:size=1280x720:rate=30",
      ...(sound ? ["-f", "lavfi", "-i", "sine=frequency=440:duration=3.2"] : ["-an"]),
      "-pix_fmt",
      "yuv420p",
      ...(sound ? ["-shortest"] : []),
      path,
    ],
    { encoding: "utf8" },
  );
  expect(r.status).toBe(0);
}

async function* fromFile(path: string): AsyncIterable<Uint8Array> {
  const stream = createReadStream(path);
  for await (const chunk of stream) {
    yield chunk instanceof Uint8Array ? chunk : Uint8Array.from(chunk);
  }
}

function handlerFor(s: ReturnType<typeof openLocal>, dataDir: string, captured?: Array<Record<string, unknown>>, publicSchemas = false) {
  const schemas: Record<string, OpenApiSchema> = {};
  if (publicSchemas) for (const [role, fixture] of Object.entries({ segment: segmentSchema, depth: depthSchema, stemSplit: stemSchema })) {
    const pick = resolveRole(s.settings.getModelRoles(), role as "videoPreview");
    schemas[pick.id] = normalizeOpenApi(fixture as unknown as OpenApiSchema);
  }
  const fakes = {
    fal: createFakeProvider({ kind: "fal", schemas }),
    replicate: createFakeProvider({ kind: "replicate", schemas }),
  };
  return createRecastHandler(() => ({
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    storage: s.getStorage(),
    artifacts: s.getArtifacts(),
    repository: s.repository,
    usage: s.usage,
    ledger: s.ledger,
    log: s.log,
    gates: s.gates,
    dataDir,
    clock: { now: () => Date.now() },
    hash: nodeSha256,
    sleep: async () => undefined,
    clientFor: ({ role, roles }) => {
      const pick = resolveRole(roles, role);
      const client = (fakes as Record<string, ProviderClient>)[pick.provider]!;
      return {
        pick,
        client: {
          ...client,
          submit: async (body, signal) => {
            captured?.push({ role, ...(body.input ?? {}) });
            return client.submit(body, signal);
          },
          // Recorded depth is one second; this fixture's guide must retain its 3.2s source clock.
          streamUrl: role === "depth" ? async () => ({ contentType: "video/mp4", body: fromFile(join(dataDir, "source.mp4")) }) : client.streamUrl,
        },
      };
    },
  }));
}

describe("recast handler", () => {
  it.each([
    { mode: "transfer", motionGuide: "fast", sourceOnly: false },
    { mode: "swap", motionGuide: "fast", sourceOnly: false },
    { mode: "restyle", motionGuide: "fast", sourceOnly: false },
    { mode: "transfer", motionGuide: "advanced-face", sourceOnly: false },
    { mode: "transfer", motionGuide: "advanced", sourceOnly: true },
    { mode: "swap", motionGuide: "advanced", sourceOnly: true },
  ] as const)("$mode / $motionGuide uses the visual route and keeps audio", async ({ mode, motionGuide, sourceOnly }) => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    const faceId = "ast_01RECASTFACE0000000000000";
    await s.getStorage().put(`assets/local/${faceId.toLowerCase()}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
      contentType: "image/png",
    });
    await s.repository.saveAsset({
      id: faceId,
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: `assets/local/${faceId.toLowerCase()}/original.png`,
      contentType: "image/png",
      bytes: 3,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: new Date().toISOString(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000000",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [faceId],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    if (sourceOnly) {
      setFaceDetectorForTests(async () => [{ x: 0.5, y: 0.5 }]);
      s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "fal:bytedance/seedance-2.0/fast/reference-to-video" });
    }
    const handler = handlerFor(s, dataDir);
    const job = await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000000" }, role: "identity", strength: 1 }],
        mode,
        motionGuide,
        replaceRole: mode === "swap" ? "character" : null,
        keepAnyway: true,
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    expect(claimed?.id).toBe(job.id);
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as {
      preparedSha256: string | null;
      originalAudioSha256: string | null;
      vocalsSha256: string | null;
      needsYou: boolean;
      draftSha256: string | null;
      assetId: string | null;
    };
    if (sourceOnly) {
      const checkpoint = (await s.jobQueue.get(job.id))?.checkpoint as { faceModel: string; faceNote: string };
      expect(checkpoint.faceModel).toBe("kwaivgi/kling-v3-omni-video");
      expect(checkpoint.faceNote).toBe("Recast uses Kling Omni.");
    }
    expect(result.needsYou).toBe(false);
    expect(result.draftSha256).toBeTruthy();
    expect(result.assetId).toBeTruthy();
    expect(result.preparedSha256).toBeTruthy();
    expect(result.originalAudioSha256).toBeTruthy();
    expect(result.vocalsSha256).toBeTruthy();
    expect(result.vocalsSha256).not.toBe(result.originalAudioSha256);
    // A source with a voice tells the model to lip-sync to it (the Fast draft returns the words it sent).
    if (motionGuide === "fast") expect((result as { prompt?: string }).prompt).toContain(RECAST_VOCALS_LINE);
    const original = await s.getArtifacts().get(result.originalAudioSha256!);
    const vocals = await s.getArtifacts().get(result.vocalsSha256!);
    expect(original?.kind).toBe("audio");
    expect(vocals?.kind).toBe("audio");
    expect(original?.inputs).toMatchObject({ mix: "original" });
    const usage = await s.usage.list("local", { jobId: job.id });
    expect(usage.items.length).toBeGreaterThan(0);
    const visualCalls = usage.items.filter((row) => row.kind !== "stem");
    expect(visualCalls.length).toBeGreaterThan(0);
    for (const row of visualCalls) expect(row.providerJobId).toContain("fake:visual:");
    const prepared = await s.getArtifacts().get(result.preparedSha256!);
    expect(prepared?.kind).toBe("video");
    s.db.close();
  }, 120_000);

  it.each(["voice", "full"] as const)("a source without sound recasts with %s audio, splits nothing and stays silent", async (audioExport) => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip, { sound: false });
    expect((await probeMedia(clip)).hasAudio).toBe(false);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    expect(saved.hasAudio).toBe(false);
    await s.repository.saveReference({
      id: "ref_01RECAST00000000000000000A",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const references = [{ source: { type: "reference" as const, id: "ref_01RECAST00000000000000000A" }, role: "identity" as const, strength: 1 }];
    const handler = handlerFor(s, dataDir);
    const run = async () => {
      const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
      const ctx = {
        queue: s.jobQueue,
        heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
          s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
      };
      const result = (await handler(claimed!, ctx, new AbortController().signal)) as {
        needsYou: boolean;
        draftSha256: string | null;
        finalSha256?: string | null;
        guideSha256: string | null;
        originalAudioSha256: string | null;
        vocalsSha256: string | null;
        assetId: string | null;
      };
      return { id: claimed!.id, result };
    };
    const sound = async (key: string) => {
      const path = join(dataDir, "tmp", `probe-${randomBytes(4).toString("hex")}.mp4`);
      await writeObjectFile(s.getStorage(), key, path);
      return probeMedia(path);
    };

    await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: saved.assetId, references, motionGuide: "fast", audioExport }, queue: s.jobQueue, hash: nodeSha256 });
    const draft = await run();
    expect(draft.result.needsYou).toBe(false);
    expect(draft.result.draftSha256).toBeTruthy();
    expect(draft.result.originalAudioSha256).toBeNull();
    expect(draft.result.vocalsSha256).toBeNull();
    // No vocals are sent, so the model is never told to lip-sync to them.
    expect((draft.result as { prompt?: string }).prompt).not.toContain("embedded vocals");
    expect((draft.result as { prompt?: string }).prompt).toContain("Add no speech or music.");
    const usage = await s.usage.list("local", { jobId: draft.id });
    expect(usage.items.filter((row) => row.kind === "stem")).toEqual([]);
    const guide = await s.getArtifacts().get(draft.result.guideSha256!);
    const guideProbe = await sound(guide!.storageKey);
    expect(guideProbe.hasAudio).toBe(false);
    expect(guideProbe.width).toBeTruthy();
    const draftAsset = await s.repository.getAsset(draft.result.assetId!);
    expect((await sound(draftAsset!.storageKey)).hasAudio).toBe(false);

    await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: saved.assetId, references, quality: "export", draftSha256: draft.result.draftSha256!, audioExport }, queue: s.jobQueue, hash: nodeSha256 });
    const exported = await run();
    expect(exported.result.finalSha256).toBeTruthy();
    const exportAsset = await s.repository.getAsset(exported.result.assetId!);
    expect((await sound(exportAsset!.storageKey)).hasAudio).toBe(false);
    s.db.close();
  }, 120_000);

  it("Fast continues to a draft when faces are missing", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    s.settings.set("recast", { motionGuide: "fast", autoRetry: true });
    s.settings.set("budget", { perJobCalls: 8, perProjectCalls: 40, perJobRetries: 1, perProjectRetries: 12 });
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000001",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000001" }, role: "identity", strength: 1 }],
        motionGuide: "fast",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as {
      needsYou: boolean;
      failFrame: { timecode: string; thumbSha256: string | null } | null;
      fixes: string[];
      draftSha256: string | null;
    };
    expect(result.needsYou).toBe(false);
    expect(result.failFrame).toBeNull();
    expect(result.fixes).toEqual([]);
    expect(result.draftSha256).toBeTruthy();
    const stored = await s.jobQueue.get(claimed!.id);
    const stages = (stored?.checkpoint as { stages?: Array<{ name: string; attempt: number; state: string }> } | null)?.stages;
    const check = stages?.find((row) => row.name === "mask-check");
    expect(check?.attempt).toBe(1);
    expect(check?.state).toBe("done");
    expect(await s.ledger.openCount({ jobId: claimed!.id, kind: "retry" })).toBe(0);
    s.db.close();
  }, 120_000);

  it("stores a depth artifact on Advanced", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000002",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000002" }, role: "identity", strength: 1 }],
        motionGuide: "advanced",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    const stored = await s.jobQueue.get(claimed!.id);
    const stages = (stored?.checkpoint as { stages?: Array<{ name: string; artifacts: string[] }> } | null)?.stages;
    const depth = stages?.find((row) => row.name === "depth");
    expect(depth?.artifacts[0]).toBeTruthy();
    const usage = await s.usage.list("local", { jobId: claimed!.id });
    expect(usage.items.some((row) => row.kind === "depth")).toBe(true);
    s.db.close();
  }, 90_000);

  it("Advanced composite uses the off-center segment mask", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000006",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000006" }, role: "identity", strength: 1 }],
        motionGuide: "advanced",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handler(claimed!, ctx, new AbortController().signal);
    const stored = await s.jobQueue.get(claimed!.id);
    const stages = (stored?.checkpoint as { stages?: Array<{ name: string; artifacts: string[] }> } | null)?.stages;
    const composite = stages?.find((row) => row.name === "composite");
    expect(composite?.artifacts[0]).toBeTruthy();
    const art = await s.getArtifacts().get(composite!.artifacts[0]!);
    const inputs = art?.inputs as { coverage?: number; instances?: number };
    expect(inputs.coverage).toBeGreaterThan(0.2);
    expect(inputs.coverage).toBeLessThan(0.3);
    expect(inputs.instances).toBe(1);
    s.db.close();
  }, 90_000);

  it("Fast with one tracked face does not stop", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    setFaceDetectorForTests(async () => [{ x: 0.18, y: 0.4 }]);
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000007",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    const job = await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000007" }, role: "identity", strength: 1 }],
        motionGuide: "fast",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { needsYou: boolean };
    expect(result.needsYou).toBe(false);
    const stored = await s.jobQueue.get(job.id);
    const stages = (stored?.checkpoint as { stages?: Array<{ name: string; artifacts: string[] }> } | null)?.stages;
    const landmarks = stages?.find((row) => row.name === "landmarks");
    expect(landmarks?.artifacts[0]).toBeTruthy();
    const art = await s.getArtifacts().get(landmarks!.artifacts[0]!);
    expect(art?.kind).toBe("landmarks");
    expect((art?.inputs as { faceCount?: number }).faceCount).toBe(1);
    s.db.close();
  }, 90_000);

  it("Advanced + face writes a mesh from tracked samples", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    setFaceDetectorForTests(async () => [{ x: 0.2, y: 0.35 }]);
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000008",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000008" }, role: "identity", strength: 1 }],
        motionGuide: "advanced-face",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { needsYou: boolean };
    expect(result.needsYou).toBe(false);
    const stored = await s.jobQueue.get(claimed!.id);
    const stages = (stored?.checkpoint as { stages?: Array<{ name: string; artifacts: string[] }> } | null)?.stages;
    const mesh = stages?.find((row) => row.name === "mesh");
    expect(mesh?.artifacts[0]).toBeTruthy();
    const art = await s.getArtifacts().get(mesh!.artifacts[0]!);
    expect(art?.kind).toBe("mesh");
    s.db.close();
  }, 120_000);

  it("Describe only sees masked frames", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000003",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000003" }, role: "identity", strength: 1 }],
        motionGuide: "fast",
        keepAnyway: true,
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const recast = (await handler(claimed!, ctx, new AbortController().signal)) as { resolution?: string };
    const stored = await s.jobQueue.get(claimed!.id);
    const stages = (stored?.checkpoint as { stages?: Array<{ name: string; artifacts: string[] }> } | null)?.stages;
    const describe = stages?.find((row) => row.name === "describe");
    expect(describe?.artifacts[0]).toBeTruthy();
    const scene = await s.getArtifacts().get(describe!.artifacts[0]!);
    const frames = (scene?.inputs as { frames?: string[]; unmaskedPerson?: boolean }).frames ?? [];
    expect(frames.length).toBeGreaterThan(0);
    expect(frames.every((name) => name.startsWith("masked-"))).toBe(true);
    expect((scene?.inputs as { unmaskedPerson?: boolean }).unmaskedPerson).toBe(false);
    expect((stored?.checkpoint as { videoPieces?: { joinedSha?: string } })?.videoPieces?.joinedSha).toBeTruthy();
    expect(recast.resolution).toBe("720p");
    s.db.close();
  }, 90_000);

  it.each(["transfer", "swap", "restyle"].flatMap(mode => ["fast", "advanced-face"].map(motionGuide => ({ mode, motionGuide }))))(
    "$mode / $motionGuide request JSON matches public schemas", async ({ mode, motionGuide }) => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    const faceId = "ast_01RECASTFACE0000000000009";
    await s.getStorage().put(`assets/local/${faceId.toLowerCase()}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
      contentType: "image/png",
    });
    await s.repository.saveAsset({
      id: faceId,
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: `assets/local/${faceId.toLowerCase()}/original.png`,
      contentType: "image/png",
      bytes: 3,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: new Date().toISOString(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000009",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "a paper boat skipper",
      assetIds: [faceId],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const captured: Array<Record<string, unknown>> = [];
    const handler = handlerFor(s, dataDir, captured, true);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000009" }, role: "identity", strength: 1 }],
        mode,
        prompt: "Warm evening light with a blue painted backdrop.",
        motionGuide,
        replaceRole: mode === "swap" ? "character" : null,
        keepAnyway: true,
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const recast = (await handler(claimed!, ctx, new AbortController().signal)) as { generationId: string | null };
    const preview = captured.find((row) => row.role === "videoPreview");
    expect(preview).toBeTruthy();
    expect(String(preview?.prompt)).toContain("Warm evening light with a blue painted backdrop.");
    expect(String(preview?.prompt)).toContain(mode === "transfer" ? "Replace only mapped subjects from their stills." : mode === "swap" ? "Replace only mapped characters" : "Use stills for style only.");
    expect(preview).toEqual({
      role: "videoPreview", prompt: expect.any(String), duration: 4, mode: "standard", aspect_ratio: "16:9", image_weights: [1], generate_audio: false, video_reference_type: "base", keep_original_sound: false, seed: expect.any(Number),
      reference_video: expect.stringMatching(/guide\.mp4/),
      reference_images: [expect.stringContaining(faceId)],
    });
    expect(JSON.stringify(preview)).not.toMatch(/source\.mp4|prepared\.mp4|vocals-pitched/);
    expect(String(preview?.prompt)).toMatch(/depth-mesh, motion only|depth, motion only/);
    expect(captured.find(row => row.role === "stemSplit")).toEqual({ role: "stemSplit", audio_url: "https://files.example/fake/assets/original", stems: ["vocals"] });
    expect(captured.find(row => row.role === "depth")).toEqual({ role: "depth", video_url: expect.stringMatching(/depth-in\.mp4/) });
    if (motionGuide === "advanced-face") {
      expect(captured.find(row => row.role === "segment")).toEqual({ role: "segment", video_url: expect.stringMatching(/segment-in\.mp4/), prompt: "object", apply_mask: false });
    }
    expect(recast.generationId).toBeTruthy();
    const gen = await s.repository.getGeneration(recast.generationId!);
    expect(gen?.model).toMatch(/kwaivgi\/kling-v3-omni-video/);
    expect(gen?.model).not.toMatch(/Keep the motion|Rebuild the cast|paper boat/);
    expect(gen?.params).toMatchObject({ resolution: "720p", quality: "draft" });
    s.db.close();
  }, 90_000);

  it("refuses HD when the draft hash changed", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000004",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await expect(
      enqueueRecastJob({
        ownerId: "local",
        body: {
          sourceAssetId: saved.assetId,
          references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000004" }, role: "identity", strength: 1 }],
          quality: "final",
          draftSha256: "deadbeef",
        },
        queue: s.jobQueue,
        hash: nodeSha256,
        gates: s.gates,
      }),
    ).rejects.toThrow(/draft/i);
    s.db.close();
  }, 30_000);

  it("HD reuses the draft guide fingerprint and does not send the source", async () => {
    trackedSubject = true;
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    const faceId = "ast_01RECASTFACE0000000000012";
    await s.getStorage().put(`assets/local/${faceId.toLowerCase()}/original.png`, (async function* () { yield new Uint8Array([1, 2, 3]); })(), {
      contentType: "image/png",
    });
    await s.repository.saveAsset({
      id: faceId,
      ownerId: "local",
      kind: "image",
      source: "upload",
      storageKey: `assets/local/${faceId.toLowerCase()}/original.png`,
      contentType: "image/png",
      bytes: 3,
      width: null,
      height: null,
      durationSec: null,
      posterKey: null,
      createdAt: new Date().toISOString(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000012",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [faceId],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const captured: Array<Record<string, unknown>> = [];
    const handler = handlerFor(s, dataDir, captured, true);
    const draftJob = await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000012" }, role: "identity", strength: 1 }],
        motionGuide: "fast",
        keepAnyway: true,
      },
      queue: s.jobQueue,
      hash: nodeSha256,
      gates: s.gates,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      storage: s.getStorage(),
      dataDir,
    });
    const draftClaim = await s.jobQueue.claim({ kinds: ["recast"] });
    expect(draftClaim?.id).toBe(draftJob.id);
    const draftCtx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(draftClaim!.id, draftClaim!.claimToken, update),
    };
    const draftResult = (await handler(draftClaim!, draftCtx, new AbortController().signal)) as {
      draftSha256: string;
      guideSha256: string;
      guideFingerprint: string;
      needsYou: boolean;
    };
    expect(draftResult.needsYou).toBe(false);
    await s.jobQueue.complete(draftClaim!.id, draftClaim!.claimToken, draftResult);
    const hdJob = await enqueueRecastJob({
      ownerId: "local",
      body: { quality: "final", draftSha256: draftResult.draftSha256, sourceAssetId: saved.assetId },
      queue: s.jobQueue,
      hash: nodeSha256,
      gates: s.gates,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      storage: s.getStorage(),
      dataDir,
    });
    const hdClaim = await s.jobQueue.claim({ kinds: ["recast"] });
    expect(hdClaim?.id).toBe(hdJob.id);
    const hdCtx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(hdClaim!.id, hdClaim!.claimToken, update),
    };
    const hdResult = (await handler(hdClaim!, hdCtx, new AbortController().signal)) as {
      finalSha256: string | null;
      guideSha256: string | null;
      guideFingerprint: string | null;
    };
    expect(hdResult.finalSha256).toBeTruthy();
    expect(hdResult.guideSha256).toBe(draftResult.guideSha256);
    expect(hdResult.guideFingerprint).toBe(draftResult.guideFingerprint);
    const finals = captured.filter((row) => row.role === "videoFinal");
    expect(finals.length).toBeGreaterThan(0);
    expect(JSON.stringify(finals)).toMatch(/guide\.mp4/);
    expect(JSON.stringify(finals)).not.toMatch(/source\.mp4|prepared\.mp4|vocals-pitched|original\.m4a/);
    s.db.close();
  }, 180_000);

  it("export muxes original voice and drops generated audio", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000005",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const silent = join(dataDir, "silent.mp4");
    const r = spawnSync(
      resolveFfmpeg(),
      ["-y", "-f", "lavfi", "-i", "testsrc=duration=3.2:size=320x240:rate=24", "-an", "-pix_fmt", "yuv420p", silent],
      { encoding: "utf8" },
    );
    expect(r.status).toBe(0);
    const { readFile } = await import("node:fs/promises");
    const bytes = await readFile(silent);
    const art = await s.getArtifacts().put(bytes, {
      kind: "video",
      contentType: "video/mp4",
      inputs: { silent: true },
    });
    const handler = handlerFor(s, dataDir);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000005" }, role: "identity", strength: 1 }],
        quality: "export",
        draftSha256: art.sha256,
        audioExport: "voice",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as {
      finalSha256: string;
      assetId: string | null;
      generationId: string | null;
    };
    expect(result.finalSha256).toBeTruthy();
    expect(result.assetId).toBeTruthy();
    expect(result.generationId).toBeTruthy();
    const asset = await s.repository.getAsset(result.assetId!);
    expect(asset?.kind).toBe("video");
    expect(asset?.source).toBe("generated");
    const outPath = join(dataDir, "exported.mp4");
    const { writeObjectFile } = await import("../../ffmpeg/files.js");
    await writeObjectFile(s.getStorage(), asset!.storageKey, outPath);
    const { probeMedia } = await import("../../ffmpeg/poster.js");
    const probe = await probeMedia(outPath);
    expect(probe.hasAudio).toBe(true);
    s.db.close();
  }, 60_000);

  it("voice-only output excludes music and export is a Library asset", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeMixedClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000010",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    const job = await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000010" }, role: "identity", strength: 1 }],
        motionGuide: "fast",
        keepAnyway: true,
        audioExport: "voice",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const draft = (await handler(claimed!, ctx, new AbortController().signal)) as {
      assetId: string | null;
      draftSha256: string | null;
      needsYou: boolean;
    };
    expect(draft.needsYou).toBe(false);
    expect(draft.assetId).toBeTruthy();
    const { writeObjectFile } = await import("../../ffmpeg/files.js");
    const voicePath = join(dataDir, "voice.mp4");
    const voiceAsset = await s.repository.getAsset(draft.assetId!);
    await writeObjectFile(s.getStorage(), voiceAsset!.storageKey, voicePath);
    expect(meanVolume(voicePath, "highpass=f=1500")).toBeGreaterThan(meanVolume(voicePath, "lowpass=f=400") + 6);

    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000010" }, role: "identity", strength: 1 }],
        quality: "export",
        draftSha256: draft.draftSha256,
        audioExport: "voice",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const exportClaim = await s.jobQueue.claim({ kinds: ["recast"] });
    const exported = (await handler(exportClaim!, {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(exportClaim!.id, exportClaim!.claimToken, update),
    }, new AbortController().signal)) as { assetId: string | null };
    expect(exported.assetId).toBeTruthy();
    expect(exported.assetId).not.toBe(draft.assetId);
    const exportAsset = await s.repository.getAsset(exported.assetId!);
    expect(exportAsset?.kind).toBe("video");
    expect(job.id).toBeTruthy();
    s.db.close();
  }, 180_000);

  it("full mix retains music", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    s.secrets.set("fal", Buffer.from("fake-token"));
    s.secrets.set("replicate", Buffer.from("fake-token"));
    s.settings.set("modelRoles", picksForTier("medium"));
    const clip = join(dataDir, "source.mp4");
    makeMixedClip(clip);
    const { size } = await import("node:fs/promises").then((fs) => fs.stat(clip));
    const saved = await saveSourceClip({
      ownerId: "local",
      file: { type: "video/mp4", size, stream: () => fromFile(clip) },
      repository: s.repository,
      storage: s.getStorage(),
    });
    await s.repository.saveReference({
      id: "ref_01RECAST000000000000000011",
      ownerId: "local",
      kind: "character",
      name: "Lead",
      notes: "",
      assetIds: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    const handler = handlerFor(s, dataDir);
    await enqueueRecastJob({
      ownerId: "local",
      body: {
        sourceAssetId: saved.assetId,
        references: [{ source: { type: "reference", id: "ref_01RECAST000000000000000011" }, role: "identity", strength: 1 }],
        motionGuide: "fast",
        keepAnyway: true,
        audioExport: "full",
      },
      queue: s.jobQueue,
      hash: nodeSha256,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["recast"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { assetId: string | null; needsYou: boolean };
    expect(result.needsYou).toBe(false);
    const { writeObjectFile } = await import("../../ffmpeg/files.js");
    const fullPath = join(dataDir, "full.mp4");
    const asset = await s.repository.getAsset(result.assetId!);
    await writeObjectFile(s.getStorage(), asset!.storageKey, fullPath);
    expect(meanVolume(fullPath, "lowpass=f=400")).toBeGreaterThan(-40);
    expect(meanVolume(fullPath, "highpass=f=1500")).toBeGreaterThan(-40);
    s.db.close();
  }, 120_000);
});

function makeMixedClip(path: string): void {
  const r = spawnSync(
    resolveFfmpeg(),
    [
      "-y",
      "-f",
      "lavfi",
      "-i",
      "testsrc=duration=3.2:size=1280x720:rate=24",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=220:duration=3.2",
      "-f",
      "lavfi",
      "-i",
      "sine=frequency=2000:duration=3.2",
      "-filter_complex",
      "[1:a][2:a]amix=inputs=2:duration=shortest[a]",
      "-map",
      "0:v",
      "-map",
      "[a]",
      "-pix_fmt",
      "yuv420p",
      "-shortest",
      path,
    ],
    { encoding: "utf8" },
  );
  expect(r.status, r.stderr).toBe(0);
}

function meanVolume(path: string, filter: string): number {
  const r = spawnSync(resolveFfmpeg(), ["-y", "-i", path, "-af", `${filter},volumedetect`, "-f", "null", "-"], { encoding: "utf8" });
  const m = /mean_volume:\s*([-.\d]+)/.exec(`${r.stdout}\n${r.stderr}`);
  return m ? Number(m[1]) : -91;
}
