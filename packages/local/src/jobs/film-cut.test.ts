import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createHash, randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { filmCut, picksForTier, type ClaimedJob, type Job, type StitchPayload, type VideoPayload } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createVideoHandler } from "../worker/handlers/video.js";
import { enqueueRenderScope } from "./plan-api.js";
import { addPlannerShot } from "./shot-authoring.js";
import { enqueuePlannerHd, enqueueStitchJob, reconcilePlannerFinals } from "./stitch-api.js";
import { forgetRoutes } from "./shot-route.js";
import { stopPlannerWork } from "./stop-work.js";

/** A film of three shots, taken from its drafts to HD with the fake provider: one from a picture, one that carries on from it, one from its words alone. */
const dirs: string[] = [];
afterEach(() => { forgetRoutes(); resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

async function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-film-cut-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v4.5-preview", videoFinal: "replicate:kwaivgi/kling-v4.5-preview" });
  s.settings.set("autoTagNewItems", false);
  s.settings.set("qa", { ...s.settings.getQa(), checkEveryDraft: false });
  const client = createFakeProvider({ kind: "replicate" });
  const handler = createVideoHandler((() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, gates: s.gates, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => {},
    clientFor: () => ({ pick: { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" }, client }) })) as never);
  const common = { ownerId: "local", groupId: "film-cut", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256, storage: s.getStorage(), dataDir, gates: s.gates };

  const picture = "ast_START"; const bytes = fakeStillBytes(); const key = "assets/local/ast_start/original.png";
  await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
  await s.repository.saveAsset({ id: picture, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 640, height: 360, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
  const made = [];
  for (const prompt of ["A ferry leaves the harbour.", "It passes the lighthouse.", "Night. Rain on an empty pier."]) made.push(await addPlannerShot({ ownerId: "local", repository: s.repository, prompt }));
  const projectId = made[0]!.projectId, [ferry, passes, night] = made.map((shot) => shot.id) as [string, string, string];
  await s.repository.updateShot(ferry, { startFrom: "image", startImageAssetId: picture, cut: "hard", durationSec: 5 });
  await s.repository.updateShot(passes, { startFrom: "previous", startImageAssetId: null, cut: "continue", durationSec: 5 });
  await s.repository.updateShot(night, { startFrom: "blank", startImageAssetId: null, cut: "hard", durationSec: 5 });

  const jobs = async () => (await s.jobQueue.list({ ownerId: "local" }, { limit: 200 })).items;
  const shots = async () => (await s.repository.listShots(projectId, { limit: 50 })).items;
  /** Runs the clip that is waiting, which may start the next one. */
  const clip = async () => finish((await s.jobQueue.claim({ kinds: ["video"] }))!);
  async function finish(claimed: ClaimedJob): Promise<Job<VideoPayload>> {
    const result = await handler(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never);
    return (await s.jobQueue.get(claimed.id)) as Job<VideoPayload>;
  }
  /** Runs clips until none is waiting. */
  async function clips(): Promise<Array<Job<VideoPayload>>> {
    const out: Array<Job<VideoPayload>> = [];
    while ((await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] }, { limit: 1 })).items.length) out.push(await clip());
    return out;
  }
  /** Finishes the join that is waiting, and uses it as someone does in Review. */
  async function joined(): Promise<Job<StitchPayload>> {
    const claimed = (await s.jobQueue.claim({ kinds: ["stitch"] }))!;
    const sha = createHash("sha256").update(claimed.id).digest("hex");
    await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: `ast_${claimed.id}`, artifactSha256: sha } as never);
    await s.gates.approve(claimed.id, "use-take", sha);
    return (await s.jobQueue.get(claimed.id)) as Job<StitchPayload>;
  }
  const told = (list: Array<Job<VideoPayload>>) => list.map((job) => [job.payload.shotId, job.payload.quality]);
  const fileOf = (job: Job | undefined) => (job?.result as { assetId?: string } | undefined)?.assetId;
  return { s, common, projectId, ferry, passes, night, jobs, shots, clip, clips, finish, joined, told, fileOf };
}

describe("a film from its drafts to HD, and one shot changed after it", () => {
  it("makes every shot in HD, one that starts from its words alone included, then only the shot that changed", async () => {
    const t = await setup();
    const { common, projectId, ferry, passes, night, told } = t;
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "all" }, joinAfter: false });
    const drafts = await t.clips();
    expect(told(drafts).sort()).toEqual([[ferry, "draft"], [passes, "draft"], [night, "draft"]].sort());
    await enqueueStitchJob({ ...common, projectId });
    const cut = await t.joined();
    expect(filmCut(await t.shots(), await t.jobs())).toMatchObject({ current: { id: cut.id }, finished: false });

    // HD goes from shot to shot, and does not stop at the one with no picture to start from.
    await enqueuePlannerHd({ ...common, projectId });
    const finals = await t.clips();
    expect(told(finals)).toEqual([[ferry, "final"], [passes, "final"], [night, "final"]]);
    expect(finals[2]!.payload.startImageAssetId).toBeNull();
    expect(await reconcilePlannerFinals({ ...common })).toBe(1);
    const film = await t.joined();
    expect(film.payload.clips!.map((clip) => clip.assetId)).toEqual(finals.map(t.fileOf));
    expect(filmCut(await t.shots(), await t.jobs())).toMatchObject({ current: { id: film.id }, finished: true });

    // The middle shot is made again. The film on hand no longer holds it, so HD waits for the cut to be joined again.
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "shots", shotIds: [passes] }, joinAfter: false, confirmRerender: true });
    const [again] = await t.clips();
    expect(again!.payload).toMatchObject({ shotId: passes, quality: "draft" });
    expect(filmCut(await t.shots(), await t.jobs())).toEqual({ current: null, changed: [passes], finished: false });
    await expect(enqueuePlannerHd({ ...common, projectId })).rejects.toThrow("Shot 2 changed since the cut was joined.");
    await enqueueStitchJob({ ...common, projectId });
    const second = await t.joined();
    expect(second.payload.clips!.map((clip) => clip.assetId)).toEqual([t.fileOf(finals[0]), t.fileOf(again), t.fileOf(finals[2])]);

    // Only that shot is made in HD, and it is joined with the two that were.
    await enqueuePlannerHd({ ...common, projectId });
    const last = await t.clips();
    expect(told(last)).toEqual([[passes, "final"]]);
    expect(await reconcilePlannerFinals({ ...common })).toBe(1);
    const done = await t.joined();
    expect(done.payload).toMatchObject({ quality: "final", shotIds: [ferry, passes, night] });
    expect(done.payload.clips!.map((clip) => clip.assetId)).toEqual([t.fileOf(finals[0]), t.fileOf(last[0]), t.fileOf(finals[2])]);
    expect(filmCut(await t.shots(), await t.jobs())).toMatchObject({ current: { id: done.id }, finished: true });
    t.s.db.close();
  }, 120_000);

  it("carries a shot on from the clip right before it, also when that one was in HD already", async () => {
    const t = await setup();
    const { common, projectId, ferry, passes, night } = t;
    await t.s.repository.updateShot(night, { startFrom: "previous", cut: "continue" });
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "all" }, joinAfter: false });
    await t.clips(); await enqueueStitchJob({ ...common, projectId }); await t.joined();
    await enqueuePlannerHd({ ...common, projectId });
    const finals = await t.clips(); await reconcilePlannerFinals({ ...common }); await t.joined();
    // The first and the last are made again; the one between them stays as it is, in HD.
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "shots", shotIds: [ferry] }, joinAfter: false, confirmRerender: true }); await t.clips();
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "shots", shotIds: [night] }, joinAfter: false, confirmRerender: true }); await t.clips();
    await enqueueStitchJob({ ...common, projectId }); await t.joined();
    await enqueuePlannerHd({ ...common, projectId });
    const last = await t.clips();
    expect(t.told(last)).toEqual([[ferry, "final"], [night, "final"]]);
    const middle = await t.s.repository.getGeneration((await t.shots()).find((shot) => shot.id === passes)!.latestGenerationId!);
    expect(middle!.jobId).toBe(finals[1]!.id);
    expect(last[1]!.payload.startImageAssetId).toBe((middle!.params as { lastAssetId: string }).lastAssetId);
    t.s.db.close();
  }, 120_000);

  it("makes only the shots asked for in HD, and joins the film once every shot is", async () => {
    const t = await setup();
    const { common, projectId, ferry, passes, night, told } = t;
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "all" }, joinAfter: false });
    const drafts = await t.clips(); await enqueueStitchJob({ ...common, projectId }); await t.joined();
    // The second shot carries on from the first, which stays a draft: it starts on that draft's own last frame.
    await enqueuePlannerHd({ ...common, projectId, shotIds: [passes] });
    const one = await t.clips();
    expect(told(one)).toEqual([[passes, "final"]]);
    const before = await t.s.repository.getGeneration((drafts.find((job) => job.payload.shotId === ferry)!.result as unknown as { generationId: string }).generationId);
    expect(one[0]!.payload.startImageAssetId).toBe((before!.params as { lastAssetId: string }).lastAssetId);
    expect(await reconcilePlannerFinals({ ...common })).toBe(0);
    await expect(enqueuePlannerHd({ ...common, projectId, shotIds: [passes] })).rejects.toThrow("Shot 2 is in HD already.");
    await expect(enqueuePlannerHd({ ...common, projectId, shotIds: ["shot_nobody"] })).rejects.toThrow("A chosen shot was not found.");
    // The other two asked for: nothing is left a draft, so the film is joined with the one made before.
    await enqueuePlannerHd({ ...common, projectId, shotIds: [ferry, night] });
    const rest = await t.clips();
    expect(told(rest)).toEqual([[ferry, "final"], [night, "final"]]);
    expect(await reconcilePlannerFinals({ ...common })).toBe(1);
    const film = await t.joined();
    expect(film.payload.clips!.map((clip) => clip.assetId)).toEqual([rest[0], one[0], rest[1]].map(t.fileOf));
    expect(filmCut(await t.shots(), await t.jobs())).toMatchObject({ current: { id: film.id }, finished: true });
    t.s.db.close();
  }, 120_000);

  it("carries on after a clip of the HD run failed, and never starts a second run beside one that is going", async () => {
    const t = await setup();
    const { common, projectId, ferry, passes, night } = t;
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "all" }, joinAfter: false });
    await t.clips(); await enqueueStitchJob({ ...common, projectId }); await t.joined();
    const fail = async () => { const claimed = (await t.s.jobQueue.claim({ kinds: ["video"] }))!; await t.s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "provider_error", message: "It could not be made.", hint: "" } as never, { retry: false }); return claimed as Job<VideoPayload>; };

    // The very first clip fails: asking again makes it, rather than answering with the one that failed.
    await enqueuePlannerHd({ ...common, projectId });
    const lost = await fail();
    const second = await enqueuePlannerHd({ ...common, projectId });
    expect(second.id).not.toBe(lost.id);
    expect((await enqueuePlannerHd({ ...common, projectId })).id).toBe(second.id);

    // Then the second shot's fails, after the first was made: the next run makes the two that are left, and joins all three.
    const first = await t.clip();
    expect([first.id, first.payload.shotId]).toEqual([second.id, ferry]);
    expect((await fail()).payload.shotId).toBe(passes);
    expect(filmCut(await t.shots(), await t.jobs()).current).not.toBeNull();
    await enqueuePlannerHd({ ...common, projectId });
    const rest = await t.clips();
    expect(t.told(rest)).toEqual([[passes, "final"], [night, "final"]]);
    expect(await reconcilePlannerFinals({ ...common })).toBe(1);
    const film = await t.joined();
    expect(film.payload.clips!.map((clip) => clip.assetId)).toEqual([first, ...rest].map(t.fileOf));
    expect(filmCut(await t.shots(), await t.jobs())).toMatchObject({ current: { id: film.id }, finished: true });
    await expect(enqueuePlannerHd({ ...common, projectId })).rejects.toThrow("Every clip in this film is in HD already.");
    t.s.db.close();
  }, 120_000);

  it("ends the run when the person presses Stop: the clip being made finishes, and no other is started or paid for", async () => {
    const t = await setup();
    const { common, projectId, ferry, passes, night } = t;
    /** Stop, pressed while a clip is being made. */
    const stopWhileMaking = async () => { const claimed = (await t.s.jobQueue.claim({ kinds: ["video"] }))!; await new Promise((done) => setTimeout(done, 5)); const stopped = await stopPlannerWork({ ownerId: "local", projectId, queue: t.s.jobQueue, repository: t.s.repository }); await new Promise((done) => setTimeout(done, 5)); return { stopped, made: await t.finish(claimed) }; };

    // Drafts: the second shot carries on from the first, so it is only asked for when the first is done.
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "all" }, joinAfter: false });
    const draft = await stopWhileMaking();
    expect([draft.stopped, draft.made.status]).toEqual([1, "succeeded"]);
    expect(await t.clips()).toEqual([]);
    // Asked for again, the shots that are missing are made, and the run goes on to its end.
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "shots", shotIds: [ferry, passes, night].filter((id) => id !== draft.made.payload.shotId) }, joinAfter: false });
    await t.clips(); await enqueueStitchJob({ ...common, projectId }); await t.joined();

    // HD, one shot after another: stopped at the first, the other two are neither made nor joined.
    await enqueuePlannerHd({ ...common, projectId });
    const hd = await stopWhileMaking();
    expect([hd.made.payload.shotId, hd.made.payload.quality]).toEqual([ferry, "final"]);
    expect(await t.clips()).toEqual([]);
    expect(await reconcilePlannerFinals({ ...common })).toBe(0);
    await enqueuePlannerHd({ ...common, projectId });
    expect(t.told(await t.clips())).toEqual([[passes, "final"], [night, "final"]]);
    t.s.db.close();
  }, 120_000);
});
