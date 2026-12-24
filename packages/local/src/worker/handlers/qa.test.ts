import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { emptyRecastPayload, emptyVideoPayload, genreCraft, picksForTier, QA_RECAST_SCORE_SYSTEM, QA_SCORE_SYSTEM, recipeScene, resolveRole, styleProfile, type VideoPayload } from "@riff/core";
import { createFakeProvider, fakeStillBytes, imageOnlyVisionSchema } from "@riff/core/testing";
import { nodeSha256 } from "../../hash.js";
import { enqueueQaJob } from "../../jobs/qa-api.js";
import { SqliteQaStore } from "../../qa/store.js";
import { openLocal } from "../../runtime.js";
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";
import { createQaHandler, forgetClipRefusals } from "./qa.js";
import { project as makeProject, shot as makeShot } from "../../../../core/src/contracts/repository.contract.js";

const dirs: string[] = [];
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-qa-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

function writeClip(dir: string, holdSec = 0, lively = false): string {
  const video = join(dir, "seed.mp4");
  const made = spawnSync(
    resolveFfmpeg(),
    ["-y", "-f", "lavfi", "-i", "testsrc=duration=2:size=64x64:rate=25", ...(holdSec > 0 ? ["-vf", `tpad=stop_mode=clone:stop_duration=${holdSec}`] : lively ? ["-vf", "noise=alls=60:allf=t"] : []), "-pix_fmt", "yuv420p", video],
    { encoding: "utf8", timeout: 20_000 },
  );
  expect(made.status, made.stderr).toBe(0);
  return video;
}

/** `vision`: "frames" (the default here) gives the vision model an image-only schema; "clip" keeps its video field. `pictures: false` makes a take with no cast or style pictures. */
async function seed(opts: { dataDir: string; prompt?: string; take?: number; projectId?: string | null; sequenceClip?: VideoPayload["sequenceClip"]; compile?: VideoPayload["compile"]; style?: string; vision?: "frames" | "clip"; pictures?: boolean; layout?: VideoPayload["layout"]; holdSec?: number; /** Every frame far from the last, as in a clip full of movement. */ lively?: boolean; shotId?: string; takeSet?: VideoPayload["takeSet"] }) {
  const s = openLocal({ dataDir: opts.dataDir, start: false });
  s.secrets.set("replicate", Buffer.from("fake-token"));
  const roles = picksForTier("medium");
  s.settings.set("modelRoles", roles);
  const pick = resolveRole(roles, "qaVision");
  const clipPath = writeClip(opts.dataDir, opts.holdSec, opts.lively);
  const clipBytes = readFileSync(clipPath);
  const still = fakeStillBytes();
  await s.getStorage().put(
    "assets/local/ast_clip/original.mp4",
    (async function* () {
      yield clipBytes;
    })(),
    { contentType: "video/mp4" },
  );
  await s.repository.saveAsset({
    id: "ast_clip",
    ownerId: "local",
    kind: "video",
    source: "generated",
    storageKey: "assets/local/ast_clip/original.mp4",
    contentType: "video/mp4",
    bytes: clipBytes.byteLength,
    width: 64,
    height: 64,
    durationSec: 2,
    posterKey: null,
    createdAt: new Date().toISOString(),
  });
  await s.getStorage().put(
    "assets/local/ast_ref/original.png",
    (async function* () {
      yield still;
    })(),
    { contentType: "image/png" },
  );
  await s.repository.saveAsset({
    id: "ast_ref",
    ownerId: "local",
    kind: "image",
    source: "upload",
    storageKey: "assets/local/ast_ref/original.png",
    contentType: "image/png",
    bytes: still.byteLength,
    width: 8,
    height: 8,
    durationSec: null,
    posterKey: null,
    createdAt: new Date().toISOString(),
  });
  await s.repository.saveReference({
    id: "ref_hero",
    ownerId: "local",
    kind: "character",
    name: "Hero",
    notes: "",
    assetIds: ["ast_ref"],
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  });
  const references: VideoPayload["references"] = opts.pictures === false ? [] : [
    { source: { type: "reference", id: "ref_hero" }, role: "identity", strength: 0.8 },
  ];
  await s.repository.saveGeneration({
    id: "gen_shot",
    ownerId: "local",
    kind: "video",
    prompt: opts.prompt ?? "A paper boat on rain-wet asphalt",
    model: pick.id,
    params: { projectId: opts.projectId ?? null },
    references,
    jobId: "job_source",
    outputAssetId: "ast_clip",
    seed: null,
    createdAt: new Date().toISOString(),
  });
  const source = await s.jobQueue.enqueue({
    ownerId: "local",
    kind: "video",
    payload: {
      ...emptyVideoPayload(),
      ...(opts.sequenceClip ? { sequenceClip: opts.sequenceClip } : {}),
      ...(opts.compile ? { compile: opts.compile } : {}),
      ...(opts.style ? { stylePresetId: opts.style } : {}),
      ...(opts.layout ? { layout: opts.layout } : {}),
      ...(opts.takeSet ? { takeSet: opts.takeSet } : {}),
      ...(opts.shotId ? { shotId: opts.shotId } : {}),
      prompt: opts.prompt ?? "A paper boat on rain-wet asphalt",
      model: pick.id,
      references,
      projectId: opts.projectId ?? null,
    },
  });
  const qa = new SqliteQaStore(s.db);
  const base = createFakeProvider({ kind: "replicate", ...(opts.vision === "clip" ? {} : { schemas: { [pick.id]: imageOnlyVisionSchema() } }) });
  return { s, pick, source, qa, base, references };
}

