import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { missingProviderMessage, JSON_ONLY_LINE, RiffError, DISPLAY_LINE, LOOK_LOCK_LINE, NO_BRAND_LINE, OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, PICTURE_CHECK_SKIPPED, PLAN_TEMPLATES, QA_PAID_TIMEOUT_MS, STILL_OBJECT_USE, backOnlyLine, invalidInput, parseWorld, picksForTier, resolveRole, type CastItem, type ImagePayload, type ImageResult, type Job, type ProviderClient } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { CHECK_RETRY_WAITS_MS } from "../vision/picture-check.js";
import { createImageHandler } from "../worker/handlers/image.js";
import { addPlannerShot } from "./shot-authoring.js";
import { patchPlannerShot } from "./plan-api.js";
import { continueAfterPlaceLeads, enqueueEndPicture, enqueueShotAngle, enqueueMissingPictures, enqueueShotPicture, enqueueShotPreview, pictureBrief, remakeFaultyPicture, SAME_PEOPLE } from "./shot-pictures.js";
import { bindCastSheet, enqueueCastSheets, remakeFaultySheet } from "./cast-sheets.js";
import { estimateFromQuery } from "../usage/estimate-job.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const NOW = "2026-11-11T00:00:00.000Z";
const person = (id: string, name: string, extra: Partial<CastItem> = {}): CastItem => ({ id, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...extra });
const CHECK = "You check one generated picture for faults";

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-picture-sense-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false);
  /** What each picture check is to find, in order; when it runs out, pictures are clean. */
  const script: string[] = [];
  /** Every request sent, as the provider got it. */
  const sent: Array<{ prompt: string; images: number }> = [];
  const state = {
    visionKey: true, refuse: 0,
    /** How far the clock has moved on: every wait moves it, so a call that is waited for too long runs out of time as it would for a person. */
    waited: 0,
    /** How long each picture takes to make, beyond its waits. */
    pictureMs: 0,
    /** The checking model takes calls and never starts one. */
    checkerAsleep: false,
  };
  const neverStarts = new Set<string>();
  const wrap = (base: ProviderClient): ProviderClient => ({
    ...base,
    submit: async (body, signal) => {
      const input = { ...(body.input ?? {}) } as Record<string, unknown>;
      const prompt = String(input.prompt ?? "");
      sent.push({ prompt, images: JSON.stringify(input).split("http").length - 1 });
      // A provider under load turns a call away with a rate limit; its message even mentions a key.
      if (prompt.startsWith(CHECK) && state.refuse > 0) { state.refuse -= 1; throw new RiffError("provider_rate_limited", "The provider is busy for this key.", "Try again in a moment.", { retryable: true }); }
      if (prompt.startsWith(CHECK)) { const found = script.shift(); if (found) input.prompt = `${prompt}\n[${found}]`; }
      const made = await base.submit({ ...body, input: input as never }, signal);
      if (!prompt.startsWith(CHECK)) state.waited += state.pictureMs;
      else if (state.checkerAsleep) neverStarts.add(made.id);
      return made;
    },
    getPrediction: async (id, signal, urls) => neverStarts.has(id) ? { id, status: "starting", output: null, error: null } as never : base.getPrediction(id, signal, urls),
  });
  const clients = { fal: wrap(createFakeProvider({ kind: "fal" })), replicate: wrap(createFakeProvider({ kind: "replicate" })) };
  const image = createImageHandler(() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() + state.waited }, hash: nodeSha256, sleep: async (ms) => { state.waited += ms; },
    clientFor: ({ role, roles }) => {
      if (role === "qaVision" && !state.visionKey) { const copy = missingProviderMessage("replicate"); throw invalidInput(copy.message, copy.hint); }
      const pick = resolveRole(roles, role); return { pick, client: (clients as Record<string, ProviderClient>)[pick.provider]! };
    } }));
  const opts = { ownerId: "local", groupId: "sense", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  async function runImage(): Promise<Job> {
    const claimed = (await s.jobQueue.claim({ kinds: ["image"] }))!;
    const result = await image(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    return (await s.jobQueue.get(claimed.id))!;
  }
  async function picture(id: string) {
    const bytes = fakeStillBytes(); const key = `assets/local/${id.toLowerCase()}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: NOW });
    return id;
  }
  async function withCast(projectId: string, cast: CastItem[], scene?: { setting: string; lighting: string; props: string; colours: string; camera: string }) {
    const project = (await s.repository.getProject(projectId))!;
    const memory = project.world.memory ?? parseWorld(project.world).memory!;
    await s.repository.saveProject({ ...project, world: { ...project.world, ...(scene ? { scene } : {}), memory: { ...memory, ...(scene ? { scene } : {}), revision: memory.revision + 1, cast } } });
  }
  const face = async (id: string, name: string) => [{ source: { type: "asset" as const, id: await picture(id) }, role: "identity" as const, strength: 1, character: name, characterSource: `cast:${id}` }];
  async function list(shotId: string, castIds: string[]) {
    const shot = (await s.repository.getShot(shotId))!;
    const cast = (await s.repository.getProject(shot.projectId))!.world.memory!.cast;
    await s.repository.updateShot(shot.id, { spec: { ...shot.spec, subjects: castIds.map((castId) => ({ castId, label: cast.find((item) => item.id === castId)!.name, action: "" })) } as never });
  }
  const queued = async () => (await s.jobQueue.list({ ownerId: "local", kind: ["image"], status: ["queued"] }, { limit: 20 })).items;
  return { s, dataDir, opts, runImage, picture, withCast, face, list, queued, script, sent, state };
}

const MARCUS_LOOK = "40s, Black man, shaved head, medium build, white apron over black t-shirt and jeans, athletic sneakers";
const DIANE_LOOK = "30s, Asian woman, long dark hair in ponytail, slim build, yellow polo shirt with food truck logo, black pants, white sneakers";
const FOOD_TRUCK_SCENE = { setting: "Empty parking lot with two food trucks parked facing each other, cracked asphalt ground, chain-link fence in background", lighting: "Bright afternoon sunlight", props: "Red food truck frame-left, yellow food truck frame-right, metal folding table between them in center", colours: "", camera: "" };
// Three shots of a food-truck argument whose pictures drew the listener twice, as planned.
const SHOT_6 = "Marcus stands frame-left near the table in medium shot with back of his pointing hand and shoulder visible in lower frame-right foreground, Diane frame-right in medium shot steps forward camera-left two steps toward the metal table, yellow food truck behind her, she extends both hands camera-left in pleading gesture, looking camera-left at Marcus Lens: 50mm. Motion: Diane takes two quick steps camera-left toward the table. Blocking: Marcus frame-left in foreground out of focus, Diane frame-right moves toward center table. Ends with: Diane stands near table with both hands extended camera-left toward Marcus.";
const SHOT_9 = "Marcus in medium shot frame-left leaning over the table with both hands planted on it, looking camera-right, Diane's yellow-shirted shoulder and ponytail visible in lower frame-right foreground out of focus, Marcus lifts his right hand from the table and points camera-right emphatically, white apron and black shirt bright in sunlight Lens: 50mm. Motion: Marcus lifts right hand from table and points camera-right accusingly at Diane. Blocking: Diane frame-right in foreground out of focus, Marcus frame-left leaning on table. Ends with: Marcus pointing camera-right, left hand still on table.";
const SHOT_16 = "Diane in close shot frame-right at the table, she releases her grip and both hands fly up to frame her face with fingers spread beside her cheeks, looking camera-left at Marcus, yellow truck blurred behind her in bright sun Lens: 50mm. Motion: Diane's hands fly up. Blocking: Diane frame-right at table. Ends with: Diane standing straight with hands beside face, staring camera-left.";

async function foodTruck(t: ReturnType<typeof setup>, words: string, listed: string[]) {
  const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: words });
  await t.withCast(shot.projectId, [person("cast_marcus", "Marcus", { description: MARCUS_LOOK, references: await t.face("ast_marcus", "Marcus") }), person("cast_diane", "Diane", { description: DIANE_LOOK, references: await t.face("ast_diane", "Diane") })], FOOD_TRUCK_SCENE);
  await t.list(shot.id, listed);
  return shot;
}
const sources = (payload: ImagePayload) => payload.references.map((use) => use.source.id);

describe("a picture is sent only the people in its frame", () => {
  it("food truck shot 9: the listener over the shoulder sends no picture and is described as a back", async () => {
    const t = setup();
    const shot = await foodTruck(t, SHOT_9, ["cast_marcus", "cast_diane"]);
    const payload = (await enqueueShotPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    expect(sources(payload)).toContain("ast_marcus");
    expect(sources(payload)).not.toContain("ast_diane");
    expect(payload.prompt).not.toContain("Diane");
    expect(payload.prompt).toContain("the person in the foreground's yellow-shirted shoulder and ponytail visible in lower frame-right foreground");
    expect(payload.prompt).toContain(backOnlyLine(DIANE_LOOK));
    expect(payload.prompt).toContain("Exactly 2 people are in this picture, one of them seen only from behind, each drawn once");
    // Her look line is said once, for her back, and never as a person to draw in full.
    expect(payload.prompt).not.toContain(`Diane: ${DIANE_LOOK}`);
    expect(payload.prompt.split(DIANE_LOOK)).toHaveLength(2);
    expect(payload.prompt).toContain(`Marcus: ${MARCUS_LOOK}`);
    expect(payload.prompt).toContain(LOOK_LOCK_LINE);
    expect(payload.check).toEqual({ kind: "shot", people: 2 });
    await t.runImage();
    const made = t.sent.find((row) => !row.prompt.startsWith(CHECK))!.prompt;
    expect(made).toContain("Image 1: only who this character is: the face, hair, skin tone, build and clothes. Draw them once, in this shot's own pose and place.");
    expect(made).not.toContain("Image 2: only who");
    expect(made).not.toContain("keep face and features");
    t.s.db.close();
  }, 30_000);

  it("food truck shot 16: a person only looked at sends no picture and no look line", async () => {
    const t = setup();
    const shot = await foodTruck(t, SHOT_16, ["cast_diane"]);
    const payload = (await enqueueShotPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    expect(sources(payload)).toEqual(expect.arrayContaining(["ast_diane"]));
    expect(sources(payload)).not.toContain("ast_marcus");
    expect(payload.prompt).not.toContain("Marcus");
    expect(payload.prompt).not.toContain("shaved head");
    expect(payload.prompt).toContain("looking camera-left at someone out of frame");
    expect(payload.prompt).toContain("Exactly one person is in this picture, drawn once: no one else");
    expect(payload.check).toEqual({ kind: "shot", people: 1 });
    t.s.db.close();
  }, 30_000);

  it("food truck shot 6: the man the blocking puts in the foreground out of focus is a back, and the scene names no people", async () => {
    const t = setup();
    const shot = await foodTruck(t, SHOT_6, ["cast_marcus", "cast_diane"]);
    const project = (await t.s.repository.getProject(shot.projectId))!;
    const peopled = { ...FOOD_TRUCK_SCENE, setting: `${FOOD_TRUCK_SCENE.setting}, Marcus by the red truck, Diane by the yellow truck` };
    await t.s.repository.saveProject({ ...project, world: { ...project.world, scene: peopled, memory: { ...project.world.memory!, scene: peopled } } });
    const payload = (await enqueueShotPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    expect(sources(payload)).toContain("ast_diane");
    expect(sources(payload)).not.toContain("ast_marcus");
    expect(payload.prompt).not.toContain("Marcus");
    expect(payload.prompt).toContain(backOnlyLine(MARCUS_LOOK));
    // The scene line keeps the place and drops the clauses that place the cast.
    const words = pictureBrief((await t.s.repository.getShot(shot.id))!, (await t.s.repository.getProject(shot.projectId))!).words;
    expect(words).not.toMatch(/by the red truck|by the yellow truck/);
    expect(words).toContain("Scene: Empty parking lot with two food trucks parked facing each other, cracked asphalt ground, chain-link fence in background.");
    t.s.db.close();
  }, 30_000);
});

describe("things make physical sense, whatever they are", () => {
  // One of each kind of thing a brief can sell: a device, a container, a vehicle, a tool, a garment.
  const THINGS = [
    { name: "the light blue handset", look: "a flat light blue slab with three round lenses in a row on one face and glass on the other", with: "a glass flask" },
    { name: "the steel thermos", look: "a brushed steel cylinder with a black screw lid and a side handle", with: "a paper cup" },
    { name: "the red scooter", look: "a red two-wheeled scooter with a round headlamp and a tan seat", with: "a helmet" },
    { name: "the cordless drill", look: "a yellow drill with a black grip and a battery under the handle", with: "a box of screws" },
    { name: "the green rain jacket", look: "a green hooded jacket with a front zip and two chest pockets", with: "a striped scarf" },
  ] as const;

  async function ad(t: ReturnType<typeof setup>, words: string, thing: { name: string; look: string } = THINGS[0]) {
    const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: words });
    await t.withCast(shot.projectId, [
      person("cast_maya", "Maya", { description: "20s, long dark hair in a high ponytail, white tank top", references: await t.face("ast_maya", "Maya") }),
      { ...person("cast_thing", thing.name, { description: thing.look }), kind: "product", references: [{ source: { type: "asset", id: await t.picture("ast_thing") }, role: "object", strength: 1 }] },
    ]);
    return shot;
  }

  it.each(THINGS.map((thing) => [thing.name, thing] as const))("any object beside another is its own thing with its parts in place: %s", async (_name, thing) => {
    const t = setup();
    const shot = await ad(t, `Maya holds ${thing.name} in one hand and ${thing.with} in the other, in a bright room`, thing);
    await t.list(shot.id, ["cast_maya", "cast_thing"]);
    const payload = (await enqueueShotPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    // The same general rules whatever the object is, in the same order.
    const brief = pictureBrief((await t.s.repository.getShot(shot.id))!, (await t.s.repository.getProject(shot.projectId))!);
    expect(brief.rules).toEqual([expect.stringContaining("Exactly one person is in this picture"), OBJECT_APART_LINE, OBJECT_STRUCTURE_LINE, LOOK_LOCK_LINE, DISPLAY_LINE, NO_BRAND_LINE]);
    for (const line of brief.rules) expect(payload.prompt).toContain(line);
    expect(sources(payload)).toEqual(expect.arrayContaining(["ast_maya", "ast_thing"]));
    await t.runImage();
    const made = t.sent.find((row) => !row.prompt.startsWith(CHECK))!.prompt;
    expect(made).toContain(STILL_OBJECT_USE);
    expect(made).not.toContain("object only");
    t.s.db.close();
  }, 30_000);

  it("an object the shot does not show sends no picture; the general rules are still said", async () => {
    const t = setup();
    const shot = await ad(t, "Maya drinks from a glass flask in a bright room");
    await t.list(shot.id, ["cast_maya"]);
    const payload = (await enqueueShotPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    expect(payload.prompt).not.toContain(OBJECT_APART_LINE);
    for (const line of [OBJECT_STRUCTURE_LINE, DISPLAY_LINE, NO_BRAND_LINE]) expect(payload.prompt).toContain(line);
    expect(sources(payload)).not.toContain("ast_thing");
    t.s.db.close();
  }, 30_000);

  it("the rules follow the words while the model's prompt has room, whole lines only", async () => {
    const { withRules } = await import("./image-api.js");
    expect(withRules("A boat.", ["Rule one.", "A much longer second rule.", "Three."], 18)).toBe("A boat. Rule one. Three.");
    expect(withRules("A boat.", ["Rule one."], 0)).toBe("A boat.");
    expect(withRules("A boat. Rule one.", ["Rule one."], 100)).toBe("A boat. Rule one.");
  });

  it.each(PLAN_TEMPLATES.map((template) => [template.id, template] as const))("every picture of the %s format carries the rules", async (_id, template) => {
    const t = setup();
    const presenter = template.needs.includes("presenter") || template.talking === "lines";
    const product = template.needs.includes("product");
    const thing = THINGS[PLAN_TEMPLATES.indexOf(template) % THINGS.length]!;
    const words = `${presenter ? "Maya" : "A pair of hands"} ${product ? `holds ${thing.name} up beside ${thing.with}` : "walks through a sunlit market street"}`;
    const shot = await ad(t, words, thing);
    const project = (await t.s.repository.getProject(shot.projectId))!;
    await t.s.repository.saveProject({ ...project, aspectRatio: template.aspect, world: { ...project.world, format: template.id } });
    await t.list(shot.id, [...(presenter ? ["cast_maya"] : []), ...(product ? ["cast_thing"] : [])]);
    const payload = (await enqueueShotPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    for (const line of [OBJECT_STRUCTURE_LINE, DISPLAY_LINE, NO_BRAND_LINE]) expect(payload.prompt).toContain(line);
    expect(payload.check?.kind).toBe("shot");
    if (presenter) { expect(payload.prompt).toContain("Exactly one person is in this picture"); expect(payload.prompt).toContain(LOOK_LOCK_LINE); }
    if (product) expect(payload.prompt).toContain(OBJECT_APART_LINE);
    t.s.db.close();
  }, 30_000);

  it("a preview and an end picture carry the rules about things, and are checked", async () => {
    const t = setup();
    const first = await ad(t, "Maya holds the steel thermos. Ends with: Maya puts the steel thermos on the counter.", THINGS[1]);
    const second = await addPlannerShot({ ownerId: "local", repository: t.s.repository, projectId: first.projectId, prompt: "Maya turns the steel thermos over" });
    await enqueueShotPicture({ ...t.opts, shotId: first.id });
    await t.runImage();
    const preview = (await enqueueShotPreview({ ...t.opts, shotId: second.id })).payload as ImagePayload;
    expect(preview.prompt).toContain(OBJECT_APART_LINE);
    expect(preview.check).toEqual({ kind: "shot", people: 1 });
    const end = (await enqueueEndPicture({ ...t.opts, shotId: first.id })).payload as ImagePayload;
    expect(end.prompt).toContain(OBJECT_STRUCTURE_LINE);
    expect(end.prompt).toContain(DISPLAY_LINE);
    expect(end.prompt).toContain(NO_BRAND_LINE);
    expect(end.prompt).not.toMatch(/Exactly one person|Every person appears once/);
    t.s.db.close();
  }, 30_000);

  it("people with no picture are invented once: the first picture goes alone and the other places follow from it", async () => {
    const t = setup();
    const kitchen = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "She shows the bottle in the kitchen" });
    const sofa = await addPlannerShot({ ownerId: "local", repository: t.s.repository, projectId: kitchen.projectId, prompt: "She waves from the sofa" });
    await patchPlannerShot({ ownerId: "local", shotId: sofa.id, patch: { cut: "hard" }, repository: t.s.repository });
    for (const [shot, setting] of [[kitchen, "a bright kitchen"], [sofa, "a living room"]] as const) await t.s.repository.updateShot(shot.id, { spec: { ...(await t.s.repository.getShot(shot.id))!.spec, setting } as never });
    const jobs = await enqueueMissingPictures({ ...t.opts, projectId: kitchen.projectId });
    // Two places, nobody with a picture: made together, each place drew its own presenter.
    expect(jobs).toHaveLength(1);
    expect((jobs[0]!.payload as ImagePayload).shotId).toBe(kitchen.id);
    const done = await t.runImage();
    expect(await continueAfterPlaceLeads({ ...t.opts, job: done })).toBe(true);
    const next = (await t.queued())[0]!.payload as ImagePayload;
    expect(next.shotId).toBe(sofa.id);
    expect(next.prompt).toContain(SAME_PEOPLE);
    expect(sources(next)).toContain((done.result as ImageResult).assetIds[0]);
    t.s.db.close();
  }, 30_000);
});

describe("a picture is looked at before it is used", () => {
  async function oneShot(t: ReturnType<typeof setup>) {
    const shot = await foodTruck(t, SHOT_9, ["cast_marcus", "cast_diane"]);
    const job = await enqueueShotPicture({ ...t.opts, shotId: shot.id });
    return { shot, job };
  }
  const checks = (t: ReturnType<typeof setup>) => t.sent.filter((row) => row.prompt.startsWith(CHECK));

  it("a clean picture is checked once, with the cast picture beside it, and is not remade", async () => {
    const t = setup();
    const { shot } = await oneShot(t);
    const done = await t.runImage();
    expect((done.result as ImageResult).check).toEqual({ faults: [] });
    expect(checks(t)).toHaveLength(1);
    // The still and the one cast picture it was made from (Marcus; Diane is a back and sent none).
    expect(checks(t)[0]!.images).toBe(2);
    expect(checks(t)[0]!.prompt).toContain("more or fewer than 2 people");
    expect(checks(t)[0]!.prompt).toContain("the picture after it shows who each person should be");
    expect(await remakeFaultyPicture({ ...t.opts, job: done })).toBe(false);
    expect((await t.s.repository.getShot(shot.id))!.spec?.pictureNote).toBeUndefined();
    t.s.db.close();
  }, 30_000);

  it("a faulty picture is remade once with the fault named, and the better one is kept", async () => {
    const t = setup();
    const { shot } = await oneShot(t);
    t.script.push("check:duplicate,text");
    const first = await t.runImage();
    const made = (first.result as ImageResult).assetIds[0]!;
    expect((first.result as ImageResult).check!.faults.map((fault) => fault.id)).toEqual(["duplicate", "text"]);
    expect((await t.s.repository.getShot(shot.id))!.spec?.pictureNote).toEqual({ assetId: made, note: "Check this picture: the same person appears twice; lettering or a brand is shown." });
    // One the person improved is theirs: it is not made again from the shot's words.
    expect(await remakeFaultyPicture({ ...t.opts, job: { ...first, payload: { ...(first.payload as ImagePayload), editSource: { assetId: "ast_before", sourceJobId: "job_before", change: "warmer light" } } } })).toBe(false);
    expect(await remakeFaultyPicture({ ...t.opts, job: first })).toBe(true);
    const again = (await t.queued())[0]!.payload as ImagePayload;
    expect(again.replaces).toBe(made);
    expect(again.priorFaults!.map((fault) => fault.id)).toEqual(["duplicate", "text"]);
    expect(again.prompt).toContain("The last attempt at this picture went wrong: the same person was drawn twice; draw each person once only; lettering or a brand was shown");
    expect(sources(again)).not.toContain(made);
    // Riff's lines travel with the job, the fault line first, so the send step drops the least important ones, never the
    // fault line or the words, when the legend needs room. Without this, remakes were refused as too long.
    expect(again.ruleLines?.[0]).toMatch(/^The last attempt at this picture went wrong/);
    expect(again.ruleLines!.length).toBeGreaterThan(1);
    for (const line of again.ruleLines!) expect(again.prompt).toContain(line);
    const second = await t.runImage();
    const remade = (second.result as ImageResult).assetIds[0]!;
    expect((second.result as ImageResult).check).toEqual({ faults: [] });
    const after = (await t.s.repository.getShot(shot.id))!;
    expect(after.startImageAssetId).toBe(remade);
    expect(after.spec?.pictureNote).toBeUndefined();
    // Once only: a remake is never remade.
    expect(await remakeFaultyPicture({ ...t.opts, job: second })).toBe(false);
    expect(checks(t)).toHaveLength(2);
    t.s.db.close();
  }, 30_000);

  it("when the remake is no better the first picture stays and the shot is marked", async () => {
    const t = setup();
    const { shot } = await oneShot(t);
    t.script.push("check:duplicate", "check:duplicate,fused");
    const first = await t.runImage();
    const made = (first.result as ImageResult).assetIds[0]!;
    expect(await remakeFaultyPicture({ ...t.opts, job: first })).toBe(true);
    const second = await t.runImage();
    expect((second.result as ImageResult).check).toMatchObject({ kept: made });
    const after = (await t.s.repository.getShot(shot.id))!;
    expect(after.startImageAssetId).toBe(made);
    expect(after.spec?.pictureNote).toEqual({ assetId: made, note: "Check this picture: the same person appears twice." });
    expect(await remakeFaultyPicture({ ...t.opts, job: second })).toBe(false);
    expect(await t.queued()).toHaveLength(0);
    t.s.db.close();
  }, 30_000);

  it("a remake with fewer faults is kept and still marked", async () => {
    const t = setup();
    const { shot } = await oneShot(t);
    t.script.push("check:duplicate,structure", "check:structure");
    const first = await t.runImage();
    await remakeFaultyPicture({ ...t.opts, job: first });
    const second = await t.runImage();
    const remade = (second.result as ImageResult).assetIds[0]!;
    const after = (await t.s.repository.getShot(shot.id))!;
    expect(after.startImageAssetId).toBe(remade);
    expect(after.spec?.pictureNote).toEqual({ assetId: remade, note: "Check this picture: an object has an impossible structure." });
    t.s.db.close();
  }, 30_000);

  it("stays inside the call cap: with room for one call the picture is made and the check is skipped with a note", async () => {
    const t = setup();
    t.s.settings.set("budget", { perJobCalls: 1, perProjectCalls: 100, perJobRetries: 3, perProjectRetries: 12 });
    const { shot } = await oneShot(t);
    const done = await t.runImage();
    expect((done.result as ImageResult).check).toEqual({ faults: [], note: PICTURE_CHECK_SKIPPED.cap });
    expect(checks(t)).toHaveLength(0);
    expect((await t.s.repository.getShot(shot.id))!.startImageAssetId).toBe((done.result as ImageResult).assetIds[0]);
    expect(await remakeFaultyPicture({ ...t.opts, job: done })).toBe(false);
    t.s.db.close();
  }, 30_000);

  it("with no key for the checking model it is skipped with a note", async () => {
    const t = setup();
    t.state.visionKey = false;
    await oneShot(t);
    const done = await t.runImage();
    expect((done.result as ImageResult).check).toEqual({ faults: [], note: PICTURE_CHECK_SKIPPED.noKey });
    t.s.db.close();
  }, 30_000);

  it("a reply that cannot be read is asked for once more in JSON, and a readable second answer counts", async () => {
    const t = setup();
    await oneShot(t);
    t.script.push("check-bad", "check:duplicate");
    const done = await t.runImage();
    expect((done.result as ImageResult).check?.faults.map((row) => row.id)).toEqual(["duplicate"]);
    expect((done.result as ImageResult).check?.note).toBeUndefined();
    const asks = t.sent.filter((row) => row.prompt.startsWith(CHECK));
    expect(asks).toHaveLength(2);
    expect(asks[1]!.prompt).toContain(JSON_ONLY_LINE);
    // What came back the first time is kept in the log for whoever looks.
    expect((await t.s.log.list(done.id)).some((row) => row.action === "picture_check_unread" && JSON.stringify(row.detail).includes("I cannot say."))).toBe(true);
    t.s.db.close();
  }, 30_000);

  it("a checking model that turns the call away for now is asked again after each wait, and is never reported as a missing key", async () => {
    const t = setup();
    await oneShot(t);
    // A run of refusals left most of a film's pictures unchecked when it was asked only twice.
    t.state.refuse = CHECK_RETRY_WAITS_MS.length;
    const once = await t.runImage();
    expect((once.result as ImageResult).check).toEqual({ faults: [] });
    // Asked four times in all: turned away three times, answered on the fourth.
    expect(t.sent.filter((row) => row.prompt.startsWith(CHECK))).toHaveLength(CHECK_RETRY_WAITS_MS.length + 1);
    t.s.db.close();
    const u = setup();
    await oneShot(u);
    u.state.refuse = 50;
    const twice = await u.runImage();
    expect((twice.result as ImageResult).check).toEqual({ faults: [], note: PICTURE_CHECK_SKIPPED.refused });
    expect(PICTURE_CHECK_SKIPPED.refused).not.toMatch(/key/i);
    u.s.db.close();
  }, 30_000);

  it("a picture that took longer to make than a check may take is still checked, once", async () => {
    const t = setup();
    await oneShot(t);
    t.state.pictureMs = QA_PAID_TIMEOUT_MS + 30_000;
    const done = await t.runImage();
    expect((done.result as ImageResult).check).toEqual({ faults: [] });
    expect(checks(t)).toHaveLength(1);
    t.s.db.close();
  }, 30_000);

  it("a checking model that never starts is asked twice, and the picture is kept without a longer wait", async () => {
    const t = setup();
    await oneShot(t);
    t.state.checkerAsleep = true;
    const done = await t.runImage();
    expect((done.result as ImageResult).check).toEqual({ faults: [], note: PICTURE_CHECK_SKIPPED.refused });
    expect(checks(t)).toHaveLength(2);
    // Two whole calls, the short wait between them, and the making of the picture itself.
    expect(t.state.waited).toBeLessThan(2 * QA_PAID_TIMEOUT_MS + 60_000);
    t.s.db.close();
  }, 30_000);

  it("a reply unreadable twice is neither a clean picture nor a faulty one", async () => {
    const t = setup();
    await oneShot(t);
    t.script.push("check-bad", "check-bad");
    const done = await t.runImage();
    expect((done.result as ImageResult).check).toEqual({ faults: [], note: PICTURE_CHECK_SKIPPED.unread });
    expect(await remakeFaultyPicture({ ...t.opts, job: done })).toBe(false);
    t.s.db.close();
  }, 30_000);

  it("is a setting: switched off, nothing is checked", async () => {
    const t = setup();
    t.s.settings.set("qa", { ...t.s.settings.getQa(), pictureCheck: false });
    const { job } = await oneShot(t);
    expect((job.payload as ImagePayload).check).toBeUndefined();
    const done = await t.runImage();
    expect((done.result as ImageResult).check).toBeUndefined();
    expect(checks(t)).toHaveLength(0);
    t.s.db.close();
  }, 30_000);

  it("a cast picture with a fault is made once more before anyone is bound to it, and the better one is bound", async () => {
    const t = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "Maya waves at the camera" });
    await t.withCast(shot.projectId, [person("cast_maya", "Maya", { description: "30s, short black hair, green bomber jacket" })]);
    const [job] = await enqueueCastSheets({ ...t.opts, projectId: shot.projectId });
    expect((job!.payload as ImagePayload).check).toEqual({ kind: "sheet", people: 1 });
    expect((job!.payload as ImagePayload).prompt).toContain(NO_BRAND_LINE);
    t.script.push("check:text", "check:text,fused");
    const first = await t.runImage();
    const made = (first.result as ImageResult).assetIds[0]!;
    // A sheet is one person twice by design: it is never asked about a second copy or panels.
    expect(checks(t)[0]!.prompt).not.toMatch(/^\d+\. (?:duplicate|split): /m);
    expect(await remakeFaultySheet({ ...t.opts, job: first })).toBe(true);
    const again = (await t.queued())[0]!.payload as ImagePayload;
    expect(again.castSheet).toEqual({ projectId: shot.projectId, castId: "cast_maya" });
    expect(again.prompt).toContain("The last attempt at this picture went wrong: lettering or a brand was shown");
    const second = await t.runImage();
    expect(await remakeFaultySheet({ ...t.opts, job: second })).toBe(false);
    expect(await bindCastSheet({ job: second, repository: t.s.repository })).toBe(true);
    // The remake was worse, so the first sheet is the one bound.
    expect((await t.s.repository.getProject(shot.projectId))!.world.memory!.cast[0]!.sheetAssetId).toBe(made);
    t.s.db.close();
  }, 30_000);

  it("its cost is in the estimate: one checking call per picture, and none when switched off", async () => {
    const t = setup();
    const ask = (pictureCheck: boolean) => estimateFromQuery({ dataDir: t.dataDir, settings: t.s.settings, query: { kind: "image", durationSec: 0, shots: 1, count: 3, packs: 1, upscale: false, missing: false, pictureCheck } as never });
    const on = await ask(true);
    const off = await ask(false);
    const text = (value: unknown) => JSON.stringify(value);
    expect(text(on)).toContain("Checking the pictures");
    expect(text(off)).not.toContain("Checking the pictures");
    t.s.settings.set("qa", { ...t.s.settings.getQa(), pictureCheck: false });
    expect(text(await ask(true))).not.toContain("Checking the pictures");
    t.s.db.close();
  }, 30_000);
});

describe("somebody who does not look as their own picture has them", () => {
  const WHITE = "chalk white from hair to shoes, steam trailing from the shoulders", GLASS = "all of him clear green glass";
  const WORDS = "Marcus, chalk white, runs at Diane across the parking lot. Ends with: Marcus and Diane face each other.";
  async function changed(t: ReturnType<typeof setup>, over: Record<string, unknown> = { changed: WHITE }) {
    const shot = await foodTruck(t, WORDS, ["cast_marcus", "cast_diane"]), spec = (await t.s.repository.getShot(shot.id))!.spec!;
    await t.s.repository.updateShot(shot.id, { spec: { ...spec, subjects: spec.subjects!.map((row) => (row.label === "Marcus" ? { ...row, ...over } : row)) } as never });
    return shot;
  }
  it("is drawn, checked and made again as the shot has them, by the face alone", async () => {
    const t = setup(); const shot = await changed(t); t.script.push("check:identity");
    const payload = (await enqueueShotPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    expect(payload.check?.changed).toEqual([{ label: "Marcus", look: WHITE }]); expect(payload.prompt).toContain(`This is how Marcus looks now: ${WHITE}.`);
    expect(payload.prompt).not.toContain(MARCUS_LOOK); expect(payload.prompt).toContain(`Diane: ${DIANE_LOOK}`); expect(payload.prompt).not.toContain(LOOK_LOCK_LINE);
    const first = await t.runImage(), made = t.sent.find((row) => !row.prompt.startsWith(CHECK))!.prompt, asked = t.sent.find((row) => row.prompt.startsWith(CHECK))!.prompt;
    expect(made).toContain("only whose face this character has"); expect(asked).toContain(`meant to look different here (${WHITE}): compare only the face`);
    // The one remake is told the same: matched to all of his picture, he was drawn as he no longer is.
    expect(await remakeFaultyPicture({ ...t.opts, job: first })).toBe(true);
    const again = ((await t.queued())[0]!.payload as ImagePayload).prompt;
    expect(again).toContain("take only the face from the attached picture for whoever has changed"); expect(again).not.toContain("match their face, hair and clothes exactly");
    t.s.db.close();
  }, 30_000);
  it("is so from another angle, and by the end of a shot they turn in", async () => {
    const t = setup(); const before = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "An empty lot." }); await t.s.repository.updateShot(before.id, { startFrom: "image", startImageAssetId: await t.picture("ast_lot") });
    const shot = await changed(t, { changed: WHITE, turns: GLASS }); await t.s.repository.updateShot(shot.id, { cut: "hard" });
    const angle = (await enqueueShotAngle({ ...t.opts, shotId: shot.id, angle: { azimuth: "side-left", elevation: "eye", zoom: "same" } })).payload as ImagePayload;
    expect(angle.prompt).toContain(`This is how Marcus looks now: ${WHITE}.`); expect(angle.prompt).not.toContain(MARCUS_LOOK);
    await t.s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: await t.picture("ast_start") });
    const end = (await enqueueEndPicture({ ...t.opts, shotId: shot.id })).payload as ImagePayload;
    expect(end.prompt).toContain(`Only Marcus has changed by then, all but the face: ${GLASS}.`); expect(end.prompt).not.toContain(MARCUS_LOOK); expect(end.prompt).not.toContain(WHITE);
    t.s.db.close();
  }, 30_000);
  it("stays while the shot's words are written again, however little of them is saved on the way", async () => {
    const t = setup(); const shot = await changed(t);
    for (const prompt of ["", "M", "Marcus walks up to Diane across the parking lot."]) await patchPlannerShot({ ownerId: "local", shotId: shot.id, patch: { prompt }, repository: t.s.repository });
    expect((await t.s.repository.getShot(shot.id))!.spec!.subjects!.find((row) => row.label === "Marcus")).toMatchObject({ changed: WHITE });
    t.s.db.close();
  }, 30_000);
  it("moves on with an edit into the shots that carry on from it", async () => {
    const t = setup(); const first = await changed(t), spec = (await t.s.repository.getShot(first.id))!.spec!, next: string[] = [];
    for (const cut of ["continue", "continue", "hard"] as const) { const shot = await addPlannerShot({ ownerId: "local", projectId: first.projectId, repository: t.s.repository, prompt: "Marcus runs on." }); await t.s.repository.updateShot(shot.id, { cut, spec: { ...spec } }); next.push(shot.id); }
    await patchPlannerShot({ ownerId: "local", shotId: first.id, patch: { spec: { ...spec, subjects: spec.subjects!.map((row) => (row.label === "Marcus" ? { ...row, turns: GLASS } : row)) } }, repository: t.s.repository });
    const starts = await Promise.all(next.map(async (id) => (await t.s.repository.getShot(id))!.spec!.subjects!.find((row) => row.label === "Marcus")!.changed));
    expect(starts).toEqual([GLASS, GLASS, WHITE]);
    t.s.db.close();
  }, 30_000);
});
