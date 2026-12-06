import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { applyMemoryPatch, CLIP_PICTURE_RULES, criticChecklist, emptyMemory, withTreatmentWorld, NO_BRAND_LINE, OBJECT_STRUCTURE_LINE, DISPLAY_LINE, LOOK_LOCK_LINE, ONE_FRAME, parseWorld, picksForTier, resolveRole, type CastItem, type ImagePayload, type ImageResult, type Job, type Project, type ProjectMemory, type ProviderClient, type RecastPayload, type VideoPayload } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createImageHandler } from "../worker/handlers/image.js";
import { withoutLastPlan } from "../worker/handlers/plan.js";
import { addPlannerShot } from "./shot-authoring.js";
import { enqueueImageJob, remakeFaultyStill } from "./image-api.js";
import { enqueueVideoJob } from "./video-api.js";
import { enqueueRecastJob } from "./recast-api.js";
import { enqueueShotPicture } from "./shot-pictures.js";
import { projectReviewInputs } from "./project-inputs.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const NOW = "2026-11-11T00:00:00.000Z";
const person = (id: string, name: string, extra: Partial<CastItem> = {}): CastItem => ({ id, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...extra });
const CHECK = "You check one generated picture for faults";
// A project set in a car park with two food trucks.
const PLACE = "Empty parking lot with two food trucks parked facing each other, cracked asphalt ground";
const SCENE = { setting: PLACE, lighting: "Bright afternoon sunlight", props: "", colours: "", camera: "" };
const KITCHEN = "A presenter in a white tank top smiles at the camera in a bright home kitchen";

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-take-context-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v3-omni-video" }); s.settings.set("autoTagNewItems", false);
  const script: string[] = [];
  const wrap = (base: ProviderClient): ProviderClient => ({ ...base, submit: async (body, signal) => {
    const input = { ...(body.input ?? {}) } as Record<string, unknown>;
    if (String(input.prompt ?? "").startsWith(CHECK)) { const found = script.shift(); if (found) input.prompt = `${String(input.prompt)}\n[${found}]`; }
    return base.submit({ ...body, input: input as never }, signal);
  } });
  const clients = { fal: wrap(createFakeProvider({ kind: "fal" })), replicate: wrap(createFakeProvider({ kind: "replicate" })) };
  const image = createImageHandler(() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined,
    clientFor: ({ role, roles }) => { const pick = resolveRole(roles, role); return { pick, client: (clients as Record<string, ProviderClient>)[pick.provider]! }; } }));
  const still = { ownerId: "local", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  const clip = { ...still, gates: s.gates, storage: s.getStorage(), dataDir };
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
  /** A project that already holds a plan's world: a place in words and in a picture, a pinned person, a named person, look notes, a rule. */
  async function b1() {
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Marcus and Diane argue by the trucks" });
    const project = (await s.repository.getProject(shot.projectId))!;
    const base = project.world.memory ?? parseWorld(project.world).memory!;
    const memory: ProjectMemory = { ...base, revision: base.revision + 1, scene: SCENE,
      sceneReferences: [{ source: { type: "asset", id: await picture("ast_lot") }, role: "scene", strength: 0.7 }],
      cast: [
        person("cast_marcus", "Marcus", { description: "40s, shaved head, white apron", pin: "always", references: [{ source: { type: "asset", id: await picture("ast_marcus") }, role: "identity", strength: 1, character: "Marcus", characterSource: "cast:cast_marcus" }] }),
        person("cast_diane", "Diane", { description: "30s, ponytail, yellow polo shirt", references: [{ source: { type: "asset", id: await picture("ast_diane") }, role: "identity", strength: 1, character: "Diane", characterSource: "cast:cast_diane" }] }),
      ],
      look: { ...base.look, notes: "warm 16mm grain" },
      rules: [{ id: "rule_trucks", text: "Both food trucks are always in frame", pin: "always" }],
    };
    await s.repository.saveProject({ ...project, world: { ...project.world, scene: SCENE, memory } });
    return { projectId: project.id, shotId: shot.id };
  }
  return { s, still, clip, runImage, picture, b1, script };
}
const ids = (payload: { references: Array<{ source: { id: string } }> }) => payload.references.map((use) => use.source.id);

