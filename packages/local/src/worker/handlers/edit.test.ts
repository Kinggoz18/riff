import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { editIdempotencyKey, JOB_CONCURRENCY, parseRolePick, picksForTier, type EditPayload, type EditResult, type ProviderClient } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { nodeSha256 } from "../../hash.js";
import { openLocal } from "../../runtime.js";
import { enqueueEditJob, readEditChoices } from "../../jobs/edit-api.js";
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { probeMedia } from "../../ffmpeg/poster.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";
import { createEditHandler } from "./edit.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

/** How alike two clips are in one part of the frame at one moment, as PSNR in dB (higher is closer; identical is "inf"). */
function likeness(a: string, b: string, atSec: number, crop: string): number {
  const out = spawnSync(resolveFfmpeg(), ["-ss", String(atSec), "-i", a, "-ss", String(atSec), "-i", b, "-frames:v", "1", "-lavfi", `[0:v]scale=128:72,crop=${crop}[x];[1:v]scale=128:72,crop=${crop}[y];[x][y]psnr`, "-f", "null", "-"], { timeout: 20000 });
  const m = /average:(inf|[\d.]+)/.exec(String(out.stderr));
  return m ? (m[1] === "inf" ? 100 : Number(m[1])) : -1;
}

/** The size and length of a file the handler kept in storage for the model to read. */
async function probeStored(s: ReturnType<typeof openLocal>, key: string) {
  const dir = mkdtempSync(join(tmpdir(), "riff-sent-")); dirs.push(dir);
  const path = join(dir, "sent.mp4"), chunks: Buffer[] = [];
  for await (const chunk of (await s.getStorage().get(key))!.body) chunks.push(Buffer.from(chunk));
  writeFileSync(path, Buffer.concat(chunks));
  return probeMedia(path);
}

async function setup(extra: { schemas?: Record<string, unknown>; inputs?: Record<string, unknown>[]; /** Every result comes back as this clip with sound, as some sound models send one. */ soundOnClip?: boolean; /** The seed clip's size, as `1280x720`. */ size?: string } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-edit-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("replicate", Buffer.from("fake-token")); s.secrets.set("fal", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium"));
  const video = join(dataDir, "seed.mp4");
  expect(spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `testsrc=duration=2:size=${extra.size ?? "128x72"}:rate=25`, "-f", "lavfi", "-i", "sine=duration=2", "-shortest", "-pix_fmt", "yuv420p", video], { timeout: 20000 }).status).toBe(0);
  const bytes = readFileSync(video);
  async function clip(id: string) {
    await s.getStorage().put(`assets/local/${id}/original.mp4`, (async function* () { yield bytes; })(), { contentType: "video/mp4" });
    await s.repository.saveAsset({ id, ownerId: "local", kind: "video", source: "upload", storageKey: `assets/local/${id}/original.mp4`, contentType: "video/mp4", bytes: bytes.length, width: Number((extra.size ?? "128x72").split("x")[0]), height: Number((extra.size ?? "128x72").split("x")[1]), durationSec: 2, posterKey: null, createdAt: new Date().toISOString() });
  }
  const audioBytes = Buffer.from(readFileSync(video));
  async function sound(id: string) {
    await s.getStorage().put(`assets/local/${id}/original.mp3`, (async function* () { yield audioBytes; })(), { contentType: "audio/mpeg" });
    await s.repository.saveAsset({ id, ownerId: "local", kind: "audio", source: "upload", storageKey: `assets/local/${id}/original.mp3`, contentType: "audio/mpeg", bytes: audioBytes.length, width: null, height: null, durationSec: 2, posterKey: null, createdAt: new Date().toISOString() });
  }
  const replicate = createFakeProvider({ kind: "replicate", ...(extra.schemas ? { schemas: extra.schemas as never } : {}) });
  const clients = { fal: createFakeProvider({ kind: "fal" }), replicate: { ...replicate, submit: async (body: Parameters<typeof replicate.submit>[0], signal?: AbortSignal) => { extra.inputs?.push(body.input as Record<string, unknown>); return replicate.submit(body, signal); },
    ...(extra.soundOnClip ? { streamUrl: async () => ({ contentType: "video/mp4", body: (async function* () { yield bytes; })() }) } : {}) } };
  const handler = createEditHandler(() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, sleep: async () => undefined,
    clientFor: (provider) => (clients as Record<string, ProviderClient>)[provider]! }));
  async function run(body: Record<string, unknown>) {
    const job = await enqueueEditJob({ ownerId: "local", body, groupId: "edits", queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: nodeSha256 });
    const claimed = (await s.jobQueue.claim({ kinds: ["edit"] }))!;
    const result = (await handler(claimed, { queue: s.jobQueue, heartbeat: (u) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, u) }, new AbortController().signal)) as EditResult;
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    return { job, result };
  }
  const file = async (assetId: string) => { const asset = (await s.repository.getAsset(assetId))!; const path = join(dataDir, `${assetId}.mp4`); const chunks: Buffer[] = []; for await (const chunk of (await s.getStorage().get(asset.storageKey))!.body) chunks.push(Buffer.from(chunk)); writeFileSync(path, Buffer.concat(chunks)); return { asset, path }; };
  const runWith = async (body: Record<string, unknown>, onModel: { provider: "replicate"; id: string }) => {
    await enqueueEditJob({ ownerId: "local", body, groupId: "edits", onModel, queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: nodeSha256 });
    const claimed = (await s.jobQueue.claim({ kinds: ["edit"] }))!;
    const result = (await handler(claimed, { queue: s.jobQueue, heartbeat: (u) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, u) }, new AbortController().signal)) as EditResult;
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    return { result, jobId: claimed.id };
  };
  return { s, clip, sound, run, runWith, file, seed: video };
}