function handlerFor(
  s: ReturnType<typeof openLocal>,
  client: ReturnType<typeof createFakeProvider>,
  pick: ReturnType<typeof resolveRole>,
  qa: SqliteQaStore,
  dataDir: string,
) {
  return createQaHandler(() => ({
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    storage: s.getStorage(),
    repository: s.repository,
    usage: s.usage,
    ledger: s.ledger,
    log: s.log,
    qa,
    dataDir,
    clock: { now: () => Date.now() },
    hash: nodeSha256,
    clientFor: () => ({ client, pick }),
    // The fake provider answers on its own steps; the test does not wait real seconds between looks.
    sleep: async () => undefined,
  }));
}

describe("qa handler", () => {
  it("weak motion alone passes by default and fails with the setting on", async () => {
    for (const gate of [false, true]) {
      const dataDir = tmp();
      const { s, pick, source, qa, base } = await seed({ dataDir, prompt: `${QA_SCORE_SYSTEM}\nboat [qa-weak-motion]` });
      s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, gateMotion: gate });
      const handle = handlerFor(s, base, pick, qa, dataDir);
      await enqueueQaJob({ ownerId: "local", queue: s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: null, take: 1, sourceJobId: source.id });
      const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
      const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
      const result = await handle(claimed!, ctx, new AbortController().signal);
      expect(result).toMatchObject({ identity: 86, style: 80, motion: 40, status: gate ? "fail" : "pass" });
      s.db.close();
    }
  }, 120_000);

  it("an action film fails a take on weak motion with the setting off; other genres do not", async () => {
    for (const genre of ["action", "drama", null] as const) {
      const dataDir = tmp();
      const { s, pick, source, qa, base } = await seed({ dataDir, prompt: `${QA_SCORE_SYSTEM}\nboat [qa-weak-motion]`, projectId: "prj_genre" });
      const now = new Date().toISOString();
      await s.repository.saveProject({ id: "prj_genre", ownerId: "local", title: "Heist", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [], ...(genre ? { genre } : {}) }, createdAt: now, updatedAt: now } as never);
      s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, gateMotion: false });
      const handle = handlerFor(s, base, pick, qa, dataDir);
      await enqueueQaJob({ ownerId: "local", queue: s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: null, take: 1, sourceJobId: source.id });
      const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
      const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
      const result = await handle(claimed!, ctx, new AbortController().signal);
      expect(result, String(genre)).toMatchObject({ motion: 40, status: genre === "action" ? "fail" : "pass" });
      s.db.close();
    }
  }, 180_000);

  it("a talking take is judged on face and hands, not travel; a frozen take always fails", async () => {
    const run = async (prompt: string, holdSec = 0) => {
      const dataDir = tmp();
      const { s, pick, source, qa, base } = await seed({ dataDir, prompt: `${QA_SCORE_SYSTEM}\n${prompt} [qa-weak-motion]`, holdSec });
      s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, gateMotion: true });
      const asked: string[] = [];
      const client = { ...base, submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => { asked.push(JSON.stringify(body.input ?? {})); return base.submit(body, signal); } };
      const handle = handlerFor(s, client, pick, qa, dataDir);
      await enqueueQaJob({ ownerId: "local", queue: s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: null, take: 1, sourceJobId: source.id });
      const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
      const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
      const result = await handle(claimed!, ctx, new AbortController().signal) as { status: string; motion: number };
      s.db.close();
      return { status: result.status, motion: result.motion, told: asked.some((input) => input.includes("talking in place")) };
    };
    // The T1 case: the travel score is under the floor, the shot asked for someone talking.
    expect(await run('The presenter holds the bottle and says: "It remembers."')).toEqual({ status: "pass", motion: 40, told: true });
    // The same score on a shot that asks for travel still fails.
    expect(await run("The presenter runs across the yard and says hello")).toEqual({ status: "fail", motion: 40, told: false });
    expect(await run("A paper boat on rain-wet asphalt")).toEqual({ status: "fail", motion: 40, told: false });
    // One frame held for most of the take fails, talking or not.
    expect((await run('The presenter says: "It remembers."', 12)).status).toBe("fail");
  }, 240_000);

  it("score 69 does not enqueue when automatic reshoots are off", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base } = await seed({
      dataDir,
      prompt: `${QA_SCORE_SYSTEM}\nboat [qa-fail]`,
    });
    const handle = handlerFor(s, base, pick, qa, dataDir);
    await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    expect(result).toMatchObject({ identity: 69, style: 69, status: "fail", take: 1 });
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] });
    expect(listed.items.filter((j) => j.id !== source.id)).toHaveLength(0);
    s.db.close();
  }, 60_000);

  it("score 69 enqueues one reshoot", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base, references } = await seed({
      dataDir,
      sequenceClip: { id: "clp_selected", generationId: "gen_previous" },
      prompt: `${QA_SCORE_SYSTEM}\nboat [qa-fail]`,
    });
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: true });
    const handle = handlerFor(s, base, pick, qa, dataDir);
    const job = await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    expect(result).toMatchObject({ identity: 69, style: 69, status: "fail", take: 1 });
    const row = await qa.latestForGeneration("gen_shot");
    expect(row?.status).toBe("fail");
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] });
    const reshoot = listed.items.find((j) => j.id !== source.id);
    expect(reshoot).toBeTruthy();
    expect(reshoot?.payload).toMatchObject({ quality: "draft", qaTake: 2, reshoot: "gen_shot", references, sequenceClip: { id: "clp_selected", generationId: "gen_shot" } });
    expect((reshoot?.payload as { prompt: string }).prompt.endsWith("Keep the character's face, hair and outfit as in the reference images.")).toBe(true);
    expect((await s.log.list(job.id)).some((e) => e.actor === "qa" && e.action === "fail")).toBe(true);
    const usage = await s.usage.list("local", { jobId: job.id });
    expect(usage.items.length).toBe(1);
    s.db.close();
  }, 60_000);

  it("score 70 enqueues none", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base } = await seed({ dataDir });
    const handle = handlerFor(s, base, pick, qa, dataDir);
    await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    expect(result).toMatchObject({ identity: 86, style: 70, motion: 80, status: "pass" });
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] });
    expect(listed.items.filter((j) => j.id !== source.id)).toHaveLength(0);
    s.db.close();
  }, 60_000);

  it("third take does not enqueue", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base } = await seed({
      dataDir,
      prompt: `${QA_SCORE_SYSTEM}\nboat [qa-fail]`,
      take: 3,
    });
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: true });
    const handle = handlerFor(s, base, pick, qa, dataDir);
    await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 3,
      sourceJobId: source.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    expect(result).toMatchObject({ status: "held", take: 3, identity: 69 });
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] });
    expect(listed.items.filter((j) => j.id !== source.id)).toHaveLength(0);
    expect((await qa.latestForGeneration("gen_shot"))?.status).toBe("held");
    s.db.close();
  }, 60_000);

  it("restart from checkpoint does not submit twice", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base } = await seed({ dataDir });
    let submits = 0;
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        submits += 1;
        return base.submit(body, signal);
      },
    };
    const pred = await base.submit({
      version: pick.version ?? pick.id,
      model: pick.id,
      input: { prompt: `${QA_SCORE_SYSTEM}\nboat` },
    });
    const handle = handlerFor(s, client, pick, qa, dataDir);
    await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    await s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, { checkpoint: { predictionId: pred.id } });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    expect(submits).toBe(0);
    expect(result).toMatchObject({ status: "pass", providerJobId: pred.id });
    s.db.close();
  }, 60_000);

  it("labels frames and reference roles in the vision request", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base } = await seed({ dataDir });
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = {
      ...base,
      submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.input = body.input ?? {};
        return base.submit(body, signal);
      },
    };
    const handle = handlerFor(s, client, pick, qa, dataDir);
    await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    await handle(claimed!, ctx, new AbortController().signal);
    const prompt = String(captured.input.prompt ?? "");
    // An image-only model that takes 12 pictures: the one cast picture, and evenly spaced frames for the rest.
    expect(prompt).toContain("frame at 0.1 s");
    expect(prompt).toContain("frame at 1.9 s");
    expect(prompt).toContain("Character weight 0.8");
    const images = captured.input.images as string[];
    expect(images).toHaveLength(12);
    expect(images[11]).toBe("https://files.example/fake/assets/ast_ref");
    s.db.close();
  }, 60_000);

  it("stops when the call cap would be exceeded", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base } = await seed({
      dataDir,
      prompt: `${QA_SCORE_SYSTEM}\nboat [qa-fail]`,
    });
    s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: true });
    s.settings.set("budget", { perJobCalls: 1, perProjectCalls: 40, perJobRetries: 3, perProjectRetries: 12 });
    await s.ledger.reserve({ jobId: source.id, projectId: null, caps: s.settings.getBudget() });
    const handle = handlerFor(s, base, pick, qa, dataDir);
    await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    expect(result).toMatchObject({ status: "capped", identity: 69 });
    const listed = await s.jobQueue.list({ ownerId: "local", kind: ["video"] });
    expect(listed.items.filter((j) => j.id !== source.id)).toHaveLength(0);
    s.db.close();
  }, 60_000);

  it("two qa jobs for one generation share the idempotency key", async () => {
    const dataDir = tmp();
    const { s, source } = await seed({ dataDir });
    const a = await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    const b = await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: source.id,
    });
    expect(b.id).toBe(a.id);
    s.db.close();
  });

  it("Recast scores body and wardrobe, and unreadable text stays unreadable", async () => {
    const dataDir = tmp();
    const { s, pick, qa, base } = await seed({ dataDir, prompt: "cast stills [qa-unreadable]" });
    const recast = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "recast",
      payload: { ...emptyRecastPayload(), sourceAssetId: "ast_clip", prompt: "cast stills" },
    });
    const captured: string[] = [];
    const client = {
      ...base,
      submit: async (req: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
        captured.push(String(req.input.prompt ?? ""));
        return base.submit(req, signal);
      },
    };
    const handle = handlerFor(s, client, pick, qa, dataDir);
    await enqueueQaJob({
      ownerId: "local",
      queue: s.jobQueue,
      generationId: "gen_shot",
      assetId: "ast_clip",
      shotId: null,
      take: 1,
      sourceJobId: recast.id,
    });
    const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    expect(captured.some((prompt) => prompt.startsWith(QA_RECAST_SCORE_SYSTEM) && prompt.includes("wardrobe"))).toBe(true);
    expect(result).toMatchObject({ status: "unreadable", identity: null, style: null });
    expect((await qa.latestForGeneration("gen_shot"))?.status).toBe("unreadable");
    s.db.close();
  }, 60_000);

  describe("critic", () => {
    const compile: VideoPayload["compile"] = { prompt: "x", notes: [], dropped: [], flags: [], profileId: "kling", profileVersion: 1, compileVersion: 1, asWritten: false, check: { spec: { shotType: "close", camera: { motion: "static" }, beats: [], subjects: [], durationSec: 4, aspect: "16:9", userText: "" }, rules: [] } };
    async function run(marker: string, qaSettings: Record<string, unknown> = {}) {
      const dataDir = tmp();
      const { s, pick, source, qa, base } = await seed({ dataDir, prompt: `boat ${marker}`, compile });
      s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, gateMotion: false, ...qaSettings });
      const handle = handlerFor(s, base, pick, qa, dataDir);
      await enqueueQaJob({ ownerId: "local", queue: s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: null, take: 1, sourceJobId: source.id });
      const claimed = await s.jobQueue.claim({ kinds: ["qa"] });
      const ctx = { queue: s.jobQueue, heartbeat: (u?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, u) };
      const result = await handle(claimed!, ctx, new AbortController().signal);
      const next = (await s.jobQueue.list({ ownerId: "local", kind: ["video"] })).items.filter((j) => j.id !== source.id);
      s.db.close();
      return { result, next };
    }
    it("records adherence and realism, and a take that did what was asked passes", async () => {
      const { result } = await run("");
      expect(result).toMatchObject({ status: "pass", realism: 72, adherence: { shotType: true, cast: null, camera: true } });
    }, 60_000);
    it("a missed field fails the take even when the scores clear the floor", async () => {
      const { result, next } = await run("[qa-adherence-fail]");
      expect(result).toMatchObject({ identity: 86, status: "fail", adherence: { shotType: false } });
      expect(next).toHaveLength(0);
    }, 60_000);
    it("with automatic reshoots on, the reshoot carries the field edit, not the generic clause", async () => {
      const { next } = await run("[qa-adherence-fail]", { autoReshoot: true });
      expect(next).toHaveLength(1);
      expect((next[0]!.payload as VideoPayload).prompt).toContain("Close shot, framed exactly so.");
      expect((next[0]!.payload as VideoPayload).prompt).not.toContain("Keep the character's face");
    }, 60_000);
  });
});