describe("a take made with a project open carries its own context", () => {
  it("a Create still with its own place gets none of the project's place, pictures, pinned cast, look notes with its own look, or rules", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const job = await enqueueImageJob({ ...t.still, body: { prompt: KITCHEN, projectId, memoryProjectId: projectId, groupId: "create", aspectRatio: "3:4", stylePresetId: null, lookPresetId: null, photoreal: true } });
    const payload = job.payload as ImagePayload;
    // Sent with the car park added, this came back as two panels: the lot on top, the presenter below.
    expect(payload.prompt).not.toMatch(/parking lot|food truck/i);
    expect(payload.prompt).not.toContain("warm 16mm grain");
    expect(payload.prompt).not.toContain("Both food trucks");
    expect(payload.prompt).not.toMatch(/Marcus|shaved head/);
    expect(ids(payload)).toEqual([]);
    expect(payload.prompt.startsWith(KITCHEN)).toBe(true);
    t.s.db.close();
  }, 30_000);

  it("it still gets what it chose: a person it names, with their picture, and the project look while Project look is selected", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const payload = (await enqueueImageJob({ ...t.still, body: { prompt: "Diane waves at the camera in a bright home kitchen", projectId, memoryProjectId: projectId, groupId: "create" } })).payload as ImagePayload;
    expect(ids(payload)).toEqual(["ast_diane"]);
    expect(payload.prompt).toContain("Diane: 30s, ponytail, yellow polo shirt.");
    expect(payload.prompt).toContain("warm 16mm grain");
    expect(payload.prompt).not.toMatch(/parking lot|Marcus/);
    expect(payload.compile?.why).toEqual(expect.arrayContaining(["This project's cast: named or picked in this take", "This project's look notes"]));
    t.s.db.close();
  }, 30_000);

  it("a take tied to the project on purpose gets its place, pictures, pinned cast and rules, and says where each came from", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const payload = (await enqueueImageJob({ ...t.still, body: { prompt: "A wide view at golden hour", projectId, memoryProjectId: projectId, useProject: true, groupId: "create" } })).payload as ImagePayload;
    expect(payload.prompt).toContain(PLACE);
    expect(payload.prompt).toContain("Both food trucks are always in frame.");
    expect(ids(payload)).toEqual(expect.arrayContaining(["ast_lot", "ast_marcus"]));
    expect(payload.compile?.why).toEqual(expect.arrayContaining(["This project's place", "A rule of this project", "This project's cast: pinned to every shot"]));
    expect(payload.compile?.added?.length).toBe(payload.compile?.why?.length);
    t.s.db.close();
  }, 30_000);

  it("a tied take that names its own place, or attaches its own place picture, keeps that place alone", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const worded = (await enqueueImageJob({ ...t.still, body: { prompt: KITCHEN, projectId, memoryProjectId: projectId, useProject: true, groupId: "create" } })).payload as ImagePayload;
    expect(worded.prompt).not.toMatch(/parking lot/i);
    expect(ids(worded)).not.toContain("ast_lot");
    // What the take leaves open still comes from the project it is tied to.
    expect(ids(worded)).toContain("ast_marcus");
    const own = await t.picture("ast_kitchen");
    const attached = (await enqueueImageJob({ ...t.still, body: { prompt: "A wide view at golden hour", projectId, memoryProjectId: projectId, useProject: true, groupId: "create", references: [{ source: { type: "asset", id: own }, role: "scene", strength: 0.7 }] } })).payload as ImagePayload;
    expect(ids(attached)).toContain("ast_kitchen");
    expect(ids(attached)).not.toContain("ast_lot");
    t.s.db.close();
  }, 30_000);

  it("a plan's own shot picture keeps everything the plan made", async () => {
    const t = setup();
    const { shotId } = await t.b1();
    const payload = (await enqueueShotPicture({ ...t.still, groupId: "plan", shotId })).payload as ImagePayload;
    expect(payload.prompt).toContain(PLACE);
    expect(ids(payload)).toEqual(expect.arrayContaining(["ast_lot", "ast_marcus", "ast_diane"]));
    t.s.db.close();
  }, 30_000);

  it("a Create clip follows the same rule, and a clip from words alone is sent as written", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const own = (await enqueueVideoJob({ ...t.clip, body: { prompt: "A fox runs through a snowy forest", projectId, memoryProjectId: projectId, groupId: "create", durationSec: 5 } })).payload as VideoPayload;
    expect(own.prompt).toBe("A fox runs through a snowy forest warm 16mm grain");
    expect(own.references).toEqual([]);
    const tied = (await enqueueVideoJob({ ...t.clip, body: { prompt: "A fox runs past the camera", projectId, memoryProjectId: projectId, useProject: true, groupId: "create", durationSec: 5 } })).payload as VideoPayload;
    expect(tied.prompt).toContain(PLACE);
    expect(ids(tied)).toEqual(expect.arrayContaining(["ast_lot", "ast_marcus"]));
    t.s.db.close();
  }, 30_000);

  it("the estimate counts what the send attaches: nothing from the project for a take on its own, its place picture and pinned cast for a tied take", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const ask = (scope: "own" | "tied") => projectReviewInputs({ repository: t.s.repository, ownerId: "local", projectId, text: "A wide view at golden hour", references: [], cap: 10, scope });
    expect((await ask("own")).map((use) => use.source.id)).toEqual([]);
    expect((await ask("tied")).map((use) => use.source.id).sort()).toEqual(["ast_lot", "ast_marcus"]);
    // The default is a take on its own, as Create's is.
    expect(await projectReviewInputs({ repository: t.s.repository, ownerId: "local", projectId, text: "A wide view", references: [], cap: 10 })).toEqual([]);
    t.s.db.close();
  }, 30_000);

  it("a Recast in a project with a cast takes nothing from it", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const refs = [{ source: { type: "reference" as const, id: "ref_1" }, role: "identity" as const, strength: 1 }];
    const payload = (await enqueueRecastJob({ ownerId: "local", body: { sourceAssetId: "ast_1", references: refs, prompt: "first look", projectId }, queue: t.s.jobQueue, hash: nodeSha256 })).payload as RecastPayload;
    expect(payload.prompt).toBe("first look");
    expect(payload.references.map((use) => use.source.id)).toEqual(["ref_1"]);
    t.s.db.close();
  }, 30_000);
});

