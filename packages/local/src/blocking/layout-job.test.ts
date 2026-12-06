import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cameraPathForPreset, picksForTier, type SceneSpec, type VideoPayload } from "@riff/core";
import { fakeStillBytes, createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../hash.js";
import { enqueueVideoJob } from "../jobs/video-api.js";
import { openLocal } from "../runtime.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createVideoHandler } from "../worker/handlers/video.js";

vi.setConfig({ testTimeout: 120_000 });

const dirs: string[] = [];
afterEach(() => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-layout-job-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

const scene = (): SceneSpec => ({
  version: 1, aspect: "16:9", fps: 24, durationSec: 1,
  subjects: [{ id: "alex", label: "Alex", shape: "capsule", size: [0.5, 1.8, 0.5], color: "#ff3366", keys: [{ t: 0, pos: [-2, 0.9, 0], yaw: 0 }, { t: 1, pos: [2, 0.9, 0], yaw: 0 }] }],
  camera: cameraPathForPreset("push-in", { durationSec: 1, focus: [0, 1, 0], distance: 8, height: 1.6, lens: 35, seed: 1 })!,
  cuts: [], notes: "Alex crosses the street.",
});

const H3_3D = "minimax/h3-max/3d-to-video";

async function setup(opts: { keys?: Array<"fal" | "replicate"> } = {}) {
  const dataDir = tmp();
  const s = openLocal({ dataDir, start: false });
  for (const kind of opts.keys ?? ["fal", "replicate"]) s.secrets.set(kind, Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  const common = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, gates: s.gates, hash: nodeSha256 };
  const base = createFakeProvider({ kind: "fal" });
  const submitted: Array<Record<string, unknown>> = [];
  const client = { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { submitted.push(body.input as Record<string, unknown>); return base.submit(body, signal); } };
  const pick = { provider: "fal" as const, id: H3_3D, version: null };
  const handler = createVideoHandler(() => ({
    sleep: async () => undefined, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(),
    repository: s.repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256,
    clientFor: () => ({ client, pick }),
  }));
  const run = async () => {
    // A long lease: drawing a layout clip on a loaded machine (the whole suite in parallel) can outlast the default minute.
    const claimed = await s.jobQueue.claim({ kinds: ["video"], leaseMs: 300_000 });
    const ctx = { queue: s.jobQueue, heartbeat: (u?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, u) };
    const result = await handler(claimed!, ctx, new AbortController().signal);
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, result as never);
    return { claimed: claimed!, result: result as { assetId: string; artifactSha256: string; generationId: string } };
  };
  const frameVideos = async () => (await s.repository.listAssets("local", { kind: "video", source: "frame" }, { limit: 50 })).items;
  return { s, common, run, submitted, frameVideos };
}

describe("blocked shot: enqueue", () => {
  it("routes to a layout model, freezes the scene and takes length and shape from it", async () => {
    const { s, common } = await setup();
    const job = await enqueueVideoJob({ ...common, body: { prompt: "Alex crosses the street", groupId: "g1", layout: { sceneSpec: scene(), presetId: "push-in" }, cameraPresetId: "push-in", durationSec: 9, aspectRatio: "9:16" } });
    const p = job.payload as VideoPayload;
    expect(p.model).toContain(H3_3D);
    expect(p.routed?.rule).toBe(8);
    expect(p.layout?.sceneSpec.subjects[0]?.label).toBe("Alex");
    expect(p.layout?.assetId).toBeNull();
    expect(p.layout?.presetId).toBe("push-in");
    expect(p.durationSec).toBe(1);
    expect(p.aspectRatio).toBe("16:9");
    // The move is in the clip, not in the words.
    expect(p.cameraPresetId).toBeNull();
    expect(p.prompt).not.toMatch(/slow push in/i);
    expect(p.prompt.startsWith("Alex crosses the street")).toBe(true);
    expect(p.prompt).toMatch(/supplies only the camera, blocking, relative positions, timing and occlusion/);
    expect(p.compile?.profileId).toBe("minimax-3d");
    s.db.close();
  });

  it("makes a starting scene from the shot settings when none is given", async () => {
    const { s, common } = await setup();
    const job = await enqueueVideoJob({ ...common, body: { prompt: "A courier waits", groupId: "g2", layout: {}, durationSec: 5, aspectRatio: "9:16", cameraPresetId: "orbit-left", spec: { subjects: [{ label: "Courier", action: "waits" }], shotType: "medium", camera: { motion: "orbit left", presetId: "orbit-left" } } } });
    const p = job.payload as VideoPayload;
    expect(p.layout?.sceneSpec.subjects.map((x) => x.label)).toEqual(["Courier"]);
    expect(p.layout?.sceneSpec.aspect).toBe("9:16");
    expect(p.layout?.sceneSpec.camera.keys.length).toBeGreaterThan(2);
    s.db.close();
  });

  it("the same request is one job, and a different scene is another", async () => {
    const { s, common } = await setup();
    const body = { prompt: "Alex crosses the street", groupId: "g3", layout: { sceneSpec: scene() } };
    const a = await enqueueVideoJob({ ...common, body });
    const b = await enqueueVideoJob({ ...common, body: { ...body, newTake: false } }).catch((e) => e);
    expect(b instanceof Error ? true : b.id === a.id).toBe(true);
    const other = scene(); other.durationSec = 2; other.subjects[0]!.keys[1]!.t = 2;
    const c = await enqueueVideoJob({ ...common, body: { ...body, layout: { sceneSpec: other } } });
    expect(c.id).not.toBe(a.id);
    s.db.close();
  });

  it("draws people the way the scene's Stand-ins choice says, as a separate job from the same scene drawn another way", async () => {
    const { s, common } = await setup();
    const body = { prompt: "Alex crosses the street", groupId: "g11" };
    const auto = await enqueueVideoJob({ ...common, body: { ...body, layout: { sceneSpec: scene() } } });
    const pin = await enqueueVideoJob({ ...common, body: { ...body, layout: { sceneSpec: { ...scene(), standIn: "pin" } } } });
    const figure = await enqueueVideoJob({ ...common, body: { ...body, layout: { sceneSpec: { ...scene(), standIn: "figure" } } } });
    const layoutOf = (j: { payload: unknown }) => (j.payload as VideoPayload).layout!;
    // Auto follows the model's playbook (figures today); a choice is drawn as chosen and frozen with the scene.
    expect(layoutOf(auto).standIn).toBeUndefined();
    expect(layoutOf(pin).standIn).toBe("pin");
    expect(layoutOf(pin).sceneSpec.standIn).toBe("pin");
    expect(layoutOf(figure).standIn).toBeUndefined();
    expect(new Set([auto.id, pin.id, figure.id]).size).toBe(3);
    expect(new Set([layoutOf(auto).specHash, layoutOf(pin).specHash]).size).toBe(2);
    s.db.close();
  });

  it("an invalid scene is refused with a reason, before anything is queued", async () => {
    const { s, common } = await setup();
    await expect(enqueueVideoJob({ ...common, body: { prompt: "x", groupId: "g4", layout: { sceneSpec: { version: 1 } } } })).rejects.toThrow(/scene is not valid/i);
    s.db.close();
  });

  it("stops before spend when no saved key reaches a layout model", async () => {
    const { s, common } = await setup({ keys: [] });
    await expect(enqueueVideoJob({ ...common, body: { prompt: "Alex crosses", groupId: "g5", layout: { sceneSpec: scene() } } })).rejects.toThrow(/layout clip/i);
    s.db.close();
  });

  it("uses the scene saved on the shot spec, and sizes the clip to the model's guide-video range", async () => {
    const { s, common } = await setup();
    const saved = scene(); saved.durationSec = 4; saved.subjects[0]!.keys[1]!.t = 4;
    const job = await enqueueVideoJob({ ...common, body: { prompt: "Alex crosses", groupId: "g9", layout: {}, spec: { scene: saved, userText: "Alex crosses", durationSec: 4, aspect: "16:9" }, modelOverride: { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" } } });
    const p = job.payload as VideoPayload;
    expect(p.layout?.sceneSpec.subjects[0]?.label).toBe("Alex");
    expect(p.layout?.sceneSpec.durationSec).toBe(4);
    // Kling Omni lists 720 to 2160 pixels for its guide video; the clip is drawn at 720 on the short side, not the default 540.
    expect(p.layout?.shortSide).toBe(720);
    s.db.close();
  });

  it("tells the video model which stand-in is whom", async () => {
    const { s, common } = await setup();
    const job = await enqueueVideoJob({ ...common, body: { prompt: "Alex crosses the street", groupId: "g10", layout: { sceneSpec: scene() } } });
    expect((job.payload as VideoPayload).prompt).toMatch(/Stand-ins: the red capsule is Alex\./);
    expect((job.payload as VideoPayload).compile?.check?.rules).toContain("Do not show grey stand-in shapes or clay material");
    s.db.close();
  });

  it("a shot without blocking is untouched", async () => {
    const { s, common } = await setup();
    const job = await enqueueVideoJob({ ...common, body: { prompt: "A plain shot", groupId: "g6" } });
    expect((job.payload as VideoPayload).layout).toBeUndefined();
    s.db.close();
  });
});

describe("blocked shot: draft then HD", () => {
  it("draws the clip once, sends it as the guide, and Make it HD reuses it without drawing again", async () => {
    const { s, common, run, submitted, frameVideos } = await setup();
    const draft = await enqueueVideoJob({ ...common, body: { prompt: "Alex crosses the street", groupId: "g7", layout: { sceneSpec: scene() } } });
    expect(await frameVideos()).toHaveLength(0);

    const first = await run();
    const clips = await frameVideos();
    expect(clips).toHaveLength(1);
    expect(clips[0]).toMatchObject({ kind: "video", source: "frame", width: 960, height: 540 });
    expect(submitted).toHaveLength(1);
    // The clip is the only required input, and fields this route does not list are not sent.
    expect(typeof submitted[0]!.video_url).toBe("string");
    expect(submitted[0]).not.toHaveProperty("seed");
    expect(submitted[0]).not.toHaveProperty("duration");
    expect(submitted[0]).not.toHaveProperty("aspect_ratio");
    expect(String(submitted[0]!.prompt)).toMatch(/supplies only the camera/);
    const checkpoint = (await s.jobQueue.get(draft.id))!.checkpoint as { layoutAssetId?: string };
    expect(checkpoint.layoutAssetId).toBe(clips[0]!.id);

    const hd = await enqueueVideoJob({ ...common, body: { quality: "final", draftJobId: draft.id, draftSha256: first.result.artifactSha256, groupId: "g7" } });
    const hp = hd.payload as VideoPayload;
    expect(hp.layout?.assetId).toBe(clips[0]!.id);
    expect(hp.layout?.specHash).toBe((draft.payload as VideoPayload).layout?.specHash);
    expect(hp.prompt).toBe((draft.payload as VideoPayload).prompt);

    await run();
    expect(await frameVideos()).toHaveLength(1);
    expect(submitted).toHaveLength(2);
    expect(submitted[1]!.video_url).toBe(submitted[0]!.video_url);
    s.db.close();
  });

  it("a reshoot of the same scene keeps the clip", async () => {
    const { s, common, run, frameVideos } = await setup();
    const draft = await enqueueVideoJob({ ...common, body: { prompt: "Alex crosses the street", groupId: "g8", layout: { sceneSpec: scene() } } });
    const first = await run();
    const again = await enqueueVideoJob({ ...common, body: { prompt: "Alex crosses the street", groupId: "g8", layout: { sceneSpec: scene() }, reshoot: first.result.generationId, newTake: true } });
    expect((again.payload as VideoPayload).layout?.assetId).toBe((await frameVideos())[0]!.id);
    await run();
    expect(await frameVideos()).toHaveLength(1);
    expect(draft.id).not.toBe(again.id);
    s.db.close();
  });
});

describe("blocked shot: combinations", () => {
  it("refuses a start frame, an end frame or a motion clip with a layout, before anything is queued", async () => {
    const { s, common } = await setup();
    await expect(enqueueVideoJob({ ...common, body: { prompt: "x", groupId: "c1", layout: { sceneSpec: scene() }, lastImageAssetId: "ast_none" } })).rejects.toThrow(/can't be combined/);
    s.db.close();
  });
});

import { project as makeProject, shot as makeShot } from "../../../core/src/contracts/repository.contract.js";
import { enqueueRenderScope, enqueueReshootShot, enqueueShotOne, type RenderScope } from "../jobs/plan-api.js";

describe("blocked shot: Planner and Editor", () => {
  async function planned(spec: Record<string, unknown>) {
    const ctx = await setup();
    await ctx.s.repository.saveProject({ ...makeProject("prj_blk", "local") });
    await ctx.s.repository.insertShot(makeShot("sht_blk", "prj_blk", 0, { prompt: "Alex crosses the street", durationSec: 4, spec: spec as never }));
    return ctx;
  }
  const opts = (s: Awaited<ReturnType<typeof setup>>["s"]) => ({ ownerId: "local", groupId: "g_pl", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, storage: s.getStorage(), dataDir: s.dataDir });

  it("renders a blocked Planner shot from the scene saved on it: layout frozen, routed to a layout model, shot length follows the scene", async () => {
    const saved = scene(); saved.durationSec = 4; saved.subjects[0]!.keys[1]!.t = 4;
    const { s } = await planned({ blocking: "manual", scene: saved });
    const job = await enqueueShotOne({ ...opts(s), projectId: "prj_blk" });
    const p = job.payload as VideoPayload;
    expect(p.layout?.sceneSpec.subjects[0]?.label).toBe("Alex");
    expect(p.routed?.rule).toBe(8);
    expect(p.shotId).toBe("sht_blk");
    expect(p.durationSec).toBe(4);
    s.db.close();
  });

  it("a blocked Planner shot never sends a composed picture; its set picture (the empty place) goes beside the layout", async () => {
    const saved = scene(); saved.durationSec = 4; saved.subjects[0]!.keys[1]!.t = 4;
    const { s } = await planned({ blocking: "manual", scene: saved });
    const bytes = fakeStillBytes();
    for (const id of ["ast_composed", "ast_set"]) {
      await s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield bytes; })(), { contentType: "image/png" });
      await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "generated", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    }
    await s.repository.updateShot("sht_blk", { startFrom: "image", startImageAssetId: "ast_composed" });
    const composed = (await enqueueShotOne({ ...opts(s), projectId: "prj_blk" })).payload as VideoPayload;
    expect(composed.startImageAssetId ?? null).toBeNull();
    expect(JSON.stringify(composed.references ?? [])).not.toContain("ast_composed");
    await s.repository.updateShot("sht_blk", { startImageAssetId: "ast_set", spec: { blocking: "manual", scene: saved, setPicture: "ast_set" } as never });
    const set = (await enqueueShotOne({ ...opts(s), projectId: "prj_blk", newTake: true } as never)).payload as VideoPayload;
    expect(set.references?.some((r) => r.role === "scene" && JSON.stringify(r).includes("ast_set"))).toBe(true);
    s.db.close();
  });

  it("an unblocked Planner shot is untouched", async () => {
    const { s } = await planned({});
    const job = await enqueueShotOne({ ...opts(s), projectId: "prj_blk" });
    expect((job.payload as VideoPayload).layout).toBeUndefined();
    s.db.close();
  });

  it("blocking switched on with no scene is refused before anything is queued", async () => {
    const { s } = await planned({ blocking: "model" });
    await expect(enqueueShotOne({ ...opts(s), projectId: "prj_blk" })).rejects.toThrow(/Draft the layout for this shot first/);
    await expect(enqueueReshootShot({ ...opts(s), shotId: "sht_blk" })).rejects.toThrow(/Draft the layout for this shot first/);
    s.db.close();
  });

  it("a reshoot of a blocked shot carries the same layout", async () => {
    const saved = scene(); saved.durationSec = 4; saved.subjects[0]!.keys[1]!.t = 4;
    const { s } = await planned({ blocking: "manual", scene: saved });
    const job = await enqueueReshootShot({ ...opts(s), shotId: "sht_blk" });
    const p = job.payload as VideoPayload;
    expect(p.layout?.specHash).toBeTruthy();
    expect(p.layout?.sceneSpec.durationSec).toBe(4);
    s.db.close();
  });

  it("a remake or a scoped render of a blocked shot goes to the layout model, never the Settings model", async () => {
    const saved = scene(); saved.durationSec = 4; saved.subjects[0]!.keys[1]!.t = 4;
    const { s } = await planned({ blocking: "manual", scene: saved });
    const remake = (await enqueueReshootShot({ ...opts(s), shotId: "sht_blk" })).payload as VideoPayload;
    expect(remake.routed?.rule).toBe(8);
    expect(remake.model).toBe(H3_3D);
    for (const scope of [{ kind: "shots", shotIds: ["sht_blk"] }, { kind: "from", shotId: "sht_blk" }, { kind: "shot", shotId: "sht_blk" }] as RenderScope[]) {
      for (const job of (await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] }, { limit: 20 })).items) await s.jobQueue.cancel(job.id);
      const p = (await enqueueRenderScope({ ...opts(s), projectId: "prj_blk", scope })).payload as VideoPayload;
      expect([scope.kind, p.model, p.routed?.rule]).toEqual([scope.kind, H3_3D, 8]);
    }
    s.db.close();
  });

  it("a blocked shot whose faces the layout model refused stops before spend instead of leaving the layout route", async () => {
    const saved = scene(); saved.durationSec = 4; saved.subjects[0]!.keys[1]!.t = 4;
    const { s, common } = await planned({ blocking: "manual", scene: saved });
    await expect(enqueueVideoJob({ ...common, body: { prompt: "Alex crosses the street", groupId: "g1", layout: { sceneSpec: saved, presetId: null }, rejectedFaceModels: [H3_3D], retry: true } })).rejects.toThrow(/layout model refused the faces/);
    s.db.close();
  });
});

