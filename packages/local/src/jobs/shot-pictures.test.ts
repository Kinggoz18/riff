import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { NOBODY_YET_LINE, LOOK_LOCK_LINE, APART_IN_DEPTH_LINE, nextPayload, picksForTier, resolveRole, type ImagePayload, type ProviderClient } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createImageHandler } from "../worker/handlers/image.js";
import { addPlannerShot } from "./shot-authoring.js";
import { keepPlannerJoin, patchPlannerShot, setProjectAspect } from "./plan-api.js";
import { enqueueImageJob } from "./image-api.js";
import { alternateImagePick, continueAfterCastSheets, enqueueMissingPictures, enqueueShotAngle, enqueueShotPicture, enqueueShotPictureModels, enqueueShotPreview, SAME_PEOPLE, SAME_PLACE, ONE_FRAME, FRAME_LINE, CLOSE_BACKGROUND, remakeSplitPicture, placeAnchor, pictureBrief, dayPartOf, scenesApart, useShotPicture } from "./shot-pictures.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-shot-pictures-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false);
  const clients = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) };
  const image = createImageHandler(() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined,
    clientFor: ({ role, roles }) => { const pick = resolveRole(roles, role); return { pick, client: (clients as Record<string, ProviderClient>)[pick.provider]! }; } }));
  const opts = { ownerId: "local", groupId: "pictures", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  async function runImage() {
    const claimed = (await s.jobQueue.claim({ kinds: ["image"] }))!;
    const result = await image(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    return result as { assetIds: string[] };
  }
  async function threeShots() {
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "A lighthouse at dusk" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "The lamp turns on" });
    const third = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "A ship far out" });
    await patchPlannerShot({ ownerId: "local", shotId: third.id, patch: { cut: "hard" }, repository: s.repository });
    return { first, second, third };
  }
  async function upload(id: string) {
    const bytes = fakeStillBytes(); const key = `assets/local/${id}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    return id;
  }
  return { s, opts, runImage, threeShots, upload };
}

describe("shot pictures", () => {
  it("make picture uses useAs first with project aspect", async () => {
    const { s, opts, threeShots } = setup();
    const { first } = await threeShots();
    await setProjectAspect({ ownerId: "local", projectId: first.projectId, aspectRatio: "9:16", repository: s.repository });
    const job = await enqueueShotPicture({ ...opts, shotId: first.id });
    const payload = job.payload as ImagePayload;
    expect(payload).toMatchObject({ useAs: "first", shotPicture: "first", aspectRatio: "9:16", shotId: first.id, projectId: first.projectId, n: 1 });
    expect(payload.prompt).toContain("A lighthouse at dusk");
    // No writing: a model drew a speech bubble from a shot's dialogue.
    expect(payload.prompt).toContain("No text, captions, speech bubbles, labels or signs with words");
    const again = await enqueueShotPicture({ ...opts, shotId: first.id });
    expect(again.id).not.toBe(job.id);
    s.db.close();
  }, 30_000);

  it.each((["low", "medium", "high"] as const).flatMap((tier) => (["fal", "replicate"] as const).map((provider) => [tier, provider] as const)))("a film whose shape was chosen gets its pictures on the %s picture model of %s", async (tier, provider) => {
    const { s, opts, threeShots } = setup();
    s.settings.set("modelRoles", picksForTier(tier, provider));
    const { first } = await threeShots();
    for (const aspectRatio of ["16:9", "9:16"]) {
      await setProjectAspect({ ownerId: "local", projectId: first.projectId, aspectRatio, repository: s.repository });
      expect((await enqueueShotPicture({ ...opts, shotId: first.id })).payload).toMatchObject({ shotPicture: "first", aspectRatio });
    }
    s.db.close();
  }, 30_000);

  it("words written to be shown never reach a picture, and a spoken line is not mistaken for one", async () => {
    const { s, opts } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Two trucks in a car park, one red with 'Marco's Tacos' painted on the side, one blue with 'Lisa's Kitchen'. Marco says \"You stole it.\"" });
    const payload = (await enqueueShotPicture({ ...opts, shotId: shot.id })).payload as ImagePayload;
    expect(payload.prompt).toContain("one red, one blue");
    expect(payload.prompt).not.toMatch(/Tacos|Kitchen|painted/);
    s.db.close();
  }, 30_000);

  it("a picture made with other pictures attached is told it is one frame, and a close shot keeps the place behind it", async () => {
    const { s, opts, runImage, threeShots } = setup();
    const { first, third } = await threeShots();
    const alone = (await enqueueShotPicture({ ...opts, shotId: first.id })).payload as ImagePayload;
    // Nothing is attached to the first picture of a plan, so there is nothing to copy.
    expect(alone.prompt).not.toContain(ONE_FRAME);
    // Every still is the camera's own view, attached pictures or not: how a shot is filmed is never drawn as a thing in it.
    expect(alone.prompt).toContain(FRAME_LINE);
    await runImage();
    const project = (await s.repository.getProject(first.projectId))!;
    const scene = { setting: "a car park with two food trucks", lighting: "golden hour", props: "", colours: "", camera: "" };
    await s.repository.saveProject({ ...project, world: { ...project.world, scene, ...(project.world.memory ? { memory: { ...project.world.memory, scene } } : {}) } });
    await patchPlannerShot({ ownerId: "local", shotId: third.id, patch: { framing: "extreme-close-up" }, repository: s.repository });
    const close = (await enqueueShotPicture({ ...opts, shotId: third.id })).payload as ImagePayload;
    expect(close.references.length).toBeGreaterThan(0);
    expect(close.prompt).toContain(ONE_FRAME);
    expect(close.prompt).toContain(CLOSE_BACKGROUND);
    // The place and its light are said in words on a close shot too.
    expect(close.prompt).toContain("Scene: a car park with two food trucks.");
    expect(close.prompt).toContain("Scene lighting: golden hour.");
    s.db.close();
  }, 30_000);

  it("a picture that came back as two panels is made once more and takes its place, once only", async () => {
    const { s, opts, runImage, threeShots } = setup();
    const { first } = await threeShots();
    const job = await enqueueShotPicture({ ...opts, shotId: first.id });
    const made = (await runImage()).assetIds[0]!;
    const done = { ...(await s.jobQueue.get(job.id))!, result: { ...((await s.jobQueue.get(job.id))!.result as object), split: true } } as never;
    expect(await remakeSplitPicture({ ...opts, job: done })).toBe(true);
    const queued = (await s.jobQueue.list({ ownerId: "local", kind: ["image"], status: ["queued"] }, { limit: 10 })).items;
    expect(queued).toHaveLength(1);
    const again = queued[0]!.payload as ImagePayload;
    expect(again.replaces).toBe(made);
    // The split picture is never the guide for the one that replaces it.
    expect(again.references.some((use) => use.source.id === made)).toBe(false);
    const remade = (await runImage()).assetIds[0]!;
    expect((await s.repository.getShot(first.id))!.startImageAssetId).toBe(remade);
    // The remake is kept however it came back.
    const second = { ...(await s.jobQueue.get(queued[0]!.id))!, result: { assetIds: [remade], split: true } } as never;
    expect(await remakeSplitPicture({ ...opts, job: second })).toBe(false);
    // A picture that is one frame is left alone.
    expect(await remakeSplitPicture({ ...opts, job: { ...(await s.jobQueue.get(job.id))! } as never })).toBe(false);
    s.db.close();
  }, 30_000);

  it("use this picture sets the start image", async () => {
    const { s, opts, runImage, threeShots } = setup();
    const { first } = await threeShots();
    await enqueueShotPicture({ ...opts, shotId: first.id });
    const take1 = (await runImage()).assetIds[0]!;
    expect((await s.repository.getShot(first.id))!.startImageAssetId).toBe(take1);
    await enqueueShotPicture({ ...opts, shotId: first.id });
    const take2 = (await runImage()).assetIds[0]!;
    expect((await s.repository.getShot(first.id))!.startImageAssetId).toBe(take1);
    const used = await useShotPicture({ ownerId: "local", shotId: first.id, assetId: take2, repository: s.repository });
    expect([used.startFrom, used.startImageAssetId, used.latestGenerationId]).toEqual(["image", take2, null]);
    const cleared = await useShotPicture({ ownerId: "local", shotId: first.id, assetId: null, repository: s.repository });
    expect([cleared.startFrom, cleared.startImageAssetId]).toEqual(["blank", null]);
    s.db.close();
  }, 30_000);

  it("a continue shot never stores a start image", async () => {
    const { s, opts, runImage, threeShots, upload } = setup();
    const { first, second, third } = await threeShots();
    await expect(enqueueShotPicture({ ...opts, shotId: second.id })).rejects.toThrow("Shot 2 continues from shot 1.");
    await expect(patchPlannerShot({ ownerId: "local", shotId: second.id, patch: { startImageAssetId: await upload("ast_x") } as never, repository: s.repository })).rejects.toThrow(/hard cut/);
    await useShotPicture({ ownerId: "local", shotId: third.id, assetId: "ast_x", repository: s.repository });
    const back = await patchPlannerShot({ ownerId: "local", shotId: third.id, patch: { cut: "continue" }, repository: s.repository });
    expect([back.startImageAssetId, back.startFrom]).toEqual([null, "previous"]);
    await enqueueShotPicture({ ...opts, shotId: first.id }); await runImage();
    await enqueueShotPreview({ ...opts, shotId: second.id });
    const preview = (await runImage()).assetIds[0]!;
    const shot = (await s.repository.getShot(second.id))!;
    expect([shot.previewAssetId, shot.startImageAssetId, shot.latestGenerationId]).toEqual([preview, null, null]);
    s.db.close();
  }, 30_000);

  it("choosing a picture on a continue shot asks to switch to hard cut", async () => {
    const { s, threeShots, upload } = setup();
    const { second } = await threeShots();
    await upload("ast_pick");
    await expect(useShotPicture({ ownerId: "local", shotId: second.id, assetId: "ast_pick", repository: s.repository })).rejects.toThrow("Use as a hard cut? This shot will start from this picture instead of continuing.");
    expect((await s.repository.getShot(second.id))!.cut).toBe("continue");
    const switched = await useShotPicture({ ownerId: "local", shotId: second.id, assetId: "ast_pick", confirmHardCut: true, repository: s.repository });
    expect([switched.cut, switched.startImageAssetId]).toEqual(["hard", "ast_pick"]);
    s.db.close();
  }, 30_000);

  it("preview is never sent as a start frame", async () => {
    const { s, opts, runImage, threeShots } = setup();
    const { first, second } = await threeShots();
    await expect(enqueueShotPreview({ ...opts, shotId: second.id })).rejects.toThrow("Shot 1 has no picture yet.");
    await enqueueShotPicture({ ...opts, shotId: first.id }); await runImage();
    const job = await enqueueShotPreview({ ...opts, shotId: second.id });
    expect((job.payload as ImagePayload)).toMatchObject({ useAs: "edit", shotPicture: "preview" });
    await runImage();
    const shot = (await s.repository.getShot(second.id))!;
    expect(shot.previewAssetId).toBeTruthy();
    expect(nextPayload({ generationId: "gen_1", lastAssetId: "ast_last" }, shot, null)).toEqual({ startImageAssetId: "ast_last", startFrom: "previous" });
    s.db.close();
  }, 30_000);

  it("a blocked shot is pictured as its empty place, after its layout's people join the cast and get cast pictures", async () => {
    const { s, opts, runImage, upload } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Kemi and Dayo stride down an office corridor, arguing in whispers" });
    const scene = { version: 2, subjects: [{ id: "kemi", label: "Kemi", asset: "person", look: "woman in her late twenties, braids, cream blouse" }, { id: "dayo", label: "Dayo", asset: "person" }, { id: "w", label: "Wall", asset: "wall" }] };
    // It already has a composed picture (people posed in a view of their own): that does not count for a blocked shot.
    await upload("ast_composed");
    await patchPlannerShot({ ownerId: "local", shotId: shot.id, patch: { spec: { blocking: "model", scene } } as never, repository: s.repository });
    await s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: "ast_composed" });
    const first = await enqueueMissingPictures({ ...opts, projectId: shot.projectId });
    // Kemi and Dayo were nobody's cast: they join it, and their cast pictures come first.
    const project = await s.repository.getProject(shot.projectId);
    const cast = project!.world.memory!.cast.map((item) => item.name);
    expect(cast).toEqual(expect.arrayContaining(["Kemi", "Dayo"]));
    expect(first.length).toBeGreaterThan(0);
    expect(first.every((job) => (job.payload as ImagePayload).shotPicture !== "set")).toBe(true);
    // New cast members carry the look the layout draft gave them, never a sentence from the shot (a model printed it).
    const look = (name: string) => project!.world.memory!.cast.find((item) => item.name === name)!.description;
    expect(look("Kemi")).toBe("woman in her late twenties, braids, cream blouse");
    expect(look("Dayo")).toBe("");
    // The shot's own picture is the empty place: an edit of its composed picture with everyone taken out, and none of the
    // shot's words (written from them, a model drew the people anyway). It is remembered as the set picture.
    const job = await enqueueShotPicture({ ...opts, shotId: shot.id });
    const payload = job.payload as ImagePayload;
    expect(payload.shotPicture).toBe("set");
    expect(payload.useAs).toBe("edit");
    expect(payload.prompt).toMatch(/^Remove every person from the attached picture/);
    expect(payload.prompt).not.toMatch(/Kemi|Dayo|corridor/);
    expect(JSON.stringify(payload.references)).toContain("ast_composed");
    for (let i = 0; i < 6; i += 1) { const claimed = await s.jobQueue.list({ ownerId: "local", kind: ["image"], status: ["queued"] }); if (!claimed.items.length) break; await runImage(); }
    const after = await s.repository.getShot(shot.id);
    expect(after!.startImageAssetId).not.toBe("ast_composed");
    expect((after!.spec as { setPicture?: string }).setPicture).toBe(after!.startImageAssetId);
    s.db.close();
  }, 60_000);

  it("editing a blocked shot's layout (a stand-in style) keeps its set picture", async () => {
    const { s, upload } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Kemi walks down a corridor" });
    await upload("ast_set");
    const scene = { version: 2, subjects: [{ id: "kemi", label: "Kemi", asset: "person" }] };
    await s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: "ast_set", spec: { blocking: "model", scene, setPicture: "ast_set" } as never });
    // What the layout editor saves when the stand-ins change: the shot's spec with the new scene.
    await patchPlannerShot({ ownerId: "local", shotId: shot.id, patch: { spec: { blocking: "model", scene: { ...scene, standIn: "pin" }, setPicture: "ast_set" } } as never, repository: s.repository });
    const after = await s.repository.getShot(shot.id);
    expect((after!.spec as { setPicture?: string }).setPicture).toBe("ast_set");
    s.db.close();
  }, 30_000);

  it("two cast sheets finishing together start the shot pictures once", async () => {
    const { s, opts } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "A lighthouse at dusk" });
    const done = (id: string) => ({ id, kind: "image", status: "succeeded", groupId: "pictures", payload: { castSheet: { projectId: shot.projectId, castId: id, then: "pictures" } } }) as never;
    const results = await Promise.all([continueAfterCastSheets({ ...opts, job: done("a") }), continueAfterCastSheets({ ...opts, job: done("b") })]);
    expect(results.filter(Boolean)).toHaveLength(1);
    const jobs = (await s.jobQueue.list({ ownerId: "local", kind: ["image"] })).items.filter((row) => (row.payload as ImagePayload).shotId === shot.id);
    expect(jobs).toHaveLength(1);
    s.db.close();
  }, 30_000);

  it("a shot in a place another shot already pictures is pictured now, not left waiting", async () => {
    const { s, opts, threeShots, upload } = setup();
    const { first, third } = await threeShots();
    await upload("ast_first");
    await s.repository.updateShot(first.id, { startFrom: "image", startImageAssetId: "ast_first" });
    // Before: no job at all and no message, because only a place's first picture started and this place had one.
    const jobs = await enqueueMissingPictures({ ...opts, projectId: first.projectId });
    expect(jobs.map((job) => (job.payload as ImagePayload).shotId)).toEqual([third.id]);
    s.db.close();
  }, 30_000);

  it("pictures asked for some shots are made for those only, through the cast pictures and the place's first picture too", async () => {
    const { s, opts, threeShots } = setup();
    const { first, third } = await threeShots();
    const only = [third.id];
    const jobs = await enqueueMissingPictures({ ...opts, projectId: first.projectId, shotIds: only });
    expect(jobs.map((job) => (job.payload as ImagePayload).shotId)).toEqual([third.id]);
    // Both shots: the first leads its place, and the picture says which shots follow it.
    s.db.close();
    const again = setup();
    const both = await again.threeShots();
    const pair = [both.first.id, both.third.id];
    const [lead] = await enqueueMissingPictures({ ...again.opts, projectId: both.first.projectId, shotIds: pair });
    expect((lead!.payload as ImagePayload).placeLead).toEqual({ projectId: both.first.projectId, shotIds: pair });
    again.s.db.close();
    await expect((async () => { const t = setup(); const rows = await t.threeShots(); try { return await enqueueMissingPictures({ ...t.opts, projectId: rows.first.projectId, shotIds: ["shot_elsewhere"] }); } finally { t.s.db.close(); } })()).rejects.toThrow("A chosen shot was not found.");
  }, 30_000);

  it("a chosen shot's cast pictures are followed by that shot's picture, never by the whole plan's", async () => {
    const { s, opts, threeShots } = setup();
    const { first, third } = await threeShots();
    const sheet = { id: "sheet", kind: "image", status: "succeeded", groupId: "pictures", payload: { castSheet: { projectId: first.projectId, castId: "cast_a", then: "pictures", shotIds: [third.id] } } } as never;
    expect(await continueAfterCastSheets({ ...opts, job: sheet })).toBe(true);
    const made = (await s.jobQueue.list({ ownerId: "local", kind: ["image"] })).items.map((row) => (row.payload as ImagePayload).shotId);
    expect(made).toEqual([third.id]);
    s.db.close();
  }, 30_000);

  it("make the missing pictures covers every hard cut without one", async () => {
    const { s, opts, threeShots } = setup();
    const { first, third } = await threeShots();
    // Both are in the short's one place: the first is pictured first, and the other follows from it.
    const jobs = await enqueueMissingPictures({ ...opts, projectId: first.projectId });
    expect(jobs.map((job) => [(job.payload as ImagePayload).shotId, (job.payload as ImagePayload).placeLead])).toEqual([[first.id, { projectId: first.projectId }]]);
    // Asked again while the first picture is still being made, only the other shot is started: no picture is made twice.
    const all = await enqueueMissingPictures({ ...opts, projectId: first.projectId, placesFirst: false });
    expect(all.map((job) => (job.payload as ImagePayload).shotId)).toEqual([third.id]);
    s.db.close();
  }, 30_000);

  it("a measured jump kept with Keep it stays kept for that take only", async () => {
    const { s, threeShots } = setup();
    const { second } = await threeShots();
    const saved = await keepPlannerJoin({ ownerId: "local", shotId: second.id, repository: s.repository });
    expect(saved.world.keptJoins).toEqual([`${second.id}:`]);
    const again = await keepPlannerJoin({ ownerId: "local", shotId: second.id, repository: s.repository });
    expect(again.world.keptJoins).toEqual([`${second.id}:`]);
    await expect(keepPlannerJoin({ ownerId: "someone-else", shotId: second.id, repository: s.repository })).rejects.toThrow("That shot was not found.");
    s.db.close();
  });

  it("making the same still again after it failed starts a new job instead of showing the old failure", async () => {
    const { s, opts } = setup();
    const body = { prompt: "A lighthouse at dusk", groupId: "pictures" };
    const first = await enqueueImageJob({ ownerId: "local", body, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: opts.hash });
    expect((await enqueueImageJob({ ownerId: "local", body, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: opts.hash })).id).toBe(first.id);
    const claimed = (await s.jobQueue.claim({ kinds: ["image"] }))!;
    await s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "provider_rejected", message: "The model could not make this still.", hint: "Try again." });
    const again = await enqueueImageJob({ ownerId: "local", body, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: opts.hash });
    expect(again.id).not.toBe(first.id);
    expect(again.status).toBe("queued");
    s.db.close();
  });

  it("a new picture without cast pictures keeps the people already pictured in the plan", async () => {
    const { s, opts, runImage, threeShots } = setup();
    const { first, third } = await threeShots();
    const firstPayload = (await enqueueShotPicture({ ...opts, shotId: first.id })).payload as ImagePayload;
    expect(firstPayload.references).toEqual([]);
    expect(firstPayload.prompt).not.toContain(SAME_PEOPLE);
    const take1 = (await runImage()).assetIds[0]!;
    // A retake of the same shot keeps its people.
    const retake = (await enqueueShotPicture({ ...opts, shotId: first.id })).payload as ImagePayload;
    expect(retake.references.map((use) => [use.source.id, use.role])).toEqual([[take1, "identity"]]);
    expect(retake.prompt).toContain(SAME_PEOPLE);
    await runImage();
    // A later hard cut keeps the people of the nearest pictured shot before it.
    const later = (await enqueueShotPicture({ ...opts, shotId: third.id })).payload as ImagePayload;
    expect(later.references.map((use) => use.source.id)).toEqual([take1]);
    s.db.close();
  }, 30_000);

  it("a shot with its own person picture is not anchored to another shot", async () => {
    const { s, opts, runImage, threeShots, upload } = setup();
    const { first, third } = await threeShots();
    await enqueueShotPicture({ ...opts, shotId: first.id });
    await runImage();
    const face = await upload("ast_face");
    await s.repository.updateShot(third.id, { references: [{ source: { type: "asset", id: face }, role: "identity", strength: 1 }] as never });
    const payload = (await enqueueShotPicture({ ...opts, shotId: third.id })).payload as ImagePayload;
    // Its people are its own; only the place comes from the earlier picture of it.
    expect(payload.references.filter((use) => use.role === "identity").map((use) => use.source.id)).toEqual([face]);
    expect(payload.references.filter((use) => use.role === "scene")).toHaveLength(1);
    expect(payload.prompt).not.toContain(SAME_PEOPLE);
    expect(payload.prompt).toContain(SAME_PLACE);
    s.db.close();
  }, 30_000);

  it("a shot with an avatar is pictured from the avatar and its scene picture, without style", async () => {
    const { s, opts, threeShots } = setup();
    const { first, third } = await threeShots();
    const avatar = { source: { type: "avatar", id: "avt_x" }, role: "identity", strength: 1 } as const;
    const scene = { source: { type: "asset", id: "ast_scene" }, role: "scene", strength: 0.8 } as const;
    await s.repository.updateShot(first.id, { references: [avatar, scene] as never, stylePresetId: "cel" });
    const payload = (await enqueueShotPicture({ ...opts, shotId: first.id })).payload as ImagePayload;
    expect(payload.references.map((use) => use.source.id)).toEqual(["avt_x", "ast_scene"]);
    expect(payload.stylePresetId ?? null).toBeNull();
    const jobs = await enqueueMissingPictures({ ...opts, projectId: first.projectId, placesFirst: false });
    expect(jobs.map((job) => (job.payload as ImagePayload).shotId)).toContain(third.id);
    s.db.close();
  });

  it("another angle edits the earlier picture, adds the angle to the shot's words and is a take until used", async () => {
    const { s, opts, threeShots, upload } = setup();
    const { first, third } = await threeShots();
    await expect(enqueueShotAngle({ ...opts, shotId: third.id, angle: { azimuth: "side-left", elevation: "low", zoom: "closer" } })).rejects.toThrow(/No earlier shot has a picture/);
    await useShotPicture({ ownerId: "local", shotId: first.id, assetId: await upload("ast_angle_src"), repository: s.repository });
    await expect(enqueueShotAngle({ ...opts, shotId: third.id, angle: { azimuth: "nope" } })).rejects.toThrow(/Choose an angle/);
    const job = await enqueueShotAngle({ ...opts, shotId: third.id, angle: { azimuth: "side-left", elevation: "low", zoom: "closer" } });
    const payload = job.payload as ImagePayload;
    expect(payload).toMatchObject({ useAs: "edit", shotPicture: "first", shotId: third.id });
    expect(payload.prompt).toContain("Seen from the left side, from a low angle, framed closer.");
    expect(payload.references.some(use => use.source.id === "ast_angle_src")).toBe(true);
    expect((await s.repository.getShot(third.id))?.prompt).toContain("framed closer.");
    expect((await s.repository.getShot(third.id))?.startImageAssetId).toBeNull();
  });

  it("try 2 models makes two picture takes on two different image models", async () => {
    const { s, opts, threeShots } = setup();
    const { first } = await threeShots();
    const jobs = await enqueueShotPictureModels({ ...opts, shotId: first.id });
    expect(jobs).toHaveLength(2);
    const models = jobs.map(job => (job.payload as ImagePayload).model);
    expect(new Set(models).size).toBe(2);
    expect(alternateImagePick(picksForTier("medium").image)).not.toBe(picksForTier("medium").image);
    expect((await s.repository.getShot(first.id))?.startImageAssetId).toBeNull();
  });
  it("a detail shot is not anchored to a wide picture of the place", () => {
    const base = { projectId: "p", title: "", durationSec: 4, cameraPresetId: null, stylePresetId: null, startFrom: "blank", mood: "", lighting: "", cut: "hard", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: "", updatedAt: "" } as const;
    const wide = { ...base, id: "a", index: 0, prompt: "Maya in the kitchen.", framing: "wide", startImageAssetId: "ast_wide" } as never;
    const hands = { ...base, id: "b", index: 1, prompt: "Hands drop fruit into a cup.", framing: "extreme-close-up", startImageAssetId: null } as never;
    const medium = { ...base, id: "c", index: 2, prompt: "Maya smiles.", framing: "medium", startImageAssetId: null } as never;
    expect(placeAnchor(hands, [wide, hands, medium])).toBeNull();
    expect(placeAnchor(medium, [wide, hands, medium])).toBe("ast_wide");
  });

  describe("a start picture holds only who is in the first frame", () => {
    const person = (id: string, name: string, description: string) => ({ id: `cast_${id}`, name, kind: "person", description, pin: "named", sourceId: `avt_${id}`, viewAssetIds: [], identityAssets: [], references: [{ source: { type: "avatar", id: `avt_${id}` }, role: "identity", strength: 1, character: name }] });
    const cast = [person("m", "Marella", "Atlantean fishwoman, teal scaled skin"), person("g", "Grim", "Anthropomorphic dog-man, grey fur"), person("v", "Volt", "Towering matte-black combat robot")];
    const project = { id: "p", ownerId: "local", title: "Tidebreak", aspectRatio: "16:9", world: { format: "short-story", scene: null, memory: { revision: 1, cast, scene: null, sceneReferences: [], sceneNotes: {}, look: { photoreal: false, stylePackId: "cel", lookPresetId: null, notes: "" }, rules: [] } } } as never as Parameters<typeof pictureBrief>[1];
    const base = { projectId: "p", title: "", durationSec: 6, cameraPresetId: "static", stylePresetId: "cel", startFrom: "blank", mood: "", lighting: "", cut: "hard", framing: "wide", latestGenerationId: null, trimInMs: 0, trimOutMs: null, startImageAssetId: null, createdAt: "", updatedAt: "" } as const;
    const shot = (prompt: string, enters: readonly string[]) => ({ ...base, id: "s", index: 0, prompt, references: cast.map((item) => item.references[0]!), spec: { subjects: cast.map((item) => ({ castId: item.id, label: item.name, action: "", ...(enters.includes(item.name) ? { enters: true } : {}) })) } }) as never as Parameters<typeof pictureBrief>[0];
    // Shots 1 and 2 as the plan saved them.
    const HULL = 'Storm sea, night. Three figures drop onto its hull from an airship. MARELLA: "Don\'t be late." Lens: 24mm. Opens with: Storm sea at night, the sky-fortress hangs over black waves with searchlights sweeping, an airship hovers above, hull empty of figures. Motion: First, Volt drops from the airship. Finally, Marella lands lightly. Blocking: Three figures drop from airship above onto the fortress hull, landing in sequence left to right. Ends with: All three stand on the cracked hull.\nPeople in frame are limited to Marella, Grim and Volt (at most three people).';
    const CORRIDOR = 'Vault corridor, a grid of red lasers. GRIM: "Volt. The door is yours." Lens: 35mm. Opens with: Narrow corridor, red laser grid fills the frame, Marella stands at the far left edge poised to move, Grim stands frame-right with plasma blade drawn. Motion: First, Marella flips through the beams. Finally, Grim speaks to Volt off-screen. Ends with: Marella has cleared the beams.\nPeople in frame are limited to Marella, Grim and Volt (at most three people).';

    it("a shot everyone drops into: nobody's picture is sent, the words say nobody is in it yet, and the check asks for no people", () => {
      const brief = pictureBrief(shot(HULL, ["Marella", "Grim", "Volt"]), project);
      expect(brief.uses).toEqual([]);
      expect(brief.words).toContain(NOBODY_YET_LINE);
      // Said once, not twice.
      expect(brief.words.split(NOBODY_YET_LINE)).toHaveLength(2);
      expect(brief.words).not.toContain("People in frame are limited to");
      // A clause of the opening that speaks of figures goes, even one that says there are none; the place stays.
      expect(brief.words).not.toContain("figures");
      expect(brief.words).toContain("an airship hovers above.");
      expect(brief.people).toBe(0);
      expect((brief.spec as { subjects: unknown[] }).subjects).toEqual([]);
      expect(brief.rules.join(" ")).not.toMatch(/Exactly|appears once/);
      expect(brief.rules).not.toContain(LOOK_LOCK_LINE);
    });

    it("a shot one person is off screen for: the other two are pictured, counted and named, and his picture stays out", () => {
      const brief = pictureBrief(shot(CORRIDOR, ["Volt"]), project);
      expect(brief.uses.map((use) => use.source.id)).toEqual(["avt_m", "avt_g"]);
      expect(brief.words).toContain("People in frame are limited to Marella and Grim (at most two people).");
      expect(brief.words).not.toContain("Volt");
      expect(brief.people).toBe(2);
      expect((brief.spec as { subjects: Array<{ label: string }> }).subjects.map((row) => row.label)).toEqual(["Marella", "Grim"]);
      expect(brief.rules[0]).toContain("Exactly 2 people are in this picture");
    });

    it("a line a script writes without quotation marks is not in the picture's words: a picture model draws it", () => {
      const said = "Calculating. No. Smashing.";
      const talks = (row: string) => pictureBrief({ ...shot(`Volt squares his fists toward the drone.\n${row} Opens with: Volt stands frame-left.`, []), spec: { subjects: cast.map((item) => ({ castId: item.id, label: item.name, action: "" })), sound: { dialogue: [{ who: "Volt", line: said }] } } } as never, project).words;
      for (const row of [`VOLT: ${said}`, `VOLT: "${said}"`, `VOLT\n${said}`]) { expect(talks(row), row).not.toContain("Smashing"); expect(talks(row), row).not.toContain("VOLT"); expect(talks(row), row).toMatch(/^Volt stands frame-left\./); }
    });

    it("a shot with nobody marked is pictured as before: everyone it lists, each with their picture", () => {
      const brief = pictureBrief(shot(CORRIDOR, []), project);
      expect(brief.uses).toHaveLength(3);
      expect(brief.words).toContain("People in frame are limited to Marella, Grim and Volt (at most three people).");
      expect(brief.people).toBe(3);
    });

    describe("in a shot that says whose face is seen", () => {
      type Seen = { faces?: string[]; size: string; action: string };
      const run = (angles: Seen[], hidden = ", no face seen") => {
        const words = angles.map((row, i) => `[${i * 2}-${i * 2 + 2}s] ${row.size} shot, low${row.faces?.length === 0 ? hidden : ""}: ${row.action}.`).join(" "), base = shot(`They fight. Opens with: Marella near us, Grim beyond her. Motion: ${words}\nPeople in frame are limited to Marella and Grim, each the same person in every angle.`, []);
        return pictureBrief({ ...base, spec: { subjects: cast.slice(0, 2).map((item) => ({ castId: item.id, label: item.name, action: "" })), craft: "action", angles: angles.map((row) => ({ sec: 2, camera: "low", ...row })) } } as never, project);
      };
      const near = { size: "wide", action: "Marella drives at Grim" }, hands = { size: "close", action: "Her fist closes", faces: [] };
      it("the ones the clip will show can be known from the side, and nobody is turned to us for it", () => {
        const brief = run([{ ...near, faces: ["Marella"] }, hands]);
        expect(brief.words).toMatch(/^Medium wide shot\. Marella near us/);
        expect(brief.rules[0]).toBe("The face of Marella is seen three quarters or side-on, near enough to know again, not looking at us. Nobody else's face has to be seen.");
        expect(brief.rules).toContain(APART_IN_DEPTH_LINE);
        expect(brief.rules).toContain(LOOK_LOCK_LINE); expect(brief.people).toBe(2);
        // Pixel art is seen flat, from one side: its people stand apart, and nobody nearer.
        const flat = pictureBrief({ ...shot("They fight. Opens with: Marella near us, Grim beyond her. Motion: [0-2s] wide shot, low: Marella drives at Grim.", []), stylePresetId: "pixel", spec: { subjects: cast.slice(0, 2).map((item) => ({ castId: item.id, label: item.name, action: "" })), craft: "film", angles: [{ sec: 2, camera: "low", ...near, faces: ["Marella"] }] } } as never, project).rules;
        expect(flat).not.toContain(APART_IN_DEPTH_LINE); expect(flat.join(" ")).toContain("with space between them and the next");
        // Two who stand side by side because the words say so are left there.
        const row = pictureBrief({ ...shot("They wait. Opens with: Marella and Grim side by side at the rail. Motion: [0-2s] wide shot, low: Marella nods at Grim.", []), spec: { subjects: cast.slice(0, 2).map((item) => ({ castId: item.id, label: item.name, action: "" })), craft: "film", angles: [{ sec: 2, camera: "low", ...near, faces: ["Marella"] }] } } as never, project).rules;
        expect(row).not.toContain(APART_IN_DEPTH_LINE);
        // Her face is only in a later angle: it is still this picture the clip learns it from.
        expect(run([{ ...near, faces: [] }, { ...hands, faces: ["Marella"] }]).rules[0]).toMatch(/^The face of Marella is seen three quarters or side-on/);
      });
      it("nobody's is, where the clip shows none, and nobody is asked for by their face", () => {
        const brief = run([{ ...near, faces: [] }, hands]);
        expect(brief.rules[0]).toMatch(/^No face can be made out in this picture/); expect(brief.words).toMatch(/^Wide shot\./);
        expect(brief.rules).not.toContain(LOOK_LOCK_LINE); expect(brief.rules.join(" ")).toContain("Everybody has exactly the hair, build, clothes and colours");
        expect(brief.uses).toHaveLength(3); expect(brief.people).toBe(2);
      });
      it("a clip that is one near view of a hand starts on that view, and nobody is counted by it", () => {
        const brief = run([hands]);
        expect(brief.words).toMatch(/^Close-up\./); expect(brief.people).toBeNull(); expect(brief.rules.join(" ")).not.toMatch(/Exactly \d/); expect(brief.rules).not.toContain(APART_IN_DEPTH_LINE);
        // One that shows a face is drawn as wide as it always was, with everybody in it.
        for (const faces of [["Marella"], undefined]) { const seen = run([{ size: "close", action: "Her fist closes", ...(faces ? { faces } : {}) }]); expect(seen.people).toBe(2); expect(seen.words).toMatch(/^(?:Medium wide|Wide) shot\./); }
      });
      it("a plan that does not say is pictured as it was", () => {
        const brief = run([near, { size: "close", action: "Her fist closes" }]);
        expect(brief.words).toMatch(/^Wide shot\./); expect(brief.rules[0]).toContain("Exactly 2 people are in this picture"); expect(brief.rules).toContain(LOOK_LOCK_LINE);
      });
      it("a face a person let back in is learned here: that of whoever the words name", () => {
        const brief = run([{ size: "wide", action: "She drives at Grim", faces: [] }, hands], "");
        expect(brief.rules.join(" ")).toMatch(/The face of Grim is seen three quarters or side-on/); expect(brief.rules.join(" ")).not.toContain("No face can be made out"); expect(brief.rules).toContain(LOOK_LOCK_LINE);
      });
      it("nothing is said of faces where nobody is named by the words that were let back in", () => {
        const brief = run([{ size: "wide", action: "She drives at him", faces: [] }, hands], "");
        expect(brief.rules.join(" ")).not.toMatch(/No face can be made out|The faces? of/);
      });
    });
  });

  describe("a picture keeps another picture's place only when both are known to be the same place", () => {
    const base = { projectId: "p", title: "", durationSec: 4, cameraPresetId: null, stylePresetId: null, startFrom: "blank", mood: "", lighting: "", cut: "hard", framing: "wide", references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: "", updatedAt: "" } as const;
    const SCENES = ["Storm sea, night.", "Vault corridor, a grid of red lasers.", "Corridor. Four guard drones swarm in.", "The vault.", "Fortress, alarms.", "The hull at dawn."];
    const film = (places: readonly (string | null)[], pictured: readonly number[]) => SCENES.map((prompt, index) => ({ ...base, id: `s${index + 1}`, index, prompt, startImageAssetId: pictured.includes(index) ? `ast_${index + 1}` : null, ...(places[index] ? { spec: { setting: places[index] } } : {}) }) as never as Parameters<typeof placeAnchor>[0]);

    const SCRIPT = { world: { scene: null, memory: { scene: null }, script: { text: SCENES.join("\n") } } };

    it("a film planned from a script, no place named: no scene is told to keep another's place, first make or remake", () => {
      expect(scenesApart(SCRIPT)).toBe(true);
      // As the run went: shot 1 pictured first, then the rest; then the remakes with every shot pictured.
      for (const pictured of [[0], [0, 1, 2, 3, 4, 5]]) {
        const shots = film([null, null, null, null, null, null], pictured);
        for (const shot of shots) expect(placeAnchor({ ...shot, startImageAssetId: null }, shots, scenesApart(SCRIPT))).toBeNull();
        // As it was read before: the corridor, the vault and the bay each kept the place of an earlier picture.
        expect(shots.slice(1, 5).every((shot) => placeAnchor({ ...shot, startImageAssetId: null }, shots) !== null)).toBe(true);
      }
    });

    it("each kind of film says for itself: one scene set, a format that stays in one room, or no format at all read as one place", () => {
      expect(scenesApart({ world: { ...SCRIPT.world, scene: { setting: "A kitchen" } } })).toBe(false);
      expect(scenesApart({ world: { scene: null, memory: null } })).toBe(false);
      // The format decides for a film with no script: an ad in one room stays, a story or a music video moves.
      expect(["ugc-ad", "product-demo"].map((format) => scenesApart({ world: { format } }))).toEqual([false, false]);
      expect(["short-story", "music-video", "influencer", "explainer"].map((format) => scenesApart({ world: { format } }))).toEqual([true, true, true, true]);
      // With no format chosen, its shots say what it was planned as.
      expect([["influencer"], ["ugc-ad"], ["sport"], []].map((crafts) => scenesApart({ world: {} }, crafts.map((craft) => ({ spec: { craft } as never }))))).toEqual([true, false, false, false]);
      expect(scenesApart({ world: { format: "short-story", scene: { setting: "A lighthouse" } } })).toBe(false);
      const shots = film([null, null, null, null, null, null], [0]);
      expect(placeAnchor(shots[3]!, shots, false)).toBe("ast_1");
    });

    it("with each scene's place named, only the two corridor shots share a picture; the hull at night and at dawn do not", () => {
      const shots = film(["Fortress hull", "Vault corridor", "Vault corridor", "The vault", "Fortress bay", "Fortress hull"], [0, 1, 2, 3, 4, 5]);
      const anchors = shots.map((shot) => placeAnchor({ ...shot, startImageAssetId: null }, shots, true));
      expect(anchors).toEqual([null, "ast_3", "ast_2", null, null, null]);
      expect(shots.map(dayPartOf)).toEqual(["night", null, null, null, null, "dawn"]);
      // A spoken line is not the shot's hour.
      expect(dayPartOf({ ...shots[1]!, prompt: 'The corridor. GRIM: "Good night."' })).toBeNull();
    });

  });
});