describe("two plans in one project", () => {
  const planned = (extra: Partial<ProjectMemory> = {}, cast: CastItem[] = []): Project => ({ id: "prj", ownerId: "local", title: "t", aspectRatio: "16:9", createdAt: NOW, updatedAt: NOW,
    world: { ...parseWorld({ logline: "A soap opera in a car park", story: "", scene: null, format: null, shots: [] }), logline: "A soap opera in a car park", scene: SCENE, memory: { ...emptyMemory(), scene: SCENE, cast, ...extra } } } as Project);
  const marcus = person("cast_marcus", "Marcus", { description: "40s, shaved head", by: "plan" });
  const mine = person("cast_me", "Ada", { description: "my own avatar" });

  it("a plan from a different brief does not inherit the place the last plan settled or the people it invented", () => {
    const next = withoutLastPlan(planned({ sceneBy: "plan" }, [marcus, mine]), { short: "A presenter shows a flask in a home kitchen" });
    expect(next.world.scene).toBeNull();
    expect(next.world.memory!.scene).toBeNull();
    expect(next.world.memory!.sceneBy).toBeUndefined();
    // The person's own cast stays.
    expect(next.world.memory!.cast.map((item) => item.name)).toEqual(["Ada"]);
  });

  it("the same brief planned again, a variant and a continuation keep the plan's world", () => {
    const project = planned({ sceneBy: "plan" }, [marcus]);
    expect(withoutLastPlan(project, { short: "A soap opera in a car park" })).toBe(project);
    expect(withoutLastPlan(project, { short: "Another brief", variant: { setting: "length" } })).toBe(project);
    expect(withoutLastPlan(project, { short: "Another brief", baseShots: [{}] })).toBe(project);
  });

  it("a place the person set, and an old project with no marks, are kept", () => {
    const old = planned({}, [person("cast_old", "Marcus", { description: "40s" })]);
    expect(withoutLastPlan(old, { short: "A presenter in a kitchen" })).toBe(old);
    // Setting the place by hand makes it the person's, whoever settled it first.
    const edited = applyMemoryPatch({ ...emptyMemory(), scene: SCENE, sceneBy: "plan" }, 0, { scene: { ...SCENE, setting: "A harbour at dawn" } });
    expect(edited.sceneBy).toBeUndefined();
    expect(edited.scene?.setting).toBe("A harbour at dawn");
  });
});