describe("a blocked shot keeps its picture", () => {
  async function withPicture() {
    const ctx = await setup();
    const png = Buffer.from("89504e470d0a1a0a0000000d4948445200000001000000010806000000", "hex");
    for (const id of ["ast_frame", "ast_place"]) {
      await ctx.s.getStorage().put(`assets/local/${id}/original.png`, (async function* () { yield png; })(), { contentType: "image/png" });
      await ctx.s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: `assets/local/${id}/original.png`, contentType: "image/png", bytes: png.byteLength, width: 1, height: 1, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    }
    const saved = scene(); saved.durationSec = 4; saved.subjects[0]!.keys[1]!.t = 4;
    await ctx.s.repository.saveProject({ ...makeProject("prj_pic", "local") });
    await ctx.s.repository.insertShot(makeShot("sht_pic", "prj_pic", 0, { prompt: "Alex crosses the street", durationSec: 4, startFrom: "image", startImageAssetId: "ast_frame", references: [{ source: { type: "asset", id: "ast_place" }, role: "scene", strength: 1 }], spec: { blocking: "manual", scene: saved } as never }));
    return ctx;
  }
  const opts = (s: Awaited<ReturnType<typeof setup>>["s"]) => ({ ownerId: "local", groupId: "g_pic", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, storage: s.getStorage(), dataDir: s.dataDir });

  it("never sends an end picture beside a layout clip", async () => {
    const { s } = await withPicture();
    await s.repository.updateShot("sht_pic", { endImageAssetId: "ast_place" });
    const job = await enqueueShotOne({ ...opts(s), projectId: "prj_pic" });
    expect((job.payload as VideoPayload).layout).toBeDefined();
    expect((job.payload as VideoPayload).lastImageAssetId).toBeNull();
    s.db.close();
  });

  it("sends the place picture beside the layout clip, but not the shot's composed picture (it fights the layout's camera)", async () => {
    const { s } = await withPicture();
    const job = await enqueueShotOne({ ...opts(s), projectId: "prj_pic" });
    const p = job.payload as VideoPayload;
    expect(p.layout).toBeDefined();
    expect(p.startImageAssetId).toBeNull();
    expect(p.mode).toBe("text");
    const ids = p.references.map((use) => use.source.id);
    expect(ids).not.toContain("ast_frame");
    expect(ids).toContain("ast_place");
    s.db.close();
  });
});

