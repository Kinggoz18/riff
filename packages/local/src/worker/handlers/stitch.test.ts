import { readFileSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes, createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { afterEach, describe, expect, it } from "vitest";
import { openLocal } from "../../runtime.js";
import { resolveFfmpeg } from "../../ffmpeg/bin.js";
import { jobTmpDir, readFileChunks, writeObjectFile } from "../../ffmpeg/files.js";
import { probeMedia } from "../../ffmpeg/poster.js";
import { ensureEditorSequence } from "../../jobs/sequence-api.js";
import { enqueueEditorExport, reorderEditorShot } from "../../jobs/editor-api.js";
import { enqueueStitchJob } from "../../jobs/stitch-api.js";
import { nodeSha256 } from "../../hash.js";
import { createStitchHandler } from "./stitch.js";
import { resetWorkerForTests } from "../loop.js";
import { clearHandlers } from "../registry.js";

const dirs: string[] = [];
afterEach(async () => {
  resetWorkerForTests();
  clearHandlers();
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "riff-stitch-h-"));
  dirs.push(dir);
  mkdirSync(join(dir, "files"), { recursive: true });
  mkdirSync(join(dir, "tmp"), { recursive: true });
  writeFileSync(join(dir, "secret.key"), randomBytes(32));
  return dir;
}

function makeClip(dir: string, name: string, audio: boolean, color?: string, frequency = 440): string {
  const dest = join(dir, name);
  const args = ["-y", "-f", "lavfi", "-i", color ? `color=c=${color}:d=1:s=64x64:r=25` : "testsrc=duration=1:size=64x64:rate=25"];
  if (audio) args.push("-f", "lavfi", "-i", `sine=frequency=${frequency}:duration=1`);
  args.push("-pix_fmt", "yuv420p", "-shortest", dest);
  const made = spawnSync(resolveFfmpeg(), args, { encoding: "utf8", timeout: 20_000 });
  expect(made.status, made.stderr).toBe(0);
  return dest;
}

const NOW = "2026-01-01T00:00:00.000Z";

async function seedShots(s: ReturnType<typeof openLocal>, clips: Array<{ id: string; file: string }>) {
  await s.repository.saveProject({
    id: "prj_stitch",
    ownerId: "local",
    title: "Short",
    aspectRatio: "16:9",
    world: { logline: "", story: "", scene: null, format: null, shots: [] },
    createdAt: NOW,
    updatedAt: NOW,
  });
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i]!;
    const assetId = `ast_${clip.id}`;
    const key = `assets/local/${assetId}/original.mp4`;
    const info = await s.getStorage().put(key, readFileChunks(clip.file), { contentType: "video/mp4" });
    await s.repository.saveAsset({
      id: assetId,
      ownerId: "local",
      kind: "video",
      source: "generated",
      storageKey: key,
      contentType: "video/mp4",
      bytes: info.bytes,
      width: 64,
      height: 64,
      durationSec: 1,
      posterKey: null,
      createdAt: NOW,
    });
    await s.repository.saveGeneration({
      id: `gen_${clip.id}`,
      ownerId: "local",
      kind: "video",
      prompt: clip.id,
      model: "fake",
      params: { quality: "draft" },
      references: [],
      jobId: null,
      outputAssetId: assetId,
      seed: null,
      createdAt: NOW,
    });
    await s.repository.insertShot({
      id: clip.id,
      projectId: "prj_stitch",
      index: i,
      title: `Shot ${i + 1}`,
      prompt: clip.id,
      durationSec: 1,
      cameraPresetId: null,
      stylePresetId: null,
      startFrom: "blank",
      startImageAssetId: null,
      mood: "",
      lighting: "",
      framing: "",
      cut: i === 0 ? "hard" : "continue",
      references: [],
      latestGenerationId: `gen_${clip.id}`,
      trimInMs: 0,
      trimOutMs: null,
      createdAt: NOW,
      updatedAt: NOW,
    });
  }
}