describe("what a plan wrote into the world belongs to that plan", () => {
  const bible = { palette: "teal and orange", lens: "35mm", light: "hard noon", texture: "grain", grade: "warm" };
  const world = { look: bible, places: [{ name: "Car park", dressing: "two food trucks", time: "noon", weather: "clear" }], props: [{ name: "Folding table", look: "white metal" }], wardrobe: [] };

  it("a plan marks the look bible, places and props it writes; a plan from another brief drops them and keeps the person's", () => {
    const mine = { ...emptyMemory(), places: [{ name: "My studio", dressing: "white walls", time: "", weather: "" }], props: [{ name: "My lamp", look: "brass" }] };
    const written = withTreatmentWorld(mine, world as never);
    expect(written.look.bibleBy).toBe("plan");
    expect(written.places).toEqual([mine.places[0], { ...world.places[0], by: "plan" }]);
    expect(written.props).toEqual([mine.props[0], { ...world.props[0], by: "plan" }]);
    const project = { id: "prj", ownerId: "local", title: "t", aspectRatio: "16:9", createdAt: NOW, updatedAt: NOW, world: { ...parseWorld({ logline: "A soap opera in a car park", story: "", scene: null, format: null, shots: [] }), logline: "A soap opera in a car park", memory: written } } as Project;
    const next = withoutLastPlan(project, { short: "A presenter shows a flask in a home kitchen" }).world.memory!;
    expect(next.look.bible).toBeUndefined();
    expect(next.look.bibleBy).toBeUndefined();
    expect(next.places).toEqual(mine.places);
    expect(next.props).toEqual(mine.props);
    // The same brief planned again keeps them.
    expect(withoutLastPlan(project, { short: "A soap opera in a car park" })).toBe(project);
  });

  it("clothes a plan put on the person's own cast member are cleared for another brief; the person and clothes they chose stay", () => {
    const ada = person("cast_ada", "Ada", { description: "my own avatar" });
    const bo = person("cast_bo", "Bo", { description: "my friend", wardrobe: "a red coat" });
    const dressed = withTreatmentWorld({ ...emptyMemory(), cast: [ada, bo] }, { ...world, look: null, places: [], props: [], wardrobe: [{ name: "Ada", clothes: "a white apron" }, { name: "Bo", clothes: "a chef's hat" }] } as never);
    expect(dressed.cast[0]).toMatchObject({ wardrobe: "a white apron", wardrobeBy: "plan" });
    // Clothes the person already chose are never replaced, and carry no mark.
    expect(dressed.cast[1]).toMatchObject({ wardrobe: "a red coat" });
    expect(dressed.cast[1]!.wardrobeBy).toBeUndefined();
    const project = { id: "prj", ownerId: "local", title: "t", aspectRatio: "16:9", createdAt: NOW, updatedAt: NOW, world: { ...parseWorld({ logline: "A soap opera in a car park", story: "", scene: null, format: null, shots: [] }), logline: "A soap opera in a car park", memory: dressed } } as Project;
    const next = withoutLastPlan(project, { short: "A presenter shows a flask in a home kitchen" }).world.memory!.cast;
    expect(next.map((item) => item.name)).toEqual(["Ada", "Bo"]);
    expect(next[0]!.wardrobe).toBeUndefined();
    expect(next[0]!.wardrobeBy).toBeUndefined();
    expect(next[1]!.wardrobe).toBe("a red coat");
    expect(withoutLastPlan(project, { short: "A soap opera in a car park" })).toBe(project);
    // Changed by the person, the clothes become theirs and stay; left alone, they stay the plan's. An old project has no mark.
    const edited = applyMemoryPatch(dressed, dressed.revision, { cast: [{ ...dressed.cast[0]!, wardrobe: "a blue suit" }, dressed.cast[1]!] });
    expect(edited.cast[0]).toMatchObject({ wardrobe: "a blue suit" });
    expect(edited.cast[0]!.wardrobeBy).toBeUndefined();
    const kept = applyMemoryPatch(dressed, dressed.revision, { cast: [{ ...dressed.cast[0]!, description: "my avatar, older" }, dressed.cast[1]!] });
    expect(kept.cast[0]!.wardrobeBy).toBe("plan");
    const old = { ...project, world: { ...project.world, memory: { ...emptyMemory(), cast: [{ ...ada, wardrobe: "a white apron" }] } } } as Project;
    expect(withoutLastPlan(old, { short: "A presenter in a kitchen" })).toBe(old);
  });

  it("an entry the person changes becomes theirs; one they leave alone stays the plan's", () => {
    const written = withTreatmentWorld(emptyMemory(), world as never);
    const edited = applyMemoryPatch(written, written.revision, { places: [{ ...written.places![0]!, dressing: "one red truck" }], props: written.props, look: { ...written.look, bible: { ...bible, grade: "cold" } } });
    expect(edited.places![0]!.by).toBeUndefined();
    expect(edited.props![0]!.by).toBe("plan");
    expect(edited.look.bibleBy).toBeUndefined();
    const untouched = applyMemoryPatch(written, written.revision, { look: { ...written.look, notes: "a note" } });
    expect(untouched.look.bibleBy).toBe("plan");
  });
});