describe("checks see the whole clip, on every shot", () => {
  async function run(opts: Parameters<typeof seed>[0], setup?: (s: ReturnType<typeof openLocal>) => void) {
    const seeded = await seed(opts);
    setup?.(seeded.s);
    const captured: { input: Record<string, unknown> } = { input: {} };
    const client = { ...seeded.base, submit: async (body: Parameters<typeof seeded.base.submit>[0], signal?: AbortSignal) => { captured.input = body.input ?? {}; return seeded.base.submit(body, signal); } };
    const handle = handlerFor(seeded.s, client, seeded.pick, seeded.qa, opts.dataDir);
    await enqueueQaJob({ ownerId: "local", queue: seeded.s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: null, take: 1, sourceJobId: seeded.source.id });
    const claimed = await seeded.s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = { queue: seeded.s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => seeded.s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
    const result = await handle(claimed!, ctx, new AbortController().signal);
    seeded.s.db.close();
    return { result: result as Record<string, unknown>, input: captured.input };
  }

  it("sends the whole clip when the vision model takes a video, and gates on motion", async () => {
    const { result, input } = await run({ dataDir: tmp(), vision: "clip", prompt: `${QA_SCORE_SYSTEM}\nboat [qa-weak-motion]` });
    expect(input.videos).toHaveLength(1);
    expect(input.images).toEqual(["https://files.example/fake/assets/ast_ref"]);
    expect(String(input.prompt)).toContain("The take is attached as a video");
    // Identity and style clear the floor, but weak motion now fails the take because the whole clip was seen.
    expect(result).toMatchObject({ identity: 86, style: 80, motion: 40, status: "fail", seen: "clip" });
  }, 60_000);

  it("a model that lists clips but refuses one (E001) scores the take on frames, and gets frames from then on", async () => {
    forgetClipRefusals();
    // The Replicate case: every request that sends a clip fails with the model's own error; pictures are read.
    const sent: Array<Record<string, unknown>> = [];
    const runRefused = async () => {
      const seeded = await seed({ dataDir: tmp(), vision: "clip", prompt: `${QA_SCORE_SYSTEM}\nboat` });
      const base = seeded.base;
      const refused = new Set<string>();
      const client = {
        ...base,
        submit: async (body: Parameters<typeof base.submit>[0], signal?: AbortSignal) => {
          sent.push(body.input ?? {});
          const made = await base.submit(body, signal);
          if (Array.isArray((body.input as { videos?: unknown[] }).videos) && (body.input as { videos: unknown[] }).videos.length) refused.add(made.id);
          return made;
        },
        getPrediction: async (...args: Parameters<typeof base.getPrediction>) => {
          const pred = await base.getPrediction(...args);
          return refused.has(args[0]) ? { ...pred, status: "failed" as const, output: null, error: "Async prediction failed: ModelError: An error occurred while processing your request (E001)" } : pred;
        },
      } as typeof base;
      const handle = handlerFor(seeded.s, client, seeded.pick, seeded.qa, seeded.s.dataDir);
      await enqueueQaJob({ ownerId: "local", queue: seeded.s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: null, take: 1, sourceJobId: seeded.source.id });
      const claimed = await seeded.s.jobQueue.claim({ kinds: ["qa"] });
      const ctx = { queue: seeded.s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => seeded.s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
      const result = await handle(claimed!, ctx, new AbortController().signal) as Record<string, unknown>;
      const logged = (await seeded.s.log.list(claimed!.id)).map((row) => row.action);
      seeded.s.db.close();
      return { result, logged };
    };
    const first = await runRefused();
    // The clip was refused, the same check went again on frames, and the take is scored.
    expect(sent[0]!.videos).toHaveLength(1);
    expect(sent[1]!.videos ?? []).toHaveLength(0);
    expect((sent[1]!.images as string[]).length).toBeGreaterThan(1);
    expect(String(sent[1]!.prompt)).not.toContain("The take is attached as a video");
    expect(first.result).toMatchObject({ status: "pass", identity: 86, seen: "frames", clipRefused: true });
    expect(first.logged).toContain("qa_clip_refused");
    // The next take in this session goes straight to frames: no clip is sent to that model again.
    sent.length = 0;
    const second = await runRefused();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.videos ?? []).toHaveLength(0);
    expect(second.result).toMatchObject({ status: "pass", seen: "frames" });
    forgetClipRefusals();
  }, 120_000);

  it("scores a shot that has no pictures: motion and realism, identity and style not applicable", async () => {
    const { result, input } = await run({ dataDir: tmp(), pictures: false });
    expect(String(input.prompt)).toContain("No character or style images are attached");
    expect(result).toMatchObject({ identity: null, style: null, motion: 80, status: "pass", seen: "frames" });
  }, 60_000);

  it("leaves a shot with no pictures alone when the setting is off", async () => {
    await expect(run({ dataDir: tmp(), pictures: false }, (s) => s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, checkEveryDraft: false }))).rejects.toThrow("This shot has no references.");
  }, 60_000);

  it("flags a take whose last stretch stands still, and Review says so", async () => {
    const { result } = await run({ dataDir: tmp(), pictures: false, holdSec: 1.5 });
    const measures = result.measures as { findings: Array<{ kind: string; seconds?: number }> };
    const tail = measures.findings.find((f) => f.kind === "still-tail");
    expect(tail?.seconds).toBeGreaterThan(1.2);
    expect(result).toMatchObject({ identity: null, style: null, status: "pass" });
  }, 60_000);

  it("a take of a fight is asked about its angles, never blamed for its cuts, and fails when it hardly moves", async () => {
    const fight = (angles: Array<Record<string, unknown>>): VideoPayload["compile"] => ({ prompt: "x", notes: [], dropped: [], flags: [], profileId: "kling-4.5", profileVersion: 2, compileVersion: 1, asWritten: false, check: { spec: { angles, camera: { motion: "with the action" }, beats: [], subjects: [], durationSec: 2, aspect: "16:9", userText: "" } as never, rules: [] } });
    const RUN = [{ sec: 1, size: "wide", camera: "racing beside her", action: "Mara vaults the wall" }, { sec: 1, size: "close", action: "The blade lands" }];
    const measured = (result: Record<string, unknown>) => result.measures as { travel: number; plannedCuts: number; action?: true; findings: Array<{ kind: string }> };
    const posed = await run({ dataDir: tmp(), compile: fight(RUN), holdSec: 3 });
    expect(String(posed.input.prompt)).toContain("the clip cuts between 2 angles, in this order: 1. wide, racing beside her, Mara vaults the wall 2. close, The blade lands");
    expect(String(posed.input.prompt)).toContain("Cuts inside the clip, a camera that whips");
    expect(String(posed.input.prompt)).not.toContain("camera: with the action");
    expect(measured(posed.result)).toMatchObject({ plannedCuts: 1, action: true });
    expect(measured(posed.result).travel).toBeLessThan(4);
    expect(measured(posed.result).findings.map((row) => row.kind)).toContain("still-action");
    // The same clip of anything else passes on its scores, and says nothing of how far it moves.
    expect(posed.result).toMatchObject({ status: "fail", identity: 86, motion: 80 });
    const talk = await run({ dataDir: tmp(), holdSec: 3 });
    expect(talk.result).toMatchObject({ status: "pass", identity: 86 });
    expect(measured(talk.result).findings.map((row) => row.kind)).not.toContain("still-action");
    expect(measured(talk.result).action).toBeUndefined();
  }, 60_000);

  it("a take of any other kind is judged as that kind: its own least movement, its own floor, its own words", async () => {
    const of = (craft: string): VideoPayload["compile"] => ({ prompt: "x", notes: [], dropped: [], flags: [], profileId: "kling-4.5", profileVersion: 2, compileVersion: 1, asWritten: false, check: { spec: { craft, angles: [{ sec: 1, size: "medium-close", camera: "held at arm's length", action: "Maya digs out her socks" }, { sec: 1, size: "medium-close", action: "She clips a pair together" }], camera: { motion: "with the action" }, beats: [], subjects: [], durationSec: 2, aspect: "9:16", userText: "" } as never, rules: [] } });
    const measured = (result: Record<string, unknown>) => result.measures as { travel: number; action?: true; findings: Array<{ kind: string; of?: string }> };
    const posed = await run({ dataDir: tmp(), compile: of("ugc-ad"), holdSec: 3 });
    expect(String(posed.input.prompt)).toContain("This take is an ad somebody filmed of themselves");
    expect(String(posed.input.prompt)).not.toContain("This take is a fight");
    // Its cuts go to nearly the same view, so none being seen is no fault; standing still is.
    expect(measured(posed.result).findings.map((row) => row.kind)).not.toContain("cuts");
    expect(measured(posed.result).findings).toContainEqual(expect.objectContaining({ kind: "still-action", of: "for a creator's ad" }));
    expect(measured(posed.result).action).toBeUndefined();
    expect(posed.result).toMatchObject({ status: "fail" });
    // A movement score of 60 fails a fight. Somebody talking while their hands work is not asked to be one.
    const gentle = { lively: true, prompt: `${QA_SCORE_SYSTEM}\nsocks [qa-gentle-motion]` };
    expect((await run({ ...gentle, dataDir: tmp(), compile: of("ugc-ad") })).result).toMatchObject({ motion: 60, status: "pass" });
    expect((await run({ ...gentle, dataDir: tmp(), compile: of("sport") })).result).toMatchObject({ motion: 60, status: "fail" });
  }, 90_000);

  it("a quiet scene is held to less than a fight, and a painting of it to less again", async () => {
    const of = (craft: string): VideoPayload["compile"] => ({ prompt: "x", notes: [], dropped: [], flags: [], profileId: "kling-4.5", profileVersion: 2, compileVersion: 1, asWritten: false, check: { spec: { craft, angles: [{ sec: 1, size: "medium", camera: "still", action: "Ruth folds a sheet" }, { sec: 1, size: "close", camera: "still", action: "Her thumb finds the seam" }], camera: { motion: "with the action" }, beats: [], subjects: [] }, checks: null } } as unknown as VideoPayload["compile"]);
    const still = async (craft: string, style?: string) => { const { result, input } = await run({ dataDir: tmp(), compile: of(craft), holdSec: 3, ...(style ? { style } : {}) }); const { travel, findings } = result.measures as { travel: number; findings: Array<{ kind: string; of?: string }> }; return { travel, found: findings.find((row) => row.kind === "still-action")?.of ?? null, asked: String(input.prompt) }; };
    // Two seconds of movement, and then three in which nothing does: the same clip each time.
    const drama = await still("drama"), painted = await still("drama", "watercolor");
    expect(drama.asked).toContain("This kind is quiet: a camera that stands still, a pause and a long look are how it is told, never faults");
    expect(painted.travel).toBe(drama.travel);
    const least = genreCraft("drama")!.leastTravel.run;
    expect(drama.travel).toBeLessThan(least); expect(drama.travel).toBeGreaterThanOrEqual(least * styleProfile("watercolor").stirs);
    expect([drama.found, painted.found]).toEqual(["even for a quiet scene", null]);
  }, 90_000);

  it("a photo that comes alive is one view, so a take of it that never cuts has left nothing out", async () => {
    const check = (angles: number, craft: string): VideoPayload["compile"] => ({ prompt: "x", notes: [], dropped: [], flags: [], profileId: "kling-4.5", profileVersion: 2, compileVersion: 1, asWritten: false, check: { spec: { craft, angles: Array.from({ length: angles }, () => ({ sec: 1, size: "medium", camera: "still", action: "The wind lifts his shirt" })), camera: { motion: "still" }, beats: [], subjects: [], durationSec: 2, aspect: "16:9", userText: "" } as never, rules: [] } });
    const found = async (angles: number, craft: string) => ((await run({ dataDir: tmp(), compile: check(angles, craft) })).result.measures as { findings: Array<{ kind: string }>; plannedCuts: number });
    expect(await found(1, "photo-to-life")).toMatchObject({ plannedCuts: 0, findings: [] });
    expect((await found(2, "drama")).findings.map((row) => row.kind)).toContain("cuts");
  }, 60_000);

  it("saves the free measures with the score, and adds frames each side of a planned cut", async () => {
    const layout = { sceneSpec: { cuts: [1] } } as unknown as VideoPayload["layout"];
    const { result, input } = await run({ dataDir: tmp(), layout });
    const measures = result.measures as { durationSec: number; findings: Array<{ kind: string }>; plannedCuts: number };
    expect(measures.durationSec).toBeGreaterThan(1.9);
    expect(measures.plannedCuts).toBe(1);
    // The test picture moves throughout and never cuts, so the planned cut is reported as missed.
    expect(measures.findings).toContainEqual({ kind: "cuts", found: 0, planned: 1 });
    expect(String(input.prompt)).toContain("frame at 0.8 s");
    expect(String(input.prompt)).toContain("frame at 1.2 s");
  }, 60_000);
});