describe("several blocked shots in one clip", () => {
  it("draws a run of blocked shots in one place as one clip with cuts, and splits it back at the planned times", async () => {
    const { recipeScene } = await import("@riff/core");
    const ctx = await setup();
    const { s, run } = ctx;
    await s.repository.saveProject({ ...makeProject("prj_multi", "local"), world: { ...makeProject("prj_multi", "local").world, multiShotClips: true } });
    const people = [{ label: "Mia", action: "" }, { label: "Sam", action: "" }];
    await s.repository.insertShot(makeShot("sht_m1", "prj_multi", 0, { prompt: "Mia listens", durationSec: 4, spec: { subjects: people, blocking: "manual", scene: recipeScene("over-shoulder", { who: ["Mia", "Sam"], durationSec: 4 }), setting: "quay" } as never }));
    await s.repository.insertShot(makeShot("sht_m2", "prj_multi", 1, { prompt: "Sam answers", durationSec: 5, cut: "hard", spec: { subjects: people, blocking: "manual", scene: recipeScene("two-shot-push", { who: ["Mia", "Sam"], durationSec: 5 }), setting: "quay" } as never }));
    const job = await enqueueShotOne({ ownerId: "local", groupId: "g_multi", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, storage: s.getStorage(), dataDir: s.dataDir, projectId: "prj_multi" });
    const videos = (await s.jobQueue.list({ ownerId: "local", kind: ["video"] })).items;
    expect(videos).toHaveLength(1);
    const p = job.payload as VideoPayload;
    expect(p.shotGroup).toEqual({ shotIds: ["sht_m1", "sht_m2"], trims: [{ inMs: 0, outMs: 4000 }, { inMs: 4000, outMs: 9000 }] });
    expect(p.layout?.sceneSpec.cuts).toEqual([4]);
    expect(p.durationSec).toBe(9);
    expect(p.prompt).toMatch(/Shot 1 \(0\.0 to 4\.0 s\): .*Shot 2 \(4\.0 to 9\.0 s\)/);
    // The run is routed as it is sent: once, at its joined length, with the later shot marked as made inside it, so the
    // estimate pays for one 9 s clip and not for a 4 s and a 5 s one.
    const routed = [(await s.repository.getShot("sht_m1"))!.spec!.route!, (await s.repository.getShot("sht_m2"))!.spec!.route!];
    expect(routed[0]).toMatchObject({ madeSec: 9, note: expect.stringMatching(/^Made as one 9 s clip with the shots that follow, on /) });
    expect(routed[0]!.joined).toBeUndefined();
    expect(routed[1]).toMatchObject({ madeSec: 0, joined: true, model: routed[0]!.model, note: expect.stringMatching(/^Made in one clip with shot 1, on /) });
    const done = await run();
    const [one, two] = [await s.repository.getShot("sht_m1"), await s.repository.getShot("sht_m2")];
    expect(one!.latestGenerationId).toBe(done.result.generationId);
    expect(two!.latestGenerationId).toBe(done.result.generationId);
    expect([one!.trimInMs, one!.trimOutMs, two!.trimInMs, two!.trimOutMs]).toEqual([0, 4000, 4000, 9000]);
    s.db.close();
  });

  it("is off by default: each blocked shot is its own clip", async () => {
    const { recipeScene } = await import("@riff/core");
    const { s } = await setup();
    await s.repository.saveProject({ ...makeProject("prj_one", "local") });
    const people = [{ label: "Mia", action: "" }, { label: "Sam", action: "" }];
    await s.repository.insertShot(makeShot("sht_o1", "prj_one", 0, { prompt: "Mia listens", durationSec: 4, spec: { subjects: people, blocking: "manual", scene: recipeScene("over-shoulder", { who: ["Mia", "Sam"], durationSec: 4 }) } as never }));
    await s.repository.insertShot(makeShot("sht_o2", "prj_one", 1, { prompt: "Sam answers", durationSec: 5, cut: "hard", spec: { subjects: people, blocking: "manual", scene: recipeScene("two-shot-push", { who: ["Mia", "Sam"], durationSec: 5 }) } as never }));
    await enqueueShotOne({ ownerId: "local", groupId: "g_one", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, storage: s.getStorage(), dataDir: s.dataDir, projectId: "prj_one" });
    const videos = (await s.jobQueue.list({ ownerId: "local", kind: ["video"] })).items;
    expect(videos).toHaveLength(2);
    expect(videos.every((v) => !(v.payload as VideoPayload).shotGroup)).toBe(true);
    s.db.close();
  });
});