describe("a Create still holds to the picture rules and is looked at", () => {
  it("gets the same rule lines as a Planner still, listed as additions, and the check", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const payload = (await enqueueImageJob({ ...t.still, body: { prompt: "Diane holds a steel thermos in a bright home kitchen", projectId, memoryProjectId: projectId, groupId: "create" } })).payload as ImagePayload;
    for (const line of [ONE_FRAME, OBJECT_STRUCTURE_LINE, LOOK_LOCK_LINE, DISPLAY_LINE, NO_BRAND_LINE]) expect(payload.prompt).toContain(line);
    expect(payload.prompt).toContain("Exactly one person is in this picture");
    expect(payload.check).toEqual({ kind: "shot", people: 1 });
    expect(payload.compile?.why).toContain("A picture rule: people, objects and surfaces make sense");
    // "Send my words as written" still sends the words alone.
    const written = (await enqueueImageJob({ ...t.still, body: { prompt: KITCHEN, projectId, memoryProjectId: projectId, groupId: "create", sendAsWritten: true } })).payload as ImagePayload;
    expect(written.prompt).toBe(KITCHEN);
    t.s.db.close();
  }, 30_000);

  it("a Create clip with a picture attached is checked for the picture questions; a clip from words alone is not", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    const own = await t.picture("ast_thermos");
    const withPicture = (await enqueueVideoJob({ ...t.clip, body: { prompt: "A hand lifts the thermos off a counter", projectId, memoryProjectId: projectId, groupId: "create", durationSec: 5, references: [{ source: { type: "asset", id: own }, role: "object", strength: 1 }] } })).payload as VideoPayload;
    expect(withPicture.compile?.check?.rules).toEqual(expect.arrayContaining([...CLIP_PICTURE_RULES]));
    // The critic is asked them in the words of the checklist it already scores.
    expect(criticChecklist(withPicture.compile!.check!.spec, withPicture.compile!.check!.rules)).toContain("No object is merged with another or carries another object's parts");
    for (const rule of CLIP_PICTURE_RULES) expect(rule).not.toMatch(/phone|bottle|car\b|shirt/i);
    const words = (await enqueueVideoJob({ ...t.clip, body: { prompt: "A fox runs through a snowy forest", projectId, memoryProjectId: projectId, groupId: "create", durationSec: 5 } })).payload as VideoPayload;
    expect(words.compile?.check?.rules ?? []).toEqual([]);
    t.s.db.close();
  }, 30_000);

  it("a faulty Create still is made once more with the fault named, and the second says which is the better", async () => {
    const t = setup();
    const { projectId } = await t.b1();
    await enqueueImageJob({ ...t.still, body: { prompt: KITCHEN, projectId, memoryProjectId: projectId, groupId: "create" } });
    t.script.push("check:split,text", "check:split,text,fused");
    const first = await t.runImage();
    const made = (first.result as ImageResult).assetIds[0]!;
    expect((first.result as ImageResult).check!.faults.map((fault) => fault.id)).toEqual(["text", "split"]);
    expect(await remakeFaultyStill({ job: first, queue: t.s.jobQueue, hash: nodeSha256 })).toBe(true);
    const queued = (await t.s.jobQueue.list({ ownerId: "local", kind: ["image"], status: ["queued"] }, { limit: 5 })).items;
    expect(queued).toHaveLength(1);
    const again = queued[0]!.payload as ImagePayload;
    expect(again.replaces).toBe(made);
    expect(again.prompt).toContain("The last attempt at this picture went wrong: lettering or a brand was shown");
    // A Create remake marks the same lines as Riff's, the fault line first, as a Planner remake does.
    expect(again.ruleLines?.[0]).toMatch(/^The last attempt at this picture went wrong/);
    const second = await t.runImage();
    // The remake was worse: the first is the better of the two, and nothing is made a third time.
    expect((second.result as ImageResult).check).toMatchObject({ kept: made });
    expect(await remakeFaultyStill({ job: second, queue: t.s.jobQueue, hash: nodeSha256 })).toBe(false);
    t.s.db.close();
  }, 30_000);
});
