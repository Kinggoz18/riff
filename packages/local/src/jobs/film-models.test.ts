import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ONLINE, picksForTier, type ImagePayload, type VideoPayload } from "@riff/core";
import { fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { addPlannerShot } from "./shot-authoring.js";
import { carriedWorld, enqueueRenderScope } from "./plan-api.js";
import { enqueueEndPicture, enqueueShotPicture, enqueueShotPictureModels, setFilmModels } from "./shot-pictures.js";
import { forgetRoutes, refreshShotRoutes } from "./shot-route.js";

const dirs: string[] = [];
afterEach(() => { forgetRoutes(); resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const KLING = { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" }, OMNI = { provider: "replicate", id: "kwaivgi/kling-v3-omni-video" }, NANO = { provider: "replicate", id: "google/nano-banana-pro" };

/** A film of two pictured shots, on the default models. */
async function film(deployment?: typeof ONLINE) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-film-models-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false, ...(deployment ? { deployment } : {}) });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v4-flash", image: "replicate:google/nano-banana-2.1", imageEdit: "replicate:google/nano-banana-2.1" });
  const bytes = fakeStillBytes(); const key = "assets/local/start/original.png";
  await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
  await s.repository.saveAsset({ id: "ast_START", ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 640, height: 360, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
  const shots = [];
  for (const prompt of ["Mara lifts the loaf. Ends with: Mara holds the loaf.", "Mara puts it down. Ends with: The loaf on the board."]) { const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt }); shots.push(await s.repository.updateShot(shot.id, { cut: "hard", cameraPresetId: "static", startFrom: "image", startImageAssetId: "ast_START" })); }
  const projectId = shots[0]!.projectId;
  const common = { ownerId: "local", groupId: "film-models", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  const routes = async () => { forgetRoutes(); return (await refreshShotRoutes({ settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local", projectId })).shots.map((shot) => shot.spec?.route?.model); };
  const choose = (models: unknown, everyShot = false) => setFilmModels({ ownerId: "local", projectId, models, everyShot, settings: s.settings, repository: s.repository });
  return { s, dataDir, shots, projectId, common, routes, choose };
}

describe("a film made on its own models", () => {
  it("routes and drafts every shot on them, a shot's own model aside, and follows the default again when the choice is taken back", async () => {
    const t = await film();
    expect(await t.routes()).toEqual(["replicate:kwaivgi/kling-v4-flash", "replicate:kwaivgi/kling-v4-flash"]);
    await t.choose({ tier: "high", clips: KLING });
    expect(await t.routes()).toEqual([`replicate:${KLING.id}`, `replicate:${KLING.id}`]);
    const [, second] = t.shots;
    await t.s.repository.updateShot(second!.id, { spec: { ...(await t.s.repository.getShot(second!.id))!.spec, model: OMNI } as never });
    expect(await t.routes()).toEqual([`replicate:${KLING.id}`, `replicate:${OMNI.id}`]);
    await enqueueRenderScope({ ...t.common, storage: t.s.getStorage(), dataDir: t.dataDir, gates: t.s.gates, projectId: t.projectId, scope: { kind: "shots", shotIds: t.shots.map((shot) => shot.id) }, joinAfter: false });
    const made = (await t.s.jobQueue.list({ ownerId: "local", kind: ["video"] })).items.map((job) => job.payload as VideoPayload);
    expect(Object.fromEntries(made.map((row) => [row.shotId, row.model]))).toEqual({ [t.shots[0]!.id]: KLING.id, [second!.id]: OMNI.id });
    // The whole film on one again: the shots' own go.
    await t.choose({ clips: KLING }, true);
    expect((await t.s.repository.getShot(second!.id))!.spec?.model).toBeUndefined();
    await t.choose(null);
    expect((await t.s.repository.getProject(t.projectId))!.world.models).toBeUndefined();
    expect(await t.routes()).toEqual(["replicate:kwaivgi/kling-v4-flash", "replicate:kwaivgi/kling-v4-flash"]);
    t.s.db.close();
  }, 60_000);

  it("stays on them when a shot's route is being saved at the same moment", async () => {
    const t = await film();
    const [first] = t.shots;
    await t.s.repository.updateShot(first!.id, { spec: { ...(await t.s.repository.getShot(first!.id))!.spec, model: OMNI } as never });
    // The Planner is read while the whole film is put on one model: the choice lands after the shot was read for its route, and
    // before that route is saved.
    let chosen = false;
    const repository = new Proxy(t.s.repository, { get: (target, key) => {
      const own = Reflect.get(target, key) as unknown;
      if (key !== "updateShot" || typeof own !== "function") return typeof own === "function" ? own.bind(target) : own;
      return async (...args: unknown[]) => { if (!chosen) { chosen = true; await t.choose({ clips: KLING }, true); } return own.apply(target, args); };
    } });
    forgetRoutes();
    await refreshShotRoutes({ settings: t.s.settings, secrets: t.s.secrets, repository, storage: t.s.getStorage(), dataDir: t.dataDir, ownerId: "local", projectId: t.projectId });
    expect(chosen).toBe(true);
    expect((await t.s.repository.getShot(first!.id))!.spec?.model).toBeUndefined();
    expect(await t.routes()).toEqual([`replicate:${KLING.id}`, `replicate:${KLING.id}`]);
    t.s.db.close();
  }, 60_000);

  it("makes and changes its pictures on its picture model, and Try 2 models compares with that one", async () => {
    const t = await film();
    const model = async (job: Promise<{ payload: unknown }>) => { const payload = (await job).payload as ImagePayload; return payload.model; };
    expect(await model(enqueueShotPicture({ ...t.common, shotId: t.shots[0]!.id }))).toBe("google/nano-banana-2.1");
    await t.choose({ tier: "high", pictures: NANO });
    expect(await model(enqueueShotPicture({ ...t.common, shotId: t.shots[1]!.id }))).toBe(NANO.id);
    expect(await model(enqueueEndPicture({ ...t.common, shotId: t.shots[0]!.id }))).toBe(NANO.id);
    const pair = (await enqueueShotPictureModels({ ...t.common, shotId: t.shots[0]!.id })).map((job) => (job.payload as ImagePayload).model);
    expect(pair[0]).toBe(NANO.id); expect(pair[1]).not.toBe(NANO.id);
    t.s.db.close();
  }, 60_000);

  it("keeps only models offered here, and a new project from a different brief starts on the same ones", async () => {
    const t = await film(ONLINE);
    t.s.settings.set("activeProvider", "replicate");
    t.s.settings.set("modelRoster:replicate", { roles: { videoPreview: ["replicate:kwaivgi/kling-v4-flash", `replicate:${KLING.id}`], image: ["replicate:google/nano-banana-2.1"] } });
    await expect(t.choose({ clips: OMNI })).rejects.toThrow(/isn't available here/);
    await expect(t.choose({ pictures: NANO })).rejects.toThrow(/isn't available here/);
    await t.choose({ clips: KLING });
    const world = (await t.s.repository.getProject(t.projectId))!.world;
    expect(world.models).toEqual({ clips: KLING });
    expect(carriedWorld(world).models).toEqual({ clips: KLING });
    t.s.db.close();
  }, 60_000);
});
