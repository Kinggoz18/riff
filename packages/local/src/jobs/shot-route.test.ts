import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { angleWords, picksForTier, shotPromptRoom, withinHd, type ReferenceUse, type VideoPayload } from "@riff/core";
import { fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { addPlannerShot } from "./shot-authoring.js";
import { enqueueRenderScope, enqueueShotOne, patchPlannerShot } from "./plan-api.js";
import { forgetRoutes, refreshShotRoutes, routeLines, routeRefusal, routeShot, splitPlannerShots, type RouteEnv } from "./shot-route.js";

const dirs: string[] = [];
beforeEach(() => forgetRoutes());
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

/**
 * The fake catalog holds models that differ the way real ones do, and the tests pick them by what they take:
 * - NO_START: takes pictures as references only, no start frame, lists no lengths (today's default draft model).
 * - START_LIST: takes a start frame, lengths are a fixed list from 3 s, four pictures.
 * - START_FROM_4: takes a start frame, lengths from 4 s, seven pictures.
 * - RANGE: takes a start frame, lengths are a range from 3 to 30 s.
 * - FEW: takes a start frame, three lengths only (4, 6, 8 s).
 */
const NO_START = "fal:alibaba/wan-3.0/reference-to-video";
const START_LIST = "fal:fal-ai/kling-video/o3/standard/reference-to-video";
const START_FROM_4 = "fal:bytedance/seedance-2.0/fast/reference-to-video";
const RANGE = "replicate:kwaivgi/kling-v4.0";
const FEW = "replicate:google/veo-3.1";

function setup(videoPreview = NO_START) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-shot-route-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview }); s.settings.set("autoTagNewItems", false);
  const env: RouteEnv = { settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local" };
  const send = { ownerId: "local", groupId: "route", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256, storage: s.getStorage(), dataDir };
  async function picture(id: string) {
    const bytes = fakeStillBytes(); const key = `assets/local/${id}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    return id;
  }
  const refs = async (count: number): Promise<ReferenceUse[]> => { const out: ReferenceUse[] = []; for (let i = 0; i < count; i++) out.push({ source: { type: "asset", id: await picture(`ast_ref${i}`) }, role: "scene", strength: 0.7 }); return out; };
  async function shot(prompt: string, durationSec: number, projectId?: string) {
    const made = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt, ...(projectId ? { projectId } : {}) });
    await patchPlannerShot({ ownerId: "local", shotId: made.id, patch: { durationSec, cut: "hard" }, repository: s.repository });
    await s.repository.updateShot(made.id, { startFrom: "image", startImageAssetId: await picture(`ast_start_${made.id.slice(-6).toLowerCase()}`) });
    return (await s.repository.getShot(made.id))!;
  }
  const useModel = (videoPreview: string) => { s.settings.set("modelRoles", { ...s.settings.getModelRoles(), videoPreview }); forgetRoutes(); };
  return { s, env, send, picture, refs, shot, useModel };
}

describe("the model a shot is really made on", () => {
  it("a pictured shot on a draft model with no start frame goes to one that takes it, and says why", async () => {
    const t = setup();
    const route = await routeShot(t.env, { startFrame: true, references: [], durationSec: 2 });
    expect(route.requested).toBe(NO_START);
    expect(route.model).toBe(START_LIST);
    expect(route.reason).toMatch(/does not accept a start frame$/);
    // The length is fitted to the model the shot goes to: its shortest clip is 3 s.
    expect(route.durationSec).toBe(3);
    expect(route.limits).toMatchObject({ min: 3, max: 15 });
    expect(route.problem).toBeNull();
    t.s.db.close();
  }, 30_000);

  it("a shot with no start frame stays on the Settings model at its own length", async () => {
    const t = setup();
    const route = await routeShot(t.env, { startFrame: false, references: [], durationSec: 2 });
    expect(route).toMatchObject({ model: NO_START, reason: null, durationSec: 2, problem: null, via: "settings" });
    t.s.db.close();
  }, 30_000);

  it("fits a range and a fixed list of lengths, each from the model's own schema", async () => {
    const range = setup(RANGE);
    expect(await routeShot(range.env, { startFrame: true, references: [], durationSec: 2 })).toMatchObject({ model: RANGE, durationSec: 3, reason: null });
    expect(await routeShot(range.env, { startFrame: true, references: [], durationSec: 22 })).toMatchObject({ model: RANGE, durationSec: 22 });
    range.s.db.close();
    const few = setup(FEW);
    expect(await routeShot(few.env, { startFrame: true, references: [], durationSec: 5 })).toMatchObject({ model: FEW, durationSec: 6 });
    expect(await routeShot(few.env, { startFrame: true, references: [], durationSec: 2 })).toMatchObject({ model: FEW, durationSec: 4 });
    few.s.db.close();
  }, 30_000);

  it("follows each model's own picture room: more pictures than the first fallback takes moves on to one with room", async () => {
    const t = setup();
    const four = await routeShot(t.env, { startFrame: true, references: await t.refs(4), durationSec: 5 });
    expect(four.model).toBe(START_LIST);
    const six = await routeShot(t.env, { startFrame: true, references: await t.refs(6), durationSec: 5 });
    expect(six.model).toBe(START_FROM_4);
    // A fallback that changes the shortest clip changes the length the shot is made at.
    expect((await routeShot(t.env, { startFrame: true, references: await t.refs(6), durationSec: 2 })).durationSec).toBe(4);
    t.s.db.close();
  }, 30_000);

  it("a shot longer than the routed model's longest clip is a problem with its fix, never a silent cut", async () => {
    const t = setup(FEW);
    const route = await routeShot(t.env, { startFrame: true, references: [], durationSec: 12 });
    expect(route.problem).toEqual({ message: expect.stringMatching(/makes clips up to 8 s; this shot is 12 s\.$/), fix: "Make it 8 s, or split it into two shots." });
    t.s.db.close();
  }, 30_000);

  it("a blocked shot goes to the layout route, whatever the Settings model", async () => {
    const t = setup(START_LIST);
    const route = await routeShot(t.env, { layout: { durationSec: 5, cuts: [] }, startFrame: false, references: [], durationSec: 5 });
    expect(route.via).toBe("layout");
    expect(route.problem).toBeNull();
    expect(route.durationSec).toBe(5);
    // With no key for a model that takes a guide clip, it is refused with what to do.
    t.s.secrets.delete("fal"); t.s.secrets.delete("replicate"); forgetRoutes();
    const none = await routeShot(t.env, { layout: { durationSec: 5, cuts: [] }, startFrame: false, references: [], durationSec: 5 });
    expect(none.problem?.message).toBe("No available model takes a layout clip for this shot.");
    t.s.db.close();
  }, 30_000);
});

describe("the route is saved on each shot and made again on change", () => {
  it("saves where each shot goes, with why and the length it is made at", async () => {
    const t = setup();
    const a = await t.shot("A boat leaves the harbour", 2);
    await t.shot("The boat meets a storm", 5, a.projectId);
    const summary = await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    expect(summary.problems).toEqual([]);
    expect(summary.routes).toEqual([{ model: START_LIST, name: expect.any(String), shots: [1, 2], reason: expect.stringMatching(/does not accept a start frame$/), via: "settings" }]);
    expect(routeLines(summary)).toEqual([expect.stringMatching(/^2 shots go to .+: .+ does not accept a start frame\.$/)]);
    const saved = (await t.s.repository.getShot(a.id))!.spec!.route!;
    expect(saved).toMatchObject({ model: START_LIST, madeSec: 3 });
    expect(saved.note).toMatch(/^Goes to .+: .+ does not accept a start frame\. Made at 3 s, not 2 s: .+ makes no 2 s clip\.$/);
    // Nothing changed: nothing is written again.
    const before = (await t.s.repository.getShot(a.id))!.updatedAt;
    await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    expect((await t.s.repository.getShot(a.id))!.updatedAt).toBe(before);
    t.s.db.close();
  }, 30_000);

  it("an edit made while the models are asked stays on the shot, beside its route", async () => {
    const t = setup();
    const shot = await t.shot("A courier crosses the street.", 5);
    const edit = { setting: "a wet street at dusk", light: "neon" };
    // The person changes the shot right after the refresh has read it.
    const repository = new Proxy(t.s.repository, { get: (store, name) => name === "listShots"
      ? async (...args: Parameters<typeof store.listShots>) => { const page = await store.listShots(...args); await patchPlannerShot({ ownerId: "local", shotId: shot.id, patch: { spec: edit }, repository: store }); return page; }
      : typeof store[name as keyof typeof store] === "function" ? (store[name as keyof typeof store] as (...args: never[]) => unknown).bind(store) : store[name as keyof typeof store] });
    const seen = await refreshShotRoutes({ ...t.env, repository, projectId: shot.projectId });
    const now = (await t.s.repository.getShot(shot.id))!.spec!;
    expect(now).toMatchObject({ ...edit, route: { model: START_LIST } });
    expect(seen.shots[0]!.spec).toEqual(now);
    t.s.db.close();
  }, 30_000);

  it("a change of Settings model re-checks every shot and says so on the shot", async () => {
    const t = setup();
    const a = await t.shot("A boat leaves the harbour", 3);
    await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    t.useModel(START_FROM_4);
    const summary = await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    expect(summary.routes[0]).toMatchObject({ model: START_FROM_4, reason: null });
    const saved = (await t.s.repository.getShot(a.id))!.spec!.route!;
    expect(saved).toMatchObject({ model: START_FROM_4, madeSec: 4 });
    expect(saved.note).toMatch(/^Now goes to .+ \(was .+\)\. Made at 4 s, not 3 s/);
    // One model for every shot, and it is the one asked for: nothing to say in the confirmation.
    expect(routeLines(summary)).toEqual([]);
    t.s.db.close();
  }, 30_000);

  it("a change of length re-checks the shot, and a shot no model can make is refused by name with its fix", async () => {
    const t = setup(FEW);
    const a = await t.shot("A boat leaves the harbour", 6);
    expect(routeRefusal(await refreshShotRoutes({ ...t.env, projectId: a.projectId }))).toBeNull();
    await patchPlannerShot({ ownerId: "local", shotId: a.id, patch: { durationSec: 12 }, repository: t.s.repository });
    const summary = await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    expect(routeRefusal(summary)).toEqual({ message: expect.stringMatching(/^Shot 1 cannot be made: .+ makes clips up to 8 s; this shot is 12 s\.$/), fix: "Make it 8 s, or split it into two shots." });
    expect((await t.s.repository.getShot(a.id))!.spec!.route).toMatchObject({ problem: true, note: expect.stringContaining("Make it 8 s") });
    t.s.db.close();
  }, 30_000);
});

describe("how much of a shot's words its model is sent", () => {
  const words = (count: number) => `${"The boat turns slowly past the grey harbour wall. ".repeat(Math.ceil(count / 50)).slice(0, count - 1)}.`;

  it("is said for each shot by the model it goes to, and changes with that model", async () => {
    const t = setup();
    const a = await t.shot("A boat leaves the harbour", 5), own = await t.shot("The boat meets a storm", 5, a.projectId);
    const [provider, id] = RANGE.split(":") as ["replicate", string];
    await patchPlannerShot({ ownerId: "local", shotId: own.id, patch: { spec: { model: { provider, id } } }, repository: t.s.repository });
    const rooms = async () => (await refreshShotRoutes({ ...t.env, projectId: a.projectId })).rooms;
    // The Settings model takes no start frame, so the first shot goes to another, whose schema lists 2,500 characters.
    expect(await rooms()).toEqual({ [a.id]: shotPromptRoom(2_500, START_LIST.slice("fal:".length)), [own.id]: shotPromptRoom(null, id) });
    t.useModel(START_FROM_4);
    expect((await rooms())[a.id]).toBe(shotPromptRoom(null, START_FROM_4.slice("fal:".length)));
    // A shot no model can make is sent to none.
    t.s.secrets.delete("fal"); t.s.secrets.delete("replicate"); forgetRoutes();
    expect(await rooms()).toEqual({});
    t.s.db.close();
  }, 30_000);

  it("is the very number its clip is fitted to: that many characters are sent whole, and one more is not", async () => {
    for (const over of [0, 1]) {
      const t = setup(), shot = await t.shot("A boat leaves the harbour", 5);
      const room = (await refreshShotRoutes({ ...t.env, projectId: shot.projectId })).rooms[shot.id]!, told = words(room + over);
      expect(told).toHaveLength(room + over);
      await t.s.repository.updateShot(shot.id, { prompt: told });
      const { payload } = await enqueueShotOne({ ...t.send, projectId: shot.projectId });
      expect((payload as VideoPayload).prompt.includes(told), `${over} over`).toBe(over === 0);
      t.s.db.close();
    }
  }, 30_000);
});

describe("what was not named: mid-project changes and other capabilities", () => {
  it("a key removed mid-project shows on the shot as a problem with what to do, and stops the run before it queues", async () => {
    const t = setup(START_LIST);
    const a = await t.shot("A boat leaves the harbour", 5);
    expect((await refreshShotRoutes({ ...t.env, projectId: a.projectId })).problems).toEqual([]);
    t.s.secrets.delete("fal"); forgetRoutes();
    const summary = await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    expect(summary.problems).toHaveLength(1);
    expect((await t.s.repository.getShot(a.id))!.spec!.route).toMatchObject({ problem: true, model: "" });
    await expect(enqueueRenderScope({ ...t.send, projectId: a.projectId, scope: { kind: "all" }, joinAfter: false })).rejects.toThrow(/^Shot 1 cannot be made: /);
    t.s.db.close();
  }, 30_000);

  it("a project planned before routes were saved gets them on its next read, without claiming anything moved", async () => {
    const t = setup();
    const a = await t.shot("A boat leaves the harbour", 4);
    expect((await t.s.repository.getShot(a.id))!.spec?.route).toBeUndefined();
    await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    const note = (await t.s.repository.getShot(a.id))!.spec!.route!.note!;
    expect(note).toMatch(/^Goes to /);
    expect(note).not.toMatch(/Now goes to/);
    t.s.db.close();
  }, 30_000);

  it("a picture shape the person chose that the routed model cannot make is a problem before the send, not a failed job", async () => {
    const t = setup(START_LIST);
    const a = await t.shot("A boat leaves the harbour", 5);
    const shapes = ["1:1", "4:3", "3:4", "21:9", "9:16", "16:9"] as const;
    const refused: string[] = [];
    for (const aspectRatio of shapes) {
      forgetRoutes();
      const route = await routeShot(t.env, { startFrame: true, references: [], durationSec: 5, aspectRatio, strictOutput: true });
      if (route.problem) refused.push(aspectRatio);
      // The same shape, when it is only a default, never refuses: the model's nearest is used, as the send does.
      forgetRoutes();
      expect((await routeShot(t.env, { startFrame: true, references: [], durationSec: 5, aspectRatio, strictOutput: false })).problem).toBeNull();
    }
    expect(refused.length).toBeGreaterThan(0);
    expect(refused).not.toContain("16:9");
    expect(a.id).toBeTruthy();
    t.s.db.close();
  }, 30_000);
});

describe("faces, HD and the steps after the clip", () => {
  it("a real face in the start picture keeps the shot off a model that takes no real faces, before the send", async () => {
    // START_FROM_4 takes a start frame but no real faces.
    const t = setup(START_FROM_4);
    expect(await routeShot(t.env, { startFrame: true, references: [], durationSec: 5 })).toMatchObject({ model: START_FROM_4, reason: null });
    const faced = await routeShot(t.env, { startFrame: true, references: [], durationSec: 5, faces: true });
    expect(faced.model).not.toBe(START_FROM_4);
    expect(faced.reason).toMatch(/can't take real faces$/);
    // On a shot: the picture is looked at once, the answer is kept with the picture's id, and the route follows it.
    const a = await t.shot("A woman waves at the camera", 5);
    await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    const looked = (await t.s.repository.getShot(a.id))!;
    expect(looked.spec!.pictureFaces).toEqual({ assetId: looked.startImageAssetId, faces: false });
    expect(looked.spec!.route!.model).toBe(START_FROM_4);
    await t.s.repository.updateShot(a.id, { spec: { ...looked.spec, pictureFaces: { assetId: looked.startImageAssetId!, faces: true } } as never });
    forgetRoutes();
    const summary = await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    expect(summary.routes[0]!.reason).toMatch(/can't take real faces$/);
    expect((await t.s.repository.getShot(a.id))!.spec!.route!.note).toMatch(/^Now goes to .+ \(was .+\): .+ can't take real faces\./);
    t.s.db.close();
  }, 30_000);

  it("the HD model is on the shot, and a length it makes differently is said before HD", async () => {
    const t = setup(RANGE);
    t.s.settings.set("modelRoles", { ...t.s.settings.getModelRoles(), videoFinal: FEW }); forgetRoutes();
    const five = await routeShot(t.env, { startFrame: true, references: [], durationSec: 5 });
    expect(five.final).toMatchObject({ model: FEW, note: expect.stringMatching(/^HD on .+ is made at 6 s \(the draft at 5 s\)\.$/) });
    const twelve = await routeShot(t.env, { startFrame: true, references: [], durationSec: 12 });
    expect(twelve.problem).toBeNull();
    expect(twelve.final!.note).toMatch(/^HD on .+ makes clips up to 8 s; this shot is 12 s\.$/);
    // The same model for drafts and HD has nothing to add.
    expect((await routeShot(t.env, { startFrame: true, references: [], durationSec: 6 })).final).toMatchObject({ model: FEW, note: null });
    const a = await t.shot("A boat leaves the harbour", 5);
    await refreshShotRoutes({ ...t.env, projectId: a.projectId });
    const saved = (await t.s.repository.getShot(a.id))!.spec!.route!;
    expect(saved.final).toEqual({ model: FEW, name: expect.any(String) });
    expect(saved.note).toMatch(/HD on .+ is made at 6 s/);
    t.s.db.close();
  }, 30_000);
});

describe("the send follows the route", () => {
  it("a 2 s pictured shot is sent to the model that takes its picture, at a length that model makes, with the reason saved", async () => {
    const t = setup();
    const a = await t.shot("A boat leaves the harbour", 2);
    const job = await enqueueRenderScope({ ...t.send, projectId: a.projectId, scope: { kind: "all" }, joinAfter: false });
    const payload = job.payload as VideoPayload;
    // Fitted to the first model and then moved, this was 2 s on a model that starts at 3 s: no model, and a failure at run time.
    expect(payload.routingError).toBeUndefined();
    expect(payload.model).toBe(START_LIST.slice(4));
    expect(payload.durationSec).toBe(3);
    expect(payload.routeReason).toMatch(/does not accept a start frame$/);
    expect(payload.faceNote).toMatch(/does not accept a start frame, so this take uses /);
    // The shot keeps the length it was planned at; the Editor trims the clip to it.
    expect((await t.s.repository.getShot(a.id))!.durationSec).toBe(2);
    t.s.db.close();
  }, 30_000);

  it("a shot no model can make is refused before anything is queued", async () => {
    const t = setup(FEW);
    const a = await t.shot("A boat leaves the harbour", 12);
    await expect(enqueueRenderScope({ ...t.send, projectId: a.projectId, scope: { kind: "all" }, joinAfter: false })).rejects.toThrow(/Shot 1 cannot be made: .+ makes clips up to 8 s; this shot is 12 s\./);
    expect((await t.s.jobQueue.list({ ownerId: "local", kind: ["video"] }, { limit: 10 })).items).toHaveLength(0);
    t.s.db.close();
  }, 30_000);

  it("a shot's own model stands: it is the route and the send, and nothing is routed in its place", async () => {
    const t = setup(NO_START);
    const picked = { provider: "replicate" as const, id: "kwaivgi/kling-v4.0" };
    const route = await routeShot(t.env, { startFrame: true, references: [], durationSec: 4, model: picked });
    expect(route).toMatchObject({ model: RANGE, via: "shot", problem: null });
    const made = await t.shot("A kettle on a hob", 4);
    await patchPlannerShot({ ownerId: "local", shotId: made.id, patch: { spec: { ...made.spec, model: picked } }, repository: t.s.repository });
    forgetRoutes();
    const routed = await refreshShotRoutes({ ...t.env, projectId: made.projectId });
    expect(routed.shots[0]!.spec!.route!.model).toBe(RANGE);
    const job = await enqueueShotOne({ ...t.send, projectId: made.projectId });
    expect((job.payload as { model: string }).model).toBe("kwaivgi/kling-v4.0");
    // Taken off the shot, it follows Settings again.
    const { model: _gone, ...rest } = (await t.s.repository.getShot(made.id))!.spec as Record<string, unknown>;
    void _gone;
    await patchPlannerShot({ ownerId: "local", shotId: made.id, patch: { spec: rest }, repository: t.s.repository });
    forgetRoutes();
    expect((await refreshShotRoutes({ ...t.env, projectId: made.projectId })).shots[0]!.spec!.route!.model).not.toBe(RANGE);
    t.s.db.close();
  }, 60_000);

  it("a model picked on a shot counts at once, for its draft and its HD, and is never answered with the route it had before", async () => {
    const t = setup(START_LIST);
    const ask = { startFrame: true, references: [], durationSec: 6 };
    const before = await routeShot(t.env, ask);
    expect(before.model).toBe(START_LIST);
    const picked = await routeShot(t.env, { ...ask, model: { provider: "replicate", id: "google/veo-3.1" } });
    expect([picked.model, picked.via]).toEqual([FEW, "shot"]);
    // A take made on a pick is finished on it, so its HD is routed, and priced, there and not on the Settings final model.
    expect(picked.final?.model).toBe(FEW);
    expect(before.final?.model).not.toBe(FEW);
    expect((await routeShot(t.env, ask)).model).toBe(START_LIST);
    t.s.db.close();
  }, 60_000);

  it("a model that makes one length only beside pictures gives the plan that length and no other", async () => {
    const t = setup(START_LIST);
    const veo = { provider: "replicate" as const, id: "google/veo-3.1" };
    expect((await routeShot(t.env, { startFrame: true, references: [], durationSec: 4, model: veo })).limits).toMatchObject({ durations: [4, 6, 8] });
    expect(await routeShot(t.env, { startFrame: true, references: await t.refs(1), durationSec: 4, model: veo })).toMatchObject({ durationSec: 8, limits: { min: 8, max: 8, durations: [8] } });
    t.s.db.close();
  }, 60_000);

  it("a model picked on a shot that cannot make it is a problem on the shot, not a silent move to another model", async () => {
    const t = setup(START_LIST);
    // FEW makes 4, 6 or 8 s only; a 30 s shot is past its longest clip.
    const route = await routeShot(t.env, { startFrame: true, references: [], durationSec: 30, model: { provider: "replicate", id: "google/veo-3.1" } });
    expect(route.model).toBe(FEW);
    expect(route.problem?.fix).toMatch(/Make it 8 s/);
    t.s.db.close();
  }, 60_000);

  it("a blocked shot stays on the layout route and says why it is not on the Settings model", async () => {
    const t = setup(NO_START);
    const route = await routeShot(t.env, { layout: { durationSec: 5, cuts: [] }, startFrame: false, references: [], durationSec: 5 });
    expect(route.via).toBe("layout");
    expect(route.model).not.toBe(NO_START);
    expect(route.reason).toMatch(/a blocked shot is made on a layout model; pick another on the shot/);
    t.s.db.close();
  }, 60_000);
});

describe("a shot longer than its model's clips", () => {
  const THINGS = ["the cup", "a knife", "her coat", "his letter", "the lamp", "a chair", "the keys", "an apple"];
  /** A scene of eight angles of three seconds, planned as one shot on a model with long clips. */
  async function longScene(t: ReturnType<typeof setup>, projectId?: string) {
    const angles = THINGS.map((thing, i) => ({ sec: 3, size: "medium" as const, camera: "eye level", action: `Mara picks up ${thing}`, ...(i === 1 ? { says: ["I kept it."] } : i === 5 ? { says: ["You knew."] } : {}) }));
    const dialogue = [{ who: "Mara", line: "I kept it." }, { who: "Mara", line: "You knew." }];
    const made = await t.shot(`Mara clears the table. Opens with: Mara stands at the table. Motion: ${angleWords(angles, dialogue)}`, 24, projectId);
    return t.s.repository.updateShot(made.id, { cut: "hard", spec: { ...(made.spec ?? {}), subjects: [], beats: angles.map((angle) => angle.action), angles, craft: "drama", camera: { motion: "static" }, sound: { dialogue }, durationSec: 24, aspect: "16:9", purpose: "She tells him.", userText: "" } });
  }
  const all = async (t: ReturnType<typeof setup>, projectId: string) => (await t.s.repository.listShots(projectId, { limit: 50 })).items;

  it("says the longest clip its HD model makes, so a plan is held to both", async () => {
    const t = setup(RANGE); t.s.settings.set("modelRoles", { ...t.s.settings.getModelRoles(), videoFinal: FEW }); forgetRoutes();
    const route = await routeShot(t.env, { startFrame: true, references: [], durationSec: 4 });
    expect(route.limits!.max).toBe(30); expect(route.final!.longest).toBe(8);
    expect(withinHd(route.limits!, route.final!.longest).max).toBe(8);
    t.s.db.close();
  }, 30_000);

  it("is offered a split on a shorter model, and is then made whole, in its place, with every line once", async () => {
    const t = setup(RANGE), first = await longScene(t), after = await t.shot("Tom shuts the door.", 5, first.projectId);
    expect((await refreshShotRoutes({ ...t.env, projectId: first.projectId })).problems).toEqual([]);
    t.useModel(FEW);
    expect((await refreshShotRoutes({ ...t.env, projectId: first.projectId })).problems).toMatchObject([{ shotId: first.id, parts: 4, fix: "Make it 8 s, or split it into 4 shots." }]);
    const { shots } = await splitPlannerShots({ ...t.env, shotIds: [first.id] });
    expect(shots.map((shot) => shot.durationSec)).toEqual([6, 6, 6, 6, 5]);
    expect(shots.map((shot) => shot.index)).toEqual([0, 1, 2, 3, 4]); expect(shots[0]!.id).toBe(first.id); expect(shots[4]!.id).toBe(after.id);
    expect(shots.slice(0, 4).flatMap((shot) => shot.spec!.angles!.map((angle) => angle.action))).toEqual(THINGS.map((thing) => `Mara picks up ${thing}`));
    expect(shots.slice(0, 4).flatMap((shot) => shot.spec!.sound?.dialogue?.map((row) => row.line) ?? [])).toEqual(["I kept it.", "You knew."]);
    // The first keeps its picture. The others open on a cut and wait for their own.
    expect(shots[0]!.startImageAssetId).toBe(first.startImageAssetId);
    for (const shot of shots.slice(1, 4)) expect(shot).toMatchObject({ cut: "hard", startImageAssetId: null, latestGenerationId: null, spec: { craft: "drama", purpose: "She tells him." } });
    expect((await refreshShotRoutes({ ...t.env, projectId: first.projectId })).problems).toEqual([]);
    t.s.db.close();
  }, 30_000);

  it("opens each part on people as the parts before it left them", async () => {
    const t = setup(FEW), first = await longScene(t), GLASS = `all of her clear glass, ${THINGS[3]} glowing inside her`;
    await t.s.repository.updateShot(first.id, { spec: { ...first.spec!, subjects: [{ label: "Mara", action: "", turns: GLASS }] } });
    const { shots } = await splitPlannerShots({ ...t.env, shotIds: [first.id] }), mara = shots.map((shot) => shot.spec!.subjects![0]!);
    // She turns in the fourth of eight angles, two to a part.
    expect(mara).toEqual([{ label: "Mara", action: "" }, { label: "Mara", action: "", turns: GLASS }, { label: "Mara", action: "", changed: GLASS }, { label: "Mara", action: "", changed: GLASS }]);
    t.s.db.close();
  }, 30_000);

  it("parts several at once, each in its own place", async () => {
    const t = setup(FEW), first = await longScene(t), between = await t.shot("Rain on a window.", 4, first.projectId), last = await longScene(t, first.projectId);
    const { shots } = await splitPlannerShots({ ...t.env, shotIds: [last.id, first.id] });
    expect(shots.map((shot) => shot.durationSec)).toEqual([6, 6, 6, 6, 4, 6, 6, 6, 6]);
    expect([shots[0]!.id, shots[4]!.id, shots[5]!.id]).toEqual([first.id, between.id, last.id]);
    t.s.db.close();
  }, 30_000);

  it("changes nothing where a shot fits, is being made, has a clip, has no cut in it, or is somebody else's", async () => {
    const t = setup(FEW), long = await longScene(t), single = await t.shot("Mara walks the length of the beach.", 20, long.projectId);
    const before = JSON.stringify(await all(t, long.projectId));
    // One that cannot be parted stops the ones that can, before anything is written.
    await expect(splitPlannerShots({ ...t.env, shotIds: [long.id, single.id] })).rejects.toThrow(/Shot 2 cannot be split where it cuts/);
    await expect(splitPlannerShots({ ...t.env, shotIds: [long.id], making: new Set([long.id]) })).rejects.toThrow(/is being made/);
    await expect(splitPlannerShots({ ...t.env, ownerId: "someone-else", shotIds: [long.id] })).rejects.toThrow(/was not found/);
    await expect(splitPlannerShots({ ...t.env, shotIds: [] })).rejects.toThrow(/was not found/);
    expect(JSON.stringify(await all(t, long.projectId))).toBe(before);
    t.useModel(RANGE);
    await expect(splitPlannerShots({ ...t.env, shotIds: [long.id] })).rejects.toThrow(/cannot be split/);
    t.s.db.close();
  }, 30_000);
});