describe("several takes, best one kept", () => {
  it("makes the best-scored take the shot's clip once every take is checked", async () => {
    const dataDir = tmp();
    const set = { id: "takes_TEST", index: 1, count: 2 };
    // Take 1 scores 69/69/50; take 2 scores 86/70/80.
    const { s, pick, source, qa, base, references } = await seed({ dataDir, prompt: `${QA_SCORE_SYSTEM}\nboat [qa-fail]`, projectId: "prj_keep", shotId: "sht_keep", takeSet: set });
    await s.repository.saveProject({ ...makeProject("prj_keep", "local") });
    await s.repository.insertShot(makeShot("sht_keep", "prj_keep", 0, { prompt: "boat", durationSec: 2 }));
    await s.repository.saveGeneration({ id: "gen_two", ownerId: "local", kind: "video", prompt: "A paper boat on rain-wet asphalt", model: pick.id, params: { projectId: "prj_keep" }, references, jobId: "job_two", outputAssetId: "ast_clip", seed: null, createdAt: new Date().toISOString() });
    const second = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...(source.payload as VideoPayload), seed: 7, takeSet: { ...set, index: 2 } } });
    for (let i = 0; i < 2; i++) {
      const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
      await s.jobQueue.complete(claimed.id, claimed.claimToken, { generationId: claimed.id === source.id ? "gen_shot" : "gen_two", assetId: "ast_clip" });
    }
    await s.repository.updateShot("sht_keep", { latestGenerationId: "gen_shot" });
    const handle = handlerFor(s, base, pick, qa, dataDir);
    const check = async (generationId: string, sourceJobId: string) => {
      await enqueueQaJob({ ownerId: "local", queue: s.jobQueue, generationId, assetId: "ast_clip", shotId: "sht_keep", take: 1, sourceJobId });
      const claimed = (await s.jobQueue.claim({ kinds: ["qa"] }))!;
      const result = await handle(claimed, { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
      await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    };
    await check("gen_shot", source.id);
    // Take 2 is not checked yet, so nothing is decided.
    expect((await s.repository.getShot("sht_keep"))!.latestGenerationId).toBe("gen_shot");
    await check("gen_two", second.id);
    expect((await s.repository.getShot("sht_keep"))!.latestGenerationId).toBe("gen_two");
    expect((await s.log.list(second.id)).some((e) => e.action === "keep-take")).toBe(true);
    s.db.close();
  }, 90_000);
});

