import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseWorld, picksForTier, replicateListedRates, REVIEW_OPENING, resolveRole, falListedRates, type CastItem, type ImagePayload, type ProviderClient, type ReferenceUse, type VideoPayload } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createVideoHandler } from "../worker/handlers/video.js";
import { createPlanHandler } from "../worker/handlers/plan.js";
import { estimateFromQuery } from "../usage/estimate-job.js";
import { decideFilmSpeech, projectSound } from "./planner-sound.js";
import { enqueuePlanJob, enqueueRenderScope } from "./plan-api.js";
import { enqueueMissingPictures } from "./shot-pictures.js";
import { forgetRoutes, refreshShotRoutes, routeLines, routeRefusal } from "./shot-route.js";

/**
 * A film with a cast, planned and pictured and drafted on Kling 4.5 with the fake provider: the model takes a first and a last
 * frame and no pictures of people, always makes sound, and lists its limits in its own recorded schema.
 */
const dirs: string[] = [];
afterEach(() => { forgetRoutes(); resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const PINS = [
  { provider: "replicate", id: "kwaivgi/kling-v4.5-preview", start: "start_image", end: "end_image", perSecond: 49_000 },
  { provider: "fal", id: "kling/v4.5-preview/image-to-video", start: "start_image_url", end: "end_image_url", perSecond: 66_000 },
] as const;

/** The planner's reply: a cast of two, one place, and a second shot that opens empty before Bolt comes in. */
const PLAN = JSON.stringify({
  story: "",
  characters: [{ name: "Ines", look: "woman, 30s, short grey hair, orange raincoat" }, { name: "Bolt", look: "a small round robot with one green eye" }],
  shots: [
    { prompt: "Ines stands at the edge of the harbour and looks at the water, Bolt beside her.", durationSec: 5, cameraPreset: "static", cast: ["Ines", "Bolt"], openState: "Ines and Bolt side by side at the harbour edge.", openPeople: ["Ines", "Bolt"], beats: ["Ines lifts the lantern", "Bolt's eye lights up"], endState: "The lantern is lit.", mood: "", lighting: "", cut: "hard", references: [] },
    { prompt: "The bare pier. Bolt rolls in and stops at the last plank.", durationSec: 6, cameraPreset: "static", cast: ["Bolt"], openState: "The pier stands bare over dark water.", openPeople: [], beats: ["Bolt rolls in", "Bolt stops at the last plank"], endState: "Bolt at the last plank.", mood: "", lighting: "", cut: "hard", references: [] },
    { prompt: "Ines kneels beside Bolt.", dialogue: [{ who: "Ines", line: "Is it coming back?" }], durationSec: 4, cameraPreset: "static", cast: ["Ines", "Bolt"], openState: "Ines kneeling, Bolt beside her.", openPeople: ["Ines", "Bolt"], beats: ["Ines turns to Bolt"], endState: "Ines looking at Bolt.", mood: "", lighting: "", cut: "hard", references: [] },
  ],
});

function setup(pin: (typeof PINS)[number], { plan = PLAN, final = `${pin.provider}:${pin.id}` }: { plan?: string; final?: string } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-kling45-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: `${pin.provider}:${pin.id}`, videoFinal: final });
  s.settings.set("autoTagNewItems", false);
  const sent: Array<{ model: string; input: Record<string, unknown> }> = [];
  const base = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) };
  const watch = (client: ProviderClient): ProviderClient => ({ ...client, submit: async (body, signal) => { sent.push({ model: String(body.model ?? body.version), input: body.input as Record<string, unknown> }); return client.submit(body, signal); } });
  const clients: Record<string, ProviderClient> = { fal: watch(base.fal), replicate: watch(base.replicate) };
  /** The planner role answers with the plan above, and has nothing to change when it reviews it. */
  const replicate = clients.replicate!;
  const planner: ProviderClient = { ...replicate, getPrediction: async (...args) => {
    const got = await replicate.getPrediction(...args);
    const asked = String(sent.at(-1)?.input.prompt ?? "");
    return got.status === "succeeded" ? { ...got, output: asked.startsWith(REVIEW_OPENING) ? '{"edits":[]}' : plan } : got;
  } };
  const deps = () => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, gates: s.gates, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined,
    clientFor: ({ role, roles }: { role: Parameters<typeof resolveRole>[1]; roles: Parameters<typeof resolveRole>[0] }) => { const pick = resolveRole(roles, role); return { pick, client: role === "planner" ? planner : clients[pick.provider]! }; } });
  const handlers = { video: createVideoHandler(deps as never), plan: createPlanHandler(deps as never) };
  async function run(kind: keyof typeof handlers) {
    const claimed = (await s.jobQueue.claim({ kinds: [kind] }))!;
    const result = await handlers[kind](claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never);
    return (await s.jobQueue.get(claimed.id))!;
  }
  async function picture(id: string) {
    const bytes = fakeStillBytes(); const key = `assets/local/${id.toLowerCase()}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 640, height: 360, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    return id;
  }
  const common = { ownerId: "local", groupId: "kling45", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256, storage: s.getStorage(), dataDir, gates: s.gates };
  const env = { settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local" };
  return { s, common, env, run, picture, sent };
}

/** One talk at a kitchen table, twenty-seven seconds in nine angles: a scene the model can hold in one clip. */
const LONG_TALK = JSON.stringify({
  story: "", characters: [{ name: "Ines", look: "woman, 30s, short grey hair" }],
  shots: [{ prompt: "Ines clears the table and says what she has kept from him.", durationSec: 27, openState: "Ines at the table with a stack of plates.", openPeople: ["Ines"], cast: ["Ines"], sound: "plates", cut: "hard", purpose: "She tells him.",
    angles: ["lifts the top plate", "wipes the table with her sleeve", "sets a cup down too hard", "folds a letter in half", "turns the lamp towards the door", "pushes a chair in", "picks the keys up", "puts the keys in the cup", "blows the lamp out"].map((does, i) => ({ sec: 3, size: i % 2 ? "medium" : "close", camera: "eye level, still", action: `Ines ${does}`, ...(i === 3 ? { says: "I read it." } : {}) })),
    dialogue: [{ who: "Ines", line: "I read it." }] }],
});

describe.each(PINS)("a long scene on Kling 4.5 ($provider)", (pin) => {
  const plan = async (final?: string) => {
    const t = setup(pin, { plan: LONG_TALK, ...(final ? { final } : {}) }), { s } = t;
    const job = await enqueuePlanJob({ ownerId: "local", body: { short: "[plan] A drama: Ines clears the table and tells him she read the letter.", groupId: "group_LONGTALK00000000", genre: "drama" }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, hash: nodeSha256 });
    await t.run("plan");
    const shots = (await s.repository.listShots(job.payload.projectId, { limit: 50 })).items, asked = t.sent.map((row) => JSON.stringify(row.input)).join("\n");
    const { problems } = await refreshShotRoutes({ ...t.env, projectId: job.payload.projectId });
    s.db.close();
    return { shots, asked, problems };
  };
  it("is kept whole where drafts and HD can both hold it", async () => {
    const { shots, asked, problems } = await plan();
    expect(asked).toContain("A scene of up to about 30 seconds is one shot");
    expect(shots.map((shot) => shot.durationSec)).toEqual([27]); expect(shots[0]!.spec!.angles).toHaveLength(9); expect(shots[0]!.prompt).toContain("[24-27s]");
    expect(problems).toEqual([]);
  }, 60_000);
  it("is planned no longer than the HD model makes, so its HD can always be finished", async () => {
    const { shots, asked, problems } = await plan("fal:fal-ai/kling-video/o3/standard/reference-to-video");
    expect(asked).toContain("A scene of up to about 15 seconds is one shot"); expect(asked).not.toMatch(/up to about 30 seconds|up to 45 seconds/);
    expect(Math.max(...shots.map((shot) => shot.durationSec))).toBeLessThanOrEqual(15);
    expect(problems).toEqual([]);
  }, 60_000);
});

describe.each(PINS)("a film on Kling 4.5 ($provider)", (pin) => {
  it("is planned to its room, pictured, routed, priced and drafted on it, sent its frames alone", async () => {
    const t = setup(pin);
    const { s, common, env, run, picture, sent } = t;
    // Planned with the model's own hint and lengths: its room is no one's fixed ceiling.
    const job = await enqueuePlanJob({ ownerId: "local", body: { short: "[plan] Ines and her robot wait at the harbour for a light to return.", groupId: "group_KLING45000000000" }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, hash: nodeSha256 });
    const projectId = job.payload.projectId;
    await run("plan");
    const asked = sent.map((row) => JSON.stringify(row.input)).join("\n");
    expect(asked).toContain("follows long, detailed prompts");
    expect(asked).toMatch(/3 (?:to|and) 45 seconds|3-45|from 3 to 45/);
    const planned = (await s.repository.listShots(projectId, { limit: 50 })).items;
    expect(planned).toHaveLength(3);
    expect(planned.map((shot) => (shot.spec?.subjects ?? []).map((row) => `${row.label}${row.enters ? " enters" : ""}`))).toEqual([["Ines", "Bolt"], ["Bolt enters"], ["Ines", "Bolt"]]);

    // Pictured: the cast are avatars, each shot knows who is in it, and each has its first frame, as Make pictures leaves them.
    const project = (await s.repository.getProject(projectId))!;
    const memory = project.world.memory ?? parseWorld(project.world).memory!;
    const now = new Date().toISOString();
    const uses = new Map<string, ReferenceUse>();
    const cast: CastItem[] = [];
    for (const item of memory.cast) {
      const id = `ava_${item.name.toLowerCase()}`;
      await s.repository.saveAvatar({ id, ownerId: "local", name: item.name, look: item.description, locked: true, views: [{ id: `${id}_v0`, label: "Front", assetId: await picture(`ast_${item.name.toUpperCase()}`), position: 0 }], createdAt: now, updatedAt: now });
      const use: ReferenceUse = { source: { type: "avatar", id }, role: "identity", strength: 1, character: item.name, characterSource: `cast:${item.id}` };
      uses.set(item.name, use); cast.push({ ...item, references: [use] });
    }
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...memory, look: { ...memory.look, stylePackId: "cel", photoreal: false }, cast } } });
    for (const [i, shot] of planned.entries()) await s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: await picture(`ast_START${i}`), references: (shot.spec?.subjects ?? []).map((row) => uses.get(row.label)!) });
    const shots = (await s.repository.listShots(projectId, { limit: 50 })).items;

    // Routed: all three stay on it. Bolt comes into the second partway, and the end picture Make pictures has still to make will
    // show him, so there is nothing to say and nothing to do.
    const only = shots.map((shot) => shot.id);
    const own = `${pin.provider}:${pin.id}`;
    const routes = async (sending = false) => { forgetRoutes(); return refreshShotRoutes({ ...env, projectId, only, ...(sending ? { sending } : {}) }); };
    const routeOf = (list: Awaited<ReturnType<typeof routes>>["shots"], i: number) => list.find((shot) => shot.id === shots[i]!.id)!.spec!.route!;
    const before = await routes();
    expect(before.problems).toEqual([]);
    for (const i of [0, 1, 2]) expect(routeOf(before.shots, i)).toMatchObject({ model: own, name: "Kling 4.5", speaks: true, madeSec: shots[i]!.durationSec });
    expect(routeLines(before)).toEqual([]);
    // Sent without that picture (pictures skipped, or end pictures off) it goes where Bolt's own picture can be sent, said as that.
    for (const how of ["skipped", "off"] as const) {
      const at = (await s.repository.getProject(projectId))!;
      if (how === "off") await s.repository.saveProject({ ...at, world: { ...at.world, endPictures: false } });
      const moved = await routes(how === "skipped");
      expect(routeOf(moved.shots, 1).model, how).not.toBe(own);
      expect(routeLines(moved)).toEqual(["2 shots go to Kling 4.5.", `1 shot goes to ${routeOf(moved.shots, 1).name}: someone comes in partway, and ${routeOf(moved.shots, 1).name} can be shown their picture.`]);
      await s.repository.saveProject(at);
    }
    // A shot that carries on from the one before has no picture of its own. While that one's camera holds still it opens on
    // the same view, so its end picture is made from there.
    const pictures = { ownerId: "local", groupId: "kling45", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256, projectId, endsTakeLastFrame: true };
    const [lead, enters] = [shots[0]!, (await s.repository.getShot(shots[1]!.id))!];
    await s.repository.updateShot(enters.id, { cut: "continue", startFrom: "previous", startImageAssetId: null });
    expect(routeOf((await routes()).shots, 1).model).toBe(own);
    const ends = await enqueueMissingPictures({ ...pictures, shotIds: [enters.id] });
    expect(ends.map((row) => (row.payload as ImagePayload).shotPicture)).toEqual(["end"]);
    expect((ends[0]!.payload as ImagePayload).references.map((use) => `${use.role}:${use.source.id}`).sort()).toEqual(["identity:ast_BOLT", `scene:${lead.startImageAssetId}`]);
    await s.jobQueue.cancel(ends[0]!.id);
    await s.repository.updateShot(enters.id, { cut: "hard", startFrom: "image", startImageAssetId: enters.startImageAssetId });
    // With the end picture made, the frames carry him.
    await s.repository.updateShot(enters.id, { endImageAssetId: await picture("ast_END1") });
    const after = await routes(true);
    expect(routeOf(after.shots, 1)).toMatchObject({ model: own, name: "Kling 4.5" });
    expect(routeRefusal(after)).toBeNull();

    // Its own sound is the film's speech: no voice track, no lip sync over a clip that already speaks.
    const film = await decideFilmSpeech({ project: (await s.repository.getProject(projectId))!, shots: (await s.repository.listShots(projectId, { limit: 50 })).items, settings: s.settings, repository: s.repository });
    expect(projectSound(film.world).talking).toBe("native");

    // Drafted from the shots chosen, as the Planner drafts them: on the model, at each shot's length and the model's smallest size.
    // A narrator's line names someone, as a storyteller's does.
    await s.repository.updateShot(shots[1]!.id, { spec: { ...(await s.repository.getShot(shots[1]!.id))!.spec, sound: { dialogue: [{ who: "NARRATOR", line: "That night, Bolt came home to Ines." }] } } as never });
    sent.length = 0;
    await enqueueRenderScope({ ...common, projectId, scope: { kind: "shots", shotIds: shots.map((shot) => shot.id) }, joinAfter: false });
    const rates = (pin.provider === "replicate" ? replicateListedRates(pin.id) : falListedRates(pin.id))!;
    expect(rates, pin.id).toBeTruthy();
    for (const _ of shots) {
      const done = await run("video");
      expect(done.status).toBe("succeeded");
      const payload = done.payload as VideoPayload;
      const i = shots.findIndex((shot) => shot.id === payload.shotId); const shot = (await s.repository.getShot(shots[i]!.id))!;
      expect(payload.routingError, `shot ${i + 1}`).toBeUndefined();
      expect(payload).toMatchObject({ model: pin.id, resolution: "480p", durationSec: shot.durationSec, generateAudio: true, framesShowCast: true });
      const { model, input } = sent.at(-1)!;
      expect(model).toBe(pin.id);
      expect(Object.keys(input).sort()).toEqual([...(pin.provider === "replicate" ? ["aspect_ratio"] : []), "duration", ...(i === 1 ? [pin.end] : []), "prompt", "resolution", pin.start].sort());
      expect(String(input[pin.start])).toMatch(/^https:/);
      // No picture of anyone is sent, so none is spoken of, no one is called by name, and whoever comes in is known by the last frame.
      const words = String(input.prompt);
      expect(words.replace(/"[^"]*"/g, "")).not.toMatch(/@image_|attached picture|\bInes\b|\bBolt\b/);
      // The model reads a spoken line out loud, so it is sent word for word, the names in it too.
      if (i === 1) expect(words).toContain('says: "That night, Bolt came home to Ines."');
      expect(words).toContain("a small round robot with one green eye");
      if (i === 1) expect(words).toContain("exactly as in the last frame"); else expect(words).toContain("exactly as in the first frame");
      if (i === 2) expect(words).toContain("Is it coming back?");
      // The price shown is the seconds at this size on this provider's page.
      const price = await estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { kind: "video", durationSec: shot.durationSec, resolution: "480p", shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: false, missing: false, hasAudio: true, modelRates: { id: pin.id, rates } } });
      expect(price.lines.find((line) => line.label === "Draft")).toMatchObject({ model: pin.id, microUsd: shot.durationSec * pin.perSecond });
    }
    expect(await s.jobQueue.claim({ kinds: ["video"] })).toBeNull();
    s.db.close();
  }, 60_000);
});