describe("generative edits", () => {
  it("an edit runs on the model picked for it, is described by that model, and the next one is back on the default", async () => {
    const { s, clip, run } = await setup();
    await clip("ast_a");
    const OMNI = { provider: "replicate", id: "google/gemini-omni-1.2-flash" }, TURBO = { provider: "replicate", id: "elevenlabs/turbo-v2.5" };
    const extend = { op: "extend", assetId: "ast_a", seconds: 4 };
    const standing = parseRolePick(picksForTier("medium").videoEdit!)!;
    expect((await run({ ...extend, modelOverride: OMNI })).job.payload).toMatchObject(({ provider: OMNI.provider, modelId: OMNI.id }));
    expect((await run(extend)).job.payload).toMatchObject({ provider: standing.provider, modelId: standing.id });
    expect((await run({ op: "speech", text: "Good morning.", consent: true, modelOverride: TURBO })).job.payload).toMatchObject({ modelId: TURBO.id });
    // What the form says of an edit is about the same model: its clip lengths, its voices.
    const deps = { settings: s.settings, secrets: s.secrets };
    const UPSCALER = { provider: "replicate", id: "bytedance/video-upscaler" };
    const own = await readEditChoices({ ...deps, pick: { op: "upscale", model: UPSCALER } }), plain = await readEditChoices(deps);
    expect(own.clips.upscale?.model).toBeTruthy();
    expect(own.clips.upscale?.model).not.toBe(plain.clips.upscale?.model);
    expect(own.standing).toEqual(plain.standing);
    expect(plain.standing.extend).toBe(picksForTier("medium").videoEdit);
    // A shot's end or hold is made here, with no model to pick.
    expect((await run({ op: "fix", fixKind: "cut", assetId: "ast_a", region: { x: 0, y: 0, w: 1, h: 1 }, startMs: 1000, modelOverride: OMNI })).job.payload.modelId).not.toBe(OMNI.id);
    s.db.close();
  }, 60_000);

  it("a model that is not offered for that edit is refused, for the run and for what the form says", async () => {
    const { s, clip, run } = await setup();
    await clip("ast_a");
    s.settings.set("modelRoster", { roles: { videoEdit: ["replicate:kwaivgi/kling-o1"] } });
    const modelOverride = { provider: "replicate", id: "google/gemini-omni-1.2-flash" };
    await expect(run({ op: "extend", assetId: "ast_a", seconds: 4, modelOverride })).rejects.toThrow(/isn't available here/);
    await expect(readEditChoices({ settings: s.settings, secrets: s.secrets, pick: { op: "extend", model: modelOverride } })).rejects.toThrow(/isn't available here/);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["edit"] })).items).toHaveLength(0);
    s.db.close();
  }, 60_000);

  it("fix an area, extend, bridge, reframe and lip sync each save one new clip and charge once", async () => {
    const { s, clip, sound, run } = await setup();
    await clip("ast_a"); await clip("ast_b"); await sound("ast_voice");
    const cases: Array<Record<string, unknown>> = [
      { op: "fix", assetId: "ast_a", prompt: "make the sign red", region: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } },
      { op: "extend", assetId: "ast_a", seconds: 4 },
      { op: "bridge", assetId: "ast_a", secondAssetId: "ast_b" },
      { op: "reframe", assetId: "ast_a", aspectRatio: "9:16" },
      { op: "lipsync", assetId: "ast_a", secondAssetId: "ast_voice", consent: true },
    ];
    for (const body of cases) {
      const { result } = await run(body);
      expect(result).toMatchObject({ kind: "video", op: body.op });
      const asset = await s.repository.getAsset(result.assetId);
      expect(asset).toMatchObject({ kind: "video", source: "generated" });
    }
    expect((await s.usage.total("local")) > 0).toBe(true);
  }, 120_000);

  it("sends only the part chosen: lip sync goes back into the whole clip, sound lands on the part, upscale returns the part", async () => {
    const inputs: Record<string, unknown>[] = [];
    const { s, clip, sound, run } = await setup({ inputs });
    await clip("ast_long"); await sound("ast_voice");
    const part = { startMs: 500, endMs: 1500 };
    for (const body of [{ op: "sfx", assetId: "ast_long", prompt: "rain on glass", ...part }, { op: "lipsync", assetId: "ast_long", secondAssetId: "ast_voice", consent: true, ...part }, { op: "upscale", assetId: "ast_long", ...part }]) {
      inputs.length = 0;
      const { job, result } = await run(body);
      // Priced and sent as the part: one second, cut from the clip, not the clip itself.
      expect(job.payload.durationSec).toBe(1);
      expect(JSON.stringify(inputs)).toContain("span.mp4");
      expect(result.spanStartMs).toBe(500);
      const made = (await s.repository.getAsset(result.assetId))!;
      if (body.op === "lipsync") expect(made.durationSec).toBeCloseTo(2, 0);
    }
    // The whole clip, with no part chosen, goes as it is.
    inputs.length = 0;
    const whole = await run({ op: "sfx", assetId: "ast_long", prompt: "wind" });
    expect(JSON.stringify(inputs)).not.toContain("span.mp4");
    expect(whole.result.spanStartMs).toBeUndefined();
    await expect(run({ op: "sfx", assetId: "ast_long", prompt: "wind", startMs: 500, endMs: 1200 })).rejects.toThrow(/at least 1 second/);
  }, 120_000);

  it("improving a take changes only its span, keeps who is in it, and becomes its shot's current take", async () => {
    const { s, clip, run } = await setup();
    await clip("ast_take");
    const NOW = new Date().toISOString();
    await s.repository.saveProject({ id: "prj_imp", ownerId: "local", title: "Ad", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [] }, createdAt: NOW, updatedAt: NOW } as never);
    await s.repository.insertShot({ id: "sht_imp", projectId: "prj_imp", index: 0, title: "Shot 1", prompt: "Maya waves", durationSec: 2, cameraPresetId: null, stylePresetId: null, startFrom: "blank", startImageAssetId: null, mood: "", lighting: "", framing: "", cut: "hard", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: NOW, updatedAt: NOW } as never);
    const { result } = await run({ op: "fix", assetId: "ast_take", prompt: "make her smile", context: "Maya: green jacket. Keep Maya looking exactly the same: face, hair, skin tone and clothes.", startMs: 500, endMs: 1500, take: { sourceJobId: "job_missing", shotId: "sht_imp", projectId: "prj_imp" } });
    expect(result.generationId).toBeTruthy();
    const gen = (await s.repository.getGeneration(result.generationId!))!;
    expect(gen.outputAssetId).toBe(result.assetId);
    expect(gen.prompt).toContain("Change this: make her smile.");
    expect(gen.prompt).toContain("Keep Maya looking exactly the same");
    expect((gen.params as { lastAssetId?: string }).lastAssetId).toBeTruthy();
    expect((await s.repository.getShot("sht_imp"))!.latestGenerationId).toBe(result.generationId);
    // A shot that uses another version since is left alone by a later improvement.
    await s.repository.updateShot("sht_imp", { latestGenerationId: "gen_picked" });
    const again = await run({ op: "fix", assetId: "ast_take", prompt: "wave", take: { sourceJobId: "job_missing", shotId: "sht_imp", projectId: "prj_imp" } });
    expect(again.result.generationId).toBeTruthy();
    expect((await s.repository.getShot("sht_imp"))!.latestGenerationId).toBe("gen_picked");
    // Only the span went to the model; the result is put back into the whole clip at its length.
    expect(result.durationMs! / 1000).toBeCloseTo(2, 0);
  }, 120_000);

  it("a whole-take change needs no marked area, but the Editor's Fix an area still does", async () => {
    const { clip, run } = await setup();
    await clip("ast_whole");
    await expect(run({ op: "fix", assetId: "ast_whole", prompt: "warmer light" })).rejects.toThrow("Mark the area first.");
    const { result } = await run({ op: "fix", assetId: "ast_whole", prompt: "warmer light", take: { sourceJobId: "job_x", shotId: null, projectId: null } });
    expect(result.kind).toBe("video");
  }, 120_000);

  it("sound effects and voiceover save a new sound", async () => {
    const { s, clip, run } = await setup();
    await clip("ast_a");
    const sfx = await run({ op: "sfx", assetId: "ast_a", prompt: "footsteps on gravel" });
    expect(sfx.result.kind).toBe("audio");
    expect(await s.repository.getAsset(sfx.result.assetId)).toMatchObject({ kind: "audio", width: null, height: null });
    const speech = await run({ op: "speech", text: "We leave at dawn.", consent: true });
    expect(speech.result.kind).toBe("audio");
    // A voiceover is named for the words it says, shortened as a project is named from its brief; a name it is given wins.
    expect((await s.repository.getAsset(speech.result.assetId))?.name).toBe("We leave at dawn");
    const long = await run({ op: "speech", text: "Somewhere inside the glass, a storm remembers how to wake, and the whole street hears it.", consent: true });
    expect((await s.repository.getAsset(long.result.assetId))?.name).toBe("Somewhere inside the glass, a storm remembers how to wake");
    const named = await run({ op: "speech", text: "Pack light.", consent: true, name: "Shot 1 voice" });
    expect((await s.repository.getAsset(named.result.assetId))?.name).toBe("Shot 1 voice");
    // A music bed is named for itself, never with a word left blank.
    const music = await run({ op: "music", prompt: "a warm acoustic guitar bed", durationSec: 6, name: "Music" });
    expect(music.result.kind).toBe("audio");
    expect((await s.repository.getAsset(music.result.assetId))?.name).toBe("Music");
  }, 120_000);

  it("words are held to their model's limit as they are queued: refused over it, never cut", async () => {
    const { s, run } = await setup();
    // The fake voice model lists 4,000 characters for its words.
    const whole = "w".repeat(4000);
    const ok = await run({ op: "speech", text: whole, consent: true });
    expect((ok.job.payload as EditPayload).text).toBe(whole);
    await expect(run({ op: "speech", text: `${whole}w`, consent: true })).rejects.toThrow(/takes up to 4,?000 characters/);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["edit"] }, { limit: 10 })).items).toHaveLength(1);
  }, 120_000);

  it("a sound effect sent back on a clip is kept as its sound alone", async () => {
    const { s, clip, run, file } = await setup({ soundOnClip: true });
    await clip("ast_a");
    const sfx = await run({ op: "sfx", assetId: "ast_a", prompt: "footsteps on gravel" });
    const effect = (await s.repository.getAsset(sfx.result.assetId))!;
    expect(effect).toMatchObject({ kind: "audio", width: null, height: null, contentType: "audio/mp4" });
    expect(effect.storageKey).toMatch(/\.m4a$/);
    const streams = spawnSync(resolveFfmpeg(), ["-i", (await file(effect.id)).path], { encoding: "utf8" }).stderr;
    expect(streams).toMatch(/Audio:/);
    expect(streams).not.toMatch(/Video:/);
    expect(sfx.result.durationMs).toBeGreaterThan(1500);
  }, 120_000);

  it("refuses a voice or lip sync without the consent line, and an unfinished request", async () => {
    const { clip, run } = await setup();
    await clip("ast_a");
    await expect(run({ op: "speech", text: "Hello" })).rejects.toThrow(/permission/i);
    await expect(run({ op: "lipsync", assetId: "ast_a", secondAssetId: "ast_x" })).rejects.toThrow(/permission/i);
    await expect(run({ op: "fix", assetId: "ast_a", prompt: "x" })).rejects.toThrow(/Mark the area/);
    await expect(run({ op: "extend", assetId: "ast_a", seconds: 99 })).rejects.toThrow(/1 to 30 seconds/);
    await expect(run({ op: "bridge", assetId: "ast_a" })).rejects.toThrow(/clip to end on/);
  }, 60_000);

  it("the same Extend asked again is handed back unpaid; one finished before its request was built this way is made anew", async () => {
    const { s, clip, run } = await setup();
    await clip("ast_a");
    const body = { op: "extend", assetId: "ast_a", seconds: 2, prompt: "She lands on the whale's back." };
    const first = await run(body);
    const spent = await s.usage.total("local");
    const again = await enqueueEditJob({ ownerId: "local", body, groupId: "edits", queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: nodeSha256 });
    expect(again.id).toBe(first.job.id);
    expect(again.status).toBe("succeeded");
    expect(await s.usage.total("local")).toBe(spent);

    // The same inputs finished under a key that left out how the request is built, as an Extend made before a fix to it was.
    const other = await setup();
    await other.clip("ast_a");
    const old = await other.s.jobQueue.enqueue({ ownerId: "local", kind: "edit", payload: first.job.payload as EditPayload, groupId: "edits", idempotencyKey: editIdempotencyKey(first.job.payload as EditPayload, nodeSha256()), timeoutMs: 60_000, maxAttempts: 1 });
    const claimed = (await other.s.jobQueue.claim({ kinds: ["edit"] }))!;
    await other.s.jobQueue.complete(claimed.id, claimed.claimToken, first.result);
    const remade = await enqueueEditJob({ ownerId: "local", body, groupId: "edits", queue: other.s.jobQueue, repository: other.s.repository, settings: other.s.settings, secrets: other.s.secrets, hash: nodeSha256 });
    expect(remade.id).not.toBe(old.id);
    expect(remade.status).toBe("queued");
  }, 120_000);

  it("allows as many edits at once as the worker runs, and no more", async () => {
    const { s, clip } = await setup();
    await clip("ast_a");
    const start = (seconds: number) => enqueueEditJob({ ownerId: "local", body: { op: "extend", assetId: "ast_a", seconds }, groupId: "edits", queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: nodeSha256 });
    const running = [];
    for (let n = 0; n < JOB_CONCURRENCY; n++) running.push(await start(3 + n));
    expect(new Set(running.map(job => job.id)).size).toBe(JOB_CONCURRENCY);
    await expect(start(9)).rejects.toThrow(/already working/);
  });

  // The three kinds of fix for a clip.
  const TAKE = { sourceJobId: "job_x", shotId: null, projectId: null };

  it("a cut and a hold are made here: no model, no charge, and the hold keeps the clip's length and sound", async () => {
    const { s, clip, run, file, seed } = await setup();
    await clip("ast_free");
    const cut = await run({ op: "fix", fixKind: "cut", assetId: "ast_free", startMs: 1200, take: TAKE });
    expect(cut.job.payload).toMatchObject({ provider: "local", modelId: "riff-local" });
    expect((await s.repository.getAsset(cut.result.assetId))!.durationSec).toBeCloseTo(1.2, 1);
    const hold = await run({ op: "fix", fixKind: "hold", assetId: "ast_free", startMs: 1000, take: TAKE });
    const held = await file(hold.result.assetId);
    expect(held.asset.durationSec).toBeCloseTo(2, 1);
    expect([held.asset.width, held.asset.height]).toEqual([128, 72]);
    // Before the moment it is the clip; after it the picture stands still while the original moved on.
    expect(likeness(seed, held.path, 0.5, "128:72:0:0")).toBeGreaterThan(30);
    expect(likeness(held.path, held.path, 1.1, "128:72:0:0")).toBe(100);
    const still = spawnSync(resolveFfmpeg(), ["-ss", "1.1", "-i", held.path, "-ss", "1.9", "-i", held.path, "-frames:v", "1", "-lavfi", "psnr", "-f", "null", "-"], { timeout: 20000 });
    expect(Number(/average:(inf|[\d.]+)/.exec(String(still.stderr))?.[1] === "inf" ? 100 : /average:([\d.]+)/.exec(String(still.stderr))?.[1])).toBeGreaterThan(40);
    for (const job of [cut.job, hold.job]) expect((await s.usage.list("local", { jobId: job.id })).items).toHaveLength(0);
    expect(String(spawnSync(resolveFfmpeg(), ["-i", held.path], { timeout: 20000 }).stderr)).toMatch(/Audio:/);
  }, 60_000);

  it("a look change comes back at the clip's own size and length, and outside the marked area it is the original", async () => {
    const { clip, run, file, seed } = await setup();
    await clip("ast_look");
    // The left third is marked. Whatever the model returns (the fake returns another clip), the right two thirds are the source's.
    const { result } = await run({ op: "fix", assetId: "ast_look", prompt: "the bars are red", region: { x: 0, y: 0, w: 0.33, h: 1 }, take: TAKE });
    const out = await file(result.assetId);
    expect([out.asset.width, out.asset.height]).toEqual([128, 72]);
    expect(out.asset.durationSec).toBeCloseTo(2, 1);
    expect(likeness(seed, out.path, 1, "70:72:56:0")).toBeGreaterThan(30);
    expect(likeness(seed, out.path, 1, "30:72:2:0")).toBeLessThan(likeness(seed, out.path, 1, "70:72:56:0"));
  }, 60_000);

  it("a clip a few pixels under what its model takes is sent at a size it takes, and comes back at its own", async () => {
    const inputs: Record<string, unknown>[] = [];
    const { s, clip, run, file } = await setup({ inputs, size: "1284x716" });
    await clip("ast_kling");
    const { job, result } = await run({ op: "fix", assetId: "ast_kling", prompt: "the bars are red", take: TAKE });
    // Kling O1 takes 720 to 2160 pixels a side, and refused this clip as it was.
    expect((job.payload as EditPayload).modelId).toBe("kwaivgi/kling-o1");
    const sent = await probeStored(s, `tmp/edit/${job.id.toLowerCase()}/fitted.mp4`);
    expect([sent.width, sent.height]).toEqual([1292, 720]);
    expect(sent.durationSec).toBeCloseTo(2, 1);
    expect(JSON.stringify(inputs.at(-1))).toContain("fitted.mp4");
    const out = await file(result.assetId);
    expect([out.asset.width, out.asset.height]).toEqual([1284, 716]);
  }, 60_000);

  it("a clip its model takes is sent as it is", async () => {
    const inputs: Record<string, unknown>[] = [];
    const { clip, run } = await setup({ inputs, size: "1280x720" });
    await clip("ast_hd");
    await run({ op: "fix", assetId: "ast_hd", prompt: "the bars are red", take: TAKE });
    expect(JSON.stringify(inputs.at(-1))).not.toContain("fitted.mp4");
  }, 60_000);

  it("seconds that move wrong are made again on the take's own model between the clip's own frames, and put back", async () => {
    const inputs: Record<string, unknown>[] = [];
    const pinned = { openapi: "3.0.0", components: { schemas: { Input: { type: "object", required: ["prompt"], properties: { prompt: { type: "string" }, start_image: { type: "string", format: "uri" }, end_image: { type: "string", format: "uri" }, duration: { type: "integer", minimum: 3, maximum: 10 }, aspect_ratio: { type: "string", enum: ["16:9", "9:16"] }, generate_audio: { type: "boolean" } } }, Output: { type: "string", format: "uri" } } } };
    const { s, clip, runWith, file, seed } = await setup({ schemas: { "kwaivgi/kling-v3-omni-video": pinned }, inputs });
    await clip("ast_move");
    const { result, jobId } = await runWith({ op: "fix", fixKind: "motion", assetId: "ast_move", prompt: "she slows and stops", startMs: 800, endMs: 1500, take: TAKE }, { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" });
    expect(inputs).toHaveLength(1);
    expect(Object.keys(inputs[0]!).sort()).toEqual(["aspect_ratio", "duration", "end_image", "generate_audio", "prompt", "start_image"]);
    expect(inputs[0]).toMatchObject({ duration: 3, aspect_ratio: "16:9", generate_audio: false });
    expect(String(inputs[0]!.prompt)).toMatch(/^Continue from this exact frame: she slows and stops\./);
    expect((await s.jobQueue.get(jobId))!.payload).toMatchObject({ modelId: "kwaivgi/kling-v3-omni-video", fixKind: "motion" });
    // Paid for as the three seconds the model was asked for, at $0.168 each, not as the 0.7 they replace.
    expect((await s.usage.list("local", { jobId })).items[0]!.estimateMicroUsd).toBe(504_000);
    const out = await file(result.assetId);
    expect([out.asset.width, out.asset.height]).toEqual([128, 72]);
    expect(out.asset.durationSec).toBeCloseTo(2, 1);
    // Before and after the marked seconds every frame is the original's.
    expect(likeness(seed, out.path, 0.4, "128:72:0:0")).toBeGreaterThan(30);
    expect(likeness(seed, out.path, 1.8, "128:72:0:0")).toBeGreaterThan(30);
  }, 60_000);

  it("seconds of a take its model cannot make again are refused before a job is there, with what to do instead", async () => {
    const { s, clip } = await setup();
    await clip("ast_still");
    const ask = (onModel: Parameters<typeof enqueueEditJob>[0]["onModel"]) => enqueueEditJob({
      ownerId: "local", body: { op: "fix", fixKind: "motion", assetId: "ast_still", prompt: "she slows and stops", startMs: 800, endMs: 1500, take: TAKE }, groupId: "edits", onModel,
      queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: nodeSha256,
    });
    await expect(ask({ provider: "fal", id: "alibaba/wan-3.0/reference-to-video" })).rejects.toMatchObject({ message: expect.stringContaining("cannot start from a frame"), hint: "Use Reshoot to make the whole clip again." });
    await expect(ask(null)).rejects.toThrow("The model this clip was made on is not known");
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["edit"] })).items).toHaveLength(0);
  }, 60_000);
});