describe("dead heads and tails come off the Planner cut", () => {
  async function scoreOnce(s: ReturnType<typeof openLocal>, handle: ReturnType<typeof handlerFor>, sourceJobId: string, attempt = 1) {
    await enqueueQaJob({ ownerId: "local", queue: s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: "sht_trim", take: 1, sourceJobId, attempt });
    const claimed = (await s.jobQueue.claim({ kinds: ["qa"] }))!;
    const result = await handle(claimed, { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    return result as { trim?: { inMs: number; outMs: number | null; applied: boolean } };
  }

  it("cuts a still last stretch from the shot, and does not put it back after an undo", async () => {
    const dataDir = tmp();
    const { s, pick, source, qa, base } = await seed({ dataDir, holdSec: 1.5, projectId: "prj_trim", shotId: "sht_trim" });
    await s.repository.saveProject({ ...makeProject("prj_trim", "local") });
    await s.repository.insertShot(makeShot("sht_trim", "prj_trim", 0, { prompt: "boat", durationSec: 4 }));
    await s.repository.updateShot("sht_trim", { latestGenerationId: "gen_shot" });
    const handle = handlerFor(s, base, pick, qa, dataDir);
    const first = await scoreOnce(s, handle, source.id);
    expect(first.trim?.applied).toBe(true);
    const shot = (await s.repository.getShot("sht_trim"))!;
    expect(shot.trimInMs).toBe(0);
    expect(shot.trimOutMs).toBeGreaterThan(1900);
    expect(shot.trimOutMs).toBeLessThan(2600);
    // The person undoes it; scoring the take again leaves it undone.
    await s.repository.updateShot("sht_trim", { trimInMs: 0, trimOutMs: null });
    const again = await scoreOnce(s, handle, source.id, 2);
    expect(again.trim?.applied).toBe(false);
    expect((await s.repository.getShot("sht_trim"))!.trimOutMs).toBeNull();
    s.db.close();
  }, 90_000);

  it("leaves a trim the person set, and leaves everything when the setting is off", async () => {
    for (const mode of ["person", "off"] as const) {
      const dataDir = tmp();
      const { s, pick, source, qa, base } = await seed({ dataDir, holdSec: 1.5, projectId: "prj_trim", shotId: "sht_trim" });
      await s.repository.saveProject({ ...makeProject("prj_trim", "local") });
      await s.repository.insertShot(makeShot("sht_trim", "prj_trim", 0, { prompt: "boat", durationSec: 4 }));
      await s.repository.updateShot("sht_trim", { latestGenerationId: "gen_shot", ...(mode === "person" ? { trimInMs: 100, trimOutMs: 3000 } : {}) });
      if (mode === "off") s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: false, trimDeadTime: false });
      const result = await scoreOnce(s, pick && handlerFor(s, base, pick, qa, dataDir), source.id);
      expect(result.trim?.applied).toBe(false);
      const shot = (await s.repository.getShot("sht_trim"))!;
      expect([shot.trimInMs, shot.trimOutMs]).toEqual(mode === "person" ? [100, 3000] : [0, null]);
      s.db.close();
    }
  }, 120_000);
});