describe("stitch handler", () => {
  it("joins two clips into one asset", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const a = makeClip(dataDir, "a.mp4", true);
    const b = makeClip(dataDir, "b.mp4", true);
    await seedShots(s, [
      { id: "sht_a", file: a },
      { id: "sht_b", file: b },
    ]);
    const handler = createStitchHandler(() => ({
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      dataDir,
      clock: { now: () => Date.now() },
    }));
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "stitch",
      payload: { projectId: "prj_stitch", shotIds: ["sht_a", "sht_b"], quality: "draft", faststart: true },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["stitch"] });
    expect(claimed).toBeTruthy();
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { assetId: string };
    expect(result.assetId).toMatch(/^ast_/);
    const asset = await s.repository.getAsset(result.assetId);
    expect(asset?.source).toBe("stitch");
    const dest = join(dataDir, "check.mp4");
    await writeObjectFile(s.getStorage(), asset!.storageKey, dest);
    const probe = await probeMedia(dest);
    expect(probe.durationSec).toBeGreaterThan(1.7);
    expect(probe.durationSec).toBeLessThan(2.3);
    const usage = await s.usage.list("local", {});
    expect(usage.items).toEqual([]);
    s.db.close();
  }, 45_000);

  it("a cut of fast action keeps its clips' own frame rate, and any other is joined at the app's", async () => {
    const dataDir = tmp(), s = openLocal({ dataDir, start: false });
    await seedShots(s, [{ id: "sht_a", file: makeClip(dataDir, "a.mp4", true) }, { id: "sht_b", file: makeClip(dataDir, "b.mp4", true) }]);
    const handler = createStitchHandler(() => ({ storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, dataDir, clock: { now: () => Date.now() } }));
    const joinedAt = async () => {
      const job = await enqueueStitchJob({ ownerId: "local", projectId: "prj_stitch", groupId: "group", queue: s.jobQueue, repository: s.repository, hash: nodeSha256 });
      const claimed = (await s.jobQueue.claim({ kinds: ["stitch"] }))!;
      expect(claimed.id).toBe(job.id);
      const result = (await handler(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal)) as { assetId: string };
      await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never);
      const dest = join(dataDir, `${job.id}.mp4`);
      await writeObjectFile(s.getStorage(), (await s.repository.getAsset(result.assetId))!.storageKey, dest);
      return Math.round((await probeMedia(dest)).fps ?? 0);
    };
    expect(await joinedAt()).toBe(30);
    await s.repository.updateShot("sht_a", { spec: { angles: [{ sec: 1, action: "Mara vaults the wall" }] } as never });
    // One shot of talk among them, and the cut is as it was: the finished join is the one that is used.
    expect((await enqueueStitchJob({ ownerId: "local", projectId: "prj_stitch", groupId: "group", queue: s.jobQueue, repository: s.repository, hash: nodeSha256 })).status).toBe("succeeded");
    await s.repository.updateShot("sht_b", { spec: { angles: [{ sec: 1, action: "The blade lands" }] } as never });
    expect(await joinedAt()).toBe(25);
    s.db.close();
  }, 60_000);

  it("finishing evens out loudness and is recorded; off leaves the export alone", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const a = makeClip(dataDir, "a.mp4", true);
    const b = makeClip(dataDir, "b.mp4", true, "red", 330);
    await seedShots(s, [{ id: "sht_a", file: a }, { id: "sht_b", file: b }]);
    const handler = createStitchHandler(() => ({ storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, dataDir, clock: { now: () => Date.now() }, log: s.log }));
    const lufs = async (assetId: string) => {
      const asset = await s.repository.getAsset(assetId);
      const dest = join(dataDir, `${assetId}.mp4`);
      await writeObjectFile(s.getStorage(), asset!.storageKey, dest);
      const r = spawnSync(resolveFfmpeg(), ["-hide_banner", "-nostats", "-i", dest, "-af", "ebur128", "-f", "null", "-"], { encoding: "utf8" });
      return Number(/I:\s+(-?\d+(?:\.\d+)?)\s+LUFS/.exec(r.stderr.slice(r.stderr.lastIndexOf("Summary:")))![1]);
    };
    const run = async (finish?: unknown) => {
      await s.jobQueue.enqueue({ ownerId: "local", kind: "stitch", payload: { projectId: "prj_stitch", shotIds: ["sht_a", "sht_b"], quality: "draft", faststart: true, ...(finish ? { finish } : {}) }, idempotencyKey: `finish-${JSON.stringify(finish ?? "off")}` });
      const claimed = (await s.jobQueue.claim({ kinds: ["stitch"] }))!;
      const ctx = { queue: s.jobQueue, heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) };
      const result = (await handler(claimed, ctx, new AbortController().signal)) as { assetId: string };
      return { jobId: claimed.id, assetId: result.assetId };
    };
    const off = await run();
    const on = await run({ mode: "off", steps: { loudness: true } });
    expect((await s.log.list(off.jobId)).some((row) => row.action === "finish")).toBe(false);
    const row = (await s.log.list(on.jobId)).find((entry) => entry.action === "finish");
    expect(row?.detail).toMatchObject({ applied: ["loudness"] });
    const [before, after] = [await lufs(off.assetId), await lufs(on.assetId)];
    expect(Math.abs(after - -14)).toBeLessThan(Math.abs(before - -14));
    s.db.close();
  }, 90_000);

  it("applies shot trims before the join", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const a = makeClip(dataDir, "a.mp4", false);
    await seedShots(s, [{ id: "sht_a", file: a }]);
    await s.repository.updateShot("sht_a", { trimInMs: 0, trimOutMs: 400, updatedAt: NOW });
    const handler = createStitchHandler(() => ({
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      dataDir,
      clock: { now: () => Date.now() },
    }));
    await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "stitch",
      payload: { projectId: "prj_stitch", shotIds: ["sht_a"], quality: "draft", faststart: true },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["stitch"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { assetId: string };
    const asset = await s.repository.getAsset(result.assetId);
    const dest = join(dataDir, "trimmed.mp4");
    await writeObjectFile(s.getStorage(), asset!.storageKey, dest);
    const probe = await probeMedia(dest);
    expect(probe.durationSec).toBeGreaterThan(0.25);
    expect(probe.durationSec).toBeLessThan(0.7);
    s.db.close();
  }, 45_000);

  it("export finishes with a downloadable nonempty file matching trims/audio", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const a = makeClip(dataDir, "a.mp4", true);
    const b = makeClip(dataDir, "b.mp4", true);
    await seedShots(s, [
      { id: "sht_a", file: a },
      { id: "sht_b", file: b },
    ]);
    await s.repository.updateShot("sht_a", { trimInMs: 0, trimOutMs: 400, updatedAt: NOW });
    const handler = createStitchHandler(() => ({
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      dataDir,
      clock: { now: () => Date.now() },
    }));
    const queued = await enqueueEditorExport({ ownerId: "local", groupId: "export-snapshot", queue: s.jobQueue, repository: s.repository, hash: nodeSha256 });
    const frozen = structuredClone(queued.payload);
    await s.repository.updateShot("sht_a", { trimInMs: 0, trimOutMs: 900, updatedAt: NOW });
    const claimed = await s.jobQueue.claim({ kinds: ["stitch"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const result = (await handler(claimed!, ctx, new AbortController().signal)) as { assetId: string };
    const asset = await s.repository.getAsset(result.assetId);
    expect(asset?.bytes).toBeGreaterThan(1000);
    const dest = join(dataDir, "export.mp4");
    await writeObjectFile(s.getStorage(), asset!.storageKey, dest);
    expect(statSync(dest).size).toBeGreaterThan(1000);
    const probe = await probeMedia(dest);
    expect(probe.hasAudio).toBe(true);
    expect(probe.durationSec).toBeGreaterThan(1.1);
    expect(probe.durationSec).toBeLessThan(1.7);
    const hash = createHash("sha256").update(readFileSync(dest)).digest("hex");
    await reorderEditorShot({ ownerId: "local", shotId: "sht_b", toIndex: 0, repository: s.repository });
    await s.repository.updateShot("sht_a", { trimInMs: 200, trimOutMs: 300, latestGenerationId: "gen_sht_b", updatedAt: NOW });
    expect((await s.jobQueue.get(queued.id))!.payload).toEqual(frozen);
    await s.jobQueue.complete(claimed!.id, claimed!.claimToken, result);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "stitch", payload: frozen });
    const replay = await s.jobQueue.claim({ kinds: ["stitch"] });
    const replayResult = await handler(replay!, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(replay!.id, replay!.claimToken, update) }, new AbortController().signal) as { assetId: string };
    const replayAsset = await s.repository.getAsset(replayResult.assetId);
    const second = join(dataDir, "export-after-edit.mp4");
    await writeObjectFile(s.getStorage(), replayAsset!.storageKey, second);
    expect(createHash("sha256").update(readFileSync(second)).digest("hex")).toBe(hash);
    s.db.close();
  }, 45_000);

  it("cancel leaves no temp dir", async () => {
    const dataDir = tmp();
    const s = openLocal({ dataDir, start: false });
    const a = makeClip(dataDir, "a.mp4", false);
    await seedShots(s, [{ id: "sht_a", file: a }]);
    const handler = createStitchHandler(() => ({
      storage: s.getStorage(),
      artifacts: s.getArtifacts(),
      repository: s.repository,
      dataDir,
      clock: { now: () => Date.now() },
    }));
    const job = await s.jobQueue.enqueue({
      ownerId: "local",
      kind: "stitch",
      payload: { projectId: "prj_stitch", shotIds: ["sht_a"], quality: "draft", faststart: false },
    });
    const claimed = await s.jobQueue.claim({ kinds: ["stitch"] });
    const ctx = {
      queue: s.jobQueue,
      heartbeat: (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) =>
        s.jobQueue.heartbeat(claimed!.id, claimed!.claimToken, update),
    };
    const ac = new AbortController();
    ac.abort();
    await expect(handler(claimed!, ctx, ac.signal)).rejects.toMatchObject({ code: "cancelled" });
    const { existsSync } = await import("node:fs");
    expect(existsSync(jobTmpDir(dataDir, job.id))).toBe(false);
    s.db.close();
  }, 30_000);
});