describe("the self-checking loop", () => {
  async function run(opts: Parameters<typeof seed>[0], qaSettings: Record<string, unknown>) {
    const seeded = await seed(opts);
    seeded.s.settings.set("qa", { floor: 70, maxReshoots: 2, autoReshoot: true, ...qaSettings });
    const handle = handlerFor(seeded.s, seeded.base, seeded.pick, seeded.qa, opts.dataDir);
    await enqueueQaJob({ ownerId: "local", queue: seeded.s.jobQueue, generationId: "gen_shot", assetId: "ast_clip", shotId: null, take: 1, sourceJobId: seeded.source.id });
    const claimed = await seeded.s.jobQueue.claim({ kinds: ["qa"] });
    const ctx = { queue: seeded.s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => seeded.s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update) };
    const result = (await handle(claimed!, ctx, new AbortController().signal)) as Record<string, unknown>;
    const listed = await seeded.s.jobQueue.list({ ownerId: "local", kind: ["video"] });
    const reshoot = listed.items.find((j) => j.id !== seeded.source.id);
    seeded.s.db.close();
    return { result, reshoot: reshoot?.payload as { prompt: string } | undefined };
  }
  // A real blocked scene with one planned cut; the test picture never cuts.
  const layout = { sceneSpec: { ...recipeScene("locked-off", { who: ["Hero"], durationSec: 2 })!, cuts: [1] } } as unknown as VideoPayload["layout"];
  const fix = "Cut at 1.0 s, as planned, and nowhere else.";

  it("fails a take that missed its planned cut, and its reshoot says what to fix", async () => {
    const { result, reshoot } = await run({ dataDir: tmp(), layout }, { measureFixes: true });
    expect(result).toMatchObject({ status: "fail", fixes: [fix] });
    // The test machine has no face model, so framing says why it was not checked rather than guessing.
    expect(String(result.framingNote)).toContain("Framing was not checked");
    expect(reshoot?.prompt.endsWith(fix)).toBe(true);
  }, 60_000);

  it("tries a fix once: a take that already carries it is judged on its scores", async () => {
    const { result, reshoot } = await run({ dataDir: tmp(), layout, prompt: `A paper boat on rain-wet asphalt. ${fix}` }, { measureFixes: true });
    expect(result.status).toBe("pass");
    expect(result.fixes).toBeUndefined();
    expect(reshoot).toBeUndefined();
  }, 60_000);

  it("is off by default: a missed cut is reported but does not fail the take", async () => {
    const { result, reshoot } = await run({ dataDir: tmp(), layout }, {});
    expect(result.status).toBe("pass");
    expect(result.fixes).toBeUndefined();
    expect(result.framingNote).toBeUndefined();
    expect(reshoot).toBeUndefined();
  }, 60_000);
});