it("exports and replays independent split/duplicate ranges after restart and source-row deletion", async () => {
  const dataDir = tmp();
  let s = openLocal({ dataDir, start: false });
  const a = makeClip(dataDir, "a.mp4", true, "red", 440);
  const b = makeClip(dataDir, "b.mp4", false, "green");
  const c = makeClip(dataDir, "c.mp4", true, "blue", 880);
  await seedShots(s, [{ id: "sht_a", file: a }, { id: "sht_b", file: b }, { id: "sht_c", file: c }]);
  const originalHash = createHash("sha256").update(readFileSync(a)).digest("hex");
  let sequence = await ensureEditorSequence({ ownerId: "local", projectId: "prj_stitch", repository: s.repository });
  const change = async (edit: import("@riff/core").SequenceEdit) => { sequence = await s.repository.changeSequence("local", "prj_stitch", sequence.revision, edit); };
  await change({ action: "remove", clipId: "sht_b" });
  await change({ action: "split", clipId: "sht_a", newId: "tail", atMs: 400 });
  await change({ action: "duplicate", clipId: "tail", newId: "copy" });
  await change({ action: "trim", clipId: "copy", trimInMs: 600, trimOutMs: 900 });
  await change({ action: "move", clipId: "sht_c", toIndex: 0 });
  await change({ action: "undo" }); await change({ action: "redo" });
  const queued = await enqueueEditorExport({ ownerId: "local", projectId: "prj_stitch", groupId: "sequence-export", expectedRevision: sequence.revision, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 });
  const frozen = structuredClone(queued.payload);
  expect(frozen.sequenceRevision).toBe(sequence.revision);
  expect(frozen.clips?.map(clip => clip.clipId)).toEqual(["sht_c", "sht_a", "tail", "copy"]);
  await change({ action: "remove", clipId: "tail" });
  await s.repository.deleteAsset("ast_sht_c");
  expect((await s.repository.getAsset("ast_sht_b"))?.id).toBe("ast_sht_b");
  expect((await s.repository.listShots("prj_stitch")).items.map(shot => [shot.id, shot.trimInMs, shot.trimOutMs])).toEqual([["sht_a", 0, null], ["sht_b", 0, null], ["sht_c", 0, null]]);
  s.db.close();
  s = openLocal({ dataDir, start: false });
  expect(await s.repository.getSequence("local", "prj_stitch")).toEqual(sequence);
  await change({ action: "undo" }); await change({ action: "redo" });
  const handler = createStitchHandler(() => ({ storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, dataDir, clock: { now: () => Date.now() } }));
  async function render() {
    const claimed = (await s.jobQueue.claim({ kinds: ["stitch"] }))!;
    const result = await handler(claimed, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal) as { assetId: string };
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    const asset = (await s.repository.getAsset(result.assetId))!;
    const file = join(dataDir, `${result.assetId}.mp4`);
    await writeObjectFile(s.getStorage(), asset.storageKey, file);
    return file;
  }
  const file = await render();
  const probe = await probeMedia(file);
  expect(probe.hasAudio).toBe(true);
  expect(probe.videoDurationSec ?? probe.durationSec).toBeGreaterThan(2.15);
  expect(probe.videoDurationSec ?? probe.durationSec).toBeLessThan(2.5);
  function pixel(at: number) {
    const frame = spawnSync(resolveFfmpeg(), ["-ss", String(at), "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], { timeout: 10_000 });
    expect(frame.status).toBe(0); return frame.stdout;
  }
  expect(pixel(0.1)[2]).toBeGreaterThan(200);
  expect(pixel(1.1)[0]).toBeGreaterThan(200);
  function frequency(at: number) {
    const audio = spawnSync(resolveFfmpeg(), ["-ss", String(at), "-i", file, "-t", "0.2", "-vn", "-ac", "1", "-ar", "16000", "-f", "s16le", "-"], { timeout: 10_000 });
    expect(audio.status).toBe(0);
    let crossings = 0;
    for (let i = 2; i < audio.stdout.length; i += 2) if ((audio.stdout.readInt16LE(i) >= 0) !== (audio.stdout.readInt16LE(i - 2) >= 0)) crossings++;
    return crossings / (audio.stdout.length / 2 / 16000 * 2);
  }
  expect(frequency(0.15)).toBeGreaterThan(800); expect(frequency(0.15)).toBeLessThan(950);
  expect(frequency(1.15)).toBeGreaterThan(400); expect(frequency(1.15)).toBeLessThan(500);
  const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
  await s.jobQueue.enqueue({ ownerId: "local", kind: "stitch", payload: frozen });
  const replay = await render();
  expect(createHash("sha256").update(readFileSync(replay)).digest("hex")).toBe(hash);
  expect(createHash("sha256").update(readFileSync(a)).digest("hex")).toBe(originalHash);
  s.db.close();
}, 45_000);

it("freezes the acknowledged delivery canvas across edits, restart and export replay", async () => {
  const dataDir = tmp();
  let s = openLocal({ dataDir, start: false });
  const a = makeClip(dataDir, "canvas-source.mp4", true, "red", 660);
  await seedShots(s, [{ id: "canvas-shot", file: a }]);
  const sourceHash = createHash("sha256").update(readFileSync(a)).digest("hex");
  const initial = await ensureEditorSequence({ ownerId: "local", projectId: "prj_stitch", repository: s.repository });
  const sequence = await s.repository.changeSequence("local", "prj_stitch", initial.revision, { action: "canvas", canvas: { width: 80, height: 100, fit: "pad" } });
  const { readEditor } = await import("../../jobs/editor-api.js");
  const view = await readEditor({ ownerId: "local", projectId: "prj_stitch", repository: s.repository, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, qa: s.qa });
  expect(view.canvas).toEqual(sequence.canvas);
  await expect(enqueueEditorExport({ ownerId: "local", projectId: "prj_stitch", groupId: "canvas-stale", expectedRevision: initial.revision, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 })).rejects.toMatchObject({ code: "conflict" });
  const queued = await enqueueEditorExport({ ownerId: "local", projectId: "prj_stitch", groupId: "canvas-export", expectedRevision: sequence.revision, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 });
  const frozen = structuredClone(queued.payload);
  expect(frozen.canvas).toEqual(sequence.canvas);
  await s.repository.changeSequence("local", "prj_stitch", sequence.revision, { action: "canvas", canvas: { width: 160, height: 90, fit: "crop" } });
  s.db.close();
  s = openLocal({ dataDir, start: false });
  const handler = createStitchHandler(() => ({ storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, dataDir, clock: { now: () => Date.now() } }));
  const render = async () => {
    const claimed = (await s.jobQueue.claim({ kinds: ["stitch"] }))!;
    const result = await handler(claimed, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal) as { assetId: string };
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    const asset = (await s.repository.getAsset(result.assetId))!;
    const file = join(dataDir, `${asset.id}.mp4`);
    await writeObjectFile(s.getStorage(), asset.storageKey, file);
    expect([asset.width, asset.height]).toEqual([80, 100]);
    const probe = await probeMedia(file);
    expect(probe.hasAudio).toBe(true);
    expect(probe.durationSec).toBeCloseTo(1, 1);
    const picture = spawnSync(resolveFfmpeg(), ["-v", "error", "-ss", "0.3", "-i", file, "-frames:v", "1", "-f", "rawvideo", "-pix_fmt", "rgb24", "pipe:1"]);
    expect(picture.status).toBe(0);
    expect(Math.max(...picture.stdout.subarray(0, 3))).toBeLessThan(12);
    expect(picture.stdout[(50 * 80 + 40) * 3]).toBeGreaterThan(200);
    return createHash("sha256").update(readFileSync(file)).digest("hex");
  };
  try {
    const firstHash = await render();
    expect((await s.jobQueue.get(queued.id))?.payload).toEqual(frozen);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "stitch", payload: frozen });
    expect(await render()).toBe(firstHash);
    expect(createHash("sha256").update(readFileSync(a)).digest("hex")).toBe(sourceHash);
    expect((await s.repository.getSequence("local", "prj_stitch"))?.canvas).toEqual({ width: 160, height: 90, fit: "crop" });
  } finally { s.db.close(); }
}, 30_000);
