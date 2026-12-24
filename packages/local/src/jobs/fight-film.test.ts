import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyMemory, picksForTier, resolveRole, REVIEW_OPENING, type CastItem, type ImagePayload, type ProviderClient, type ReferenceUse, type VideoPayload } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createVideoHandler } from "../worker/handlers/video.js";
import { createPlanHandler } from "../worker/handlers/plan.js";
import { enqueuePlanJob, enqueueRenderScope } from "./plan-api.js";
import { endPicturesDue } from "@riff/core";
import { enqueueShotPicture, placeAnchor } from "./shot-pictures.js";
import { forgetRoutes } from "./shot-route.js";

/**
 * A pasted fight, with no genre chosen, planned, pictured and drafted with the fake provider on a video model that follows a
 * list of angles: what each step makes of the kind of film it is.
 */
const dirs: string[] = [];
afterEach(() => { forgetRoutes(); resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const FIGHT = `THE LAST GATE. A knight and a stone giant fight for the gate, about 20 seconds. The sky is dark red.

EXT. GATE - DUSK (10s)

The giant swings its fist.

Oren ducks under it and slashes its knee.

OREN (hoarse, amused): "You are slow."

The giant kicks him through a wall.

EXT. GATE - CONTINUOUS (10s)

Oren climbs out of the rubble and charges.

The giant blocks the blade. The sword shatters.

GOLEM (deep, grinding): "And you are small."

Golem punches him into the gate. It explodes.`;

const DINNER = `INT. KITCHEN - NIGHT (8s)

Oren puts a bowl on the table.

OREN: "You are late."

Golem sits down.

EXT. YARD - NIGHT (6s)

Rain falls on the empty yard.`;

const angle = (sec: number, size: string, camera: string, action: string, says?: string) => ({ sec, size, camera, action, ...(says ? { says } : {}) });
/** What the planner answers when it is asked for runs of action. */
const RUNS = JSON.stringify({
  story: "", characters: [], places: [{ name: "Gate", setting: "a ruined stone gate on a cracked plain", lighting: "low light under a dark red sky" }],
  shots: [
    { from: { scene: 1, parts: [1, 2, 3, 4] }, durationSec: 12, openState: "Oren frame-left in mid-duck, blade low; Golem frame-right with its fist already coming down, dust flying.", openPeople: ["Oren", "Golem"], cast: ["Oren", "Golem"], location: "Gate", cut: "hard", purpose: "First blood", dialogue: [{ who: "Oren", line: "You are slow.", delivery: "hoarse, amused" }],
      angles: [angle(2, "wide", "low, whipping right with the fist", "Golem's fist comes down; Oren is already under it"), angle(1, "extreme-close", "snapping in", "The blade bites into the stone knee, chips flying"), angle(2, "medium", "circling them", "Oren rolls out behind it, grinning", "You are slow."), angle(1.5, "extreme-wide", "flying back with him", "Golem's kick sends Oren through the wall")] },
    { from: { scene: 2, parts: [1, 2, 3, 4, 5, 6] }, durationSec: 10, openState: "Oren frame-left bursting out of broken stone at a run; Golem frame-right swinging round to meet him.", openPeople: ["Oren", "Golem"], cast: ["Oren", "Golem"], location: "Gate", cut: "hard", purpose: "The sword goes", dialogue: [{ who: "Golem", line: "And you are small." }],
      angles: [angle(2, "medium", "racing beside him", "Oren charges through falling stone"), angle(1, "close", "shaking with the hit", "The sword shatters on Golem's forearm"), angle(3, "extreme-wide", "pulled back by the blast", "Golem's fist drives Oren into the gate and the gate explodes")] },
  ],
});

function setup(model = "kwaivgi/kling-v4.5-preview") {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-fight-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("replicate", Buffer.from("fake-token")); s.secrets.set("fal", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: `replicate:${model}`, videoFinal: `replicate:${model}` });
  s.settings.set("autoTagNewItems", false);
  const sent: Array<{ role: string; input: Record<string, unknown> }> = [];
  const base = createFakeProvider({ kind: "replicate" });
  /** How many looks at the cast, and at the place, fail before one is answered. */
  const trouble = { looks: 0, places: 0 };
  const clientFor = (reply: string) => ({ role, roles }: { role: Parameters<typeof resolveRole>[1]; roles: Parameters<typeof resolveRole>[0] }) => {
    const client: ProviderClient = { ...base, submit: async (body, signal) => { sent.push({ role, input: body.input as Record<string, unknown> }); const ofCast = JSON.stringify(body.input).includes("tell this one from all the others"); if (ofCast ? trouble.looks-- > 0 : role === "describe" && trouble.places-- > 0) throw new Error("connection reset"); return base.submit(body, signal); },
      getPrediction: async (...args) => {
        const got = await base.getPrediction(...args); if (got.status !== "succeeded") return got;
        const asked = JSON.stringify(sent.filter((row) => row.role === role).at(-1)?.input ?? {});
        if (role === "describe") return { ...got, output: asked.includes("tell this one from all the others") ? '{"people":[{"short":"the red-haired knight","look":"short red hair, dented steel armour, a blue sash, a long sword"},{"short":"the stone giant","look":"grey rock body with moss on its shoulders, one glowing eye"}]}' : '{"summary":"A ruined gate under a murky sky","places":[{"name":"gate","what":"a broken arch, filling the left of the picture"},{"name":"plain","what":"cracked black ground"}]}' };
        return role === "planner" ? { ...got, output: asked.includes(REVIEW_OPENING) ? '{"edits":[]}' : reply } : got;
      } };
    return { pick: resolveRole(roles, role), client };
  };
  const deps = (reply: string) => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, gates: s.gates, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined, clientFor: clientFor(reply) });
  async function run(kind: "plan" | "video", reply = "") {
    const claimed = (await s.jobQueue.claim({ kinds: [kind] }))!;
    const handler = kind === "plan" ? createPlanHandler(() => deps(reply) as never) : createVideoHandler(() => deps(reply) as never);
    const result = await handler(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never);
    return (await s.jobQueue.get(claimed.id))!;
  }
  async function picture(id: string) {
    const bytes = fakeStillBytes(), key = `assets/local/${id.toLowerCase()}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 640, height: 360, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    return id;
  }
  /** A project with a cast of two from pictures, a picture of the place and the cel style, planned from a script. */
  async function planned(script: string, reply: string) {
    const now = new Date().toISOString();
    const use = (name: string): ReferenceUse => ({ source: { type: "asset", id: `ast_${name.toUpperCase()}` }, role: "identity", strength: 1, character: name });
    for (const name of ["OREN", "GOLEM", "PLACE"]) await picture(`ast_${name}`);
    const cast: CastItem[] = ["Oren", "Golem"].map((name) => ({ id: `cast_${name.toLowerCase()}`, name, kind: "person", sourceId: null, references: [use(name)], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [] }));
    const memory = emptyMemory();
    await s.repository.saveProject({ id: "prj_FIGHT", ownerId: "local", title: "Gate", aspectRatio: "16:9", world: { logline: "", story: "", scene: null, format: null, shots: [], models: { clips: { provider: "replicate", id: model } }, memory: { ...memory, cast, look: { ...memory.look, stylePackId: "cel" } } }, createdAt: now, updatedAt: now });
    await enqueuePlanJob({ ownerId: "local", projectId: "prj_FIGHT", body: { short: script, groupId: "group_FIGHT0000000000", references: [use("Oren"), use("Golem"), { source: { type: "asset", id: "ast_PLACE" }, role: "scene", strength: 1 }] }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
    await run("plan", reply);
    return { project: (await s.repository.getProject("prj_FIGHT"))!, shots: (await s.repository.listShots("prj_FIGHT", { limit: 50 })).items, brief: String(sent.filter((row) => row.role === "planner")[0]?.input.prompt ?? "") };
  }
  return { s, dataDir, sent, run, picture, planned, trouble };
}

describe("a pasted fight", () => {
  it("is planned as runs of action, with no genre chosen: each scene in its own time, its lines said inside the angles", async () => {
    const t = setup();
    const { shots, project, brief } = await t.planned(FIGHT, RUNS);
    expect(brief).toContain("It is one run of action in one place");
    expect(brief).toContain("never a standing pose");
    expect(brief).toContain("A scene is one shot, a run of action that shows all its parts in their order");
    expect(brief).not.toContain("is several shots");
    expect(brief).not.toContain("before anything has happened");
    expect(brief).toContain("Oren: short red hair, dented steel armour");
    expect(shots).toHaveLength(2);
    // The writer gave ten seconds, and the lines take none of their own.
    expect(shots.map((shot) => shot.durationSec)).toEqual([10, 10]);
    const [first] = shots;
    expect(first!.spec!.angles!.reduce((sum, row) => sum + row.sec, 0)).toBeCloseTo(10, 5);
    expect(first!.spec!.angles!.map((row) => row.says ?? [])).toEqual([[], [], ["You are slow."], []]);
    // Told angle by angle, the line in its writer's own form and once; no last pose, no clock on a person, no still camera.
    expect(first!.prompt).toMatch(/Motion: \[0-[\d.]+s\] Full shot, whole bodies filling the height of the frame, low, whipping right with the fist: Golem's fist comes down; Oren is already under it\. \[/);
    expect(first!.prompt).toContain('OREN (hoarse, amused): "You are slow."');
    expect(first!.prompt.split("You are slow.").length).toBe(2);
    expect(first!.prompt).toContain("The giant kicks him through a wall.");
    expect(first!.prompt).not.toContain("Ends with:");
    expect(first!.prompt).toContain("Scene lighting: low light under a dark red sky.");
    expect(first!.cameraPresetId).toBeNull();
    // Everyone is in the first frame, which is all the video model learns them from.
    expect(first!.spec!.subjects!.map((row) => [row.label, row.enters ?? false])).toEqual([["Oren", false], ["Golem", false]]);
    expect(project.world.memory!.cast.map((item) => item.seen?.short)).toEqual(["the red-haired knight", "the stone giant"]);
    // Both pictures were looked at together, once, beside the one look at the place.
    expect(t.sent.filter((row) => row.role === "describe")).toHaveLength(2);
    // Every shot of the fight is set in the whole place, seen from every side, so each is pictured beside the last.
    for (const shot of shots) expect(shot.prompt).toContain("Setting: Scene 1: A ruined gate under a murky sky. a broken arch. cracked black ground. Scene lighting: low light under a dark red sky.");
    t.s.db.close();
  }, 60_000);

  it("looks at its people once more when the first look fails, and is planned without one when both do", async () => {
    const once = setup(); once.trouble.looks = 1;
    expect((await once.planned(FIGHT, RUNS)).project.world.memory!.cast.map((item) => item.seen?.short)).toEqual(["the red-haired knight", "the stone giant"]);
    once.s.db.close();
    const never = setup(); never.trouble.looks = 9;
    const { project, shots } = await never.planned(FIGHT, RUNS);
    expect(project.world.memory!.cast.map((item) => item.seen)).toEqual([undefined, undefined]);
    expect(shots).toHaveLength(2);
    never.s.db.close();
  }, 60_000);

  it("looks at its place once more when the first look fails, and names no place at all when both do", async () => {
    const once = setup(); once.trouble.places = 1;
    for (const shot of (await once.planned(FIGHT, RUNS)).shots) expect(shot.prompt).toContain("Setting: Scene 1: A ruined gate under a murky sky.");
    once.s.db.close();
    const never = setup(); never.trouble.places = 9;
    for (const shot of (await never.planned(FIGHT, RUNS)).shots) { expect(shot.prompt).not.toContain("Setting:"); expect(shot.prompt).toContain("low light under a dark red sky"); }
    never.s.db.close();
  }, 60_000);

  it("keeps someone in the shot whose voice carries on over a picture of the other, and never sends the video model a name", async () => {
    const t = setup(), plan = JSON.parse(RUNS) as { shots: Array<{ angles: Array<{ action: string }>; cast: string[] }> };
    // Riff asks for a line to run on over the next angle, and this is how a planner writes that down.
    plan.shots[0]!.angles[3]!.action = "The wall bursts around the giant's boot; Oren's voice carries across the broken ground";
    const { shots } = await t.planned(FIGHT, JSON.stringify(plan));
    expect(shots[0]!.references.filter((use) => use.role === "identity").map((use) => use.character)).toEqual(["Oren", "Golem"]);
    await t.s.repository.updateShot(shots[0]!.id, { startFrom: "image", startImageAssetId: await t.picture("ast_START"), references: shots[0]!.references.filter((use) => use.character !== "Oren") });
    await enqueueRenderScope({ ownerId: "local", projectId: "prj_FIGHT", groupId: "group_FIGHT0000000000", scope: { kind: "shots", shotIds: [shots[0]!.id] }, generateAudio: true, queue: t.s.jobQueue, settings: t.s.settings, secrets: t.s.secrets, repository: t.s.repository, hash: nodeSha256, storage: t.s.getStorage() } as never);
    await t.run("video");
    const words = String(t.sent.filter((row) => row.role === "videoPreview").at(-1)!.input.prompt);
    // Even with one of them off the shot's own list, neither is called by a name the model never learnt.
    expect(words.replace(/"[^"]*"/g, "")).not.toMatch(/\b(?:Oren|Golem)\b/);
    expect(words).toContain("the red-haired knight");
    t.s.db.close();
  }, 60_000);

  it("gets no picture of a last pose, and every picture of it is made beside an earlier one of the place", async () => {
    const t = setup();
    const { shots } = await t.planned(FIGHT, RUNS);
    await t.s.repository.updateShot(shots[0]!.id, { startFrom: "image", startImageAssetId: await t.picture("ast_FIRST") });
    const now = (await t.s.repository.listShots("prj_FIGHT", { limit: 50 })).items;
    expect(endPicturesDue(now)).toEqual([]);
    expect(placeAnchor(now[1]!, now, true)).toBe("ast_FIRST");
    const job = await enqueueShotPicture({ ownerId: "local", groupId: "group_FIGHT", queue: t.s.jobQueue, settings: t.s.settings, secrets: t.s.secrets, repository: t.s.repository, hash: nodeSha256, shotId: now[1]!.id });
    const payload = job.payload as ImagePayload;
    // Its opening, wide enough to hold everyone and in full motion, and nothing of what happens after it.
    expect(payload.prompt).toMatch(/^Medium wide shot\. Oren frame-left bursting out of broken stone at a run; Golem frame-right swinging round to meet him\./);
    expect(payload.prompt).toContain("Caught in the middle of the move");
    expect(payload.prompt).toContain("Nobody has an arm or a hand more than their own picture shows");
    for (const later of ["Motion:", "It explodes", "shatters", "The first moment of the shot"]) expect(payload.prompt).not.toContain(later);
    expect(payload.references.map((use) => use.source.id).sort()).toEqual(["ast_FIRST", "ast_GOLEM", "ast_OREN", "ast_PLACE"]);
    t.s.db.close();
  }, 60_000);

  it("is sent with its angles, its people told apart by sight and the style's way of fighting", async () => {
    const t = setup();
    const { shots } = await t.planned(FIGHT, RUNS);
    for (const [i, shot] of shots.entries()) await t.s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: await t.picture(`ast_START${i}`) });
    t.sent.length = 0;
    await enqueueRenderScope({ ownerId: "local", groupId: "group_FIGHT", projectId: "prj_FIGHT", queue: t.s.jobQueue, settings: t.s.settings, secrets: t.s.secrets, repository: t.s.repository, hash: nodeSha256, storage: t.s.getStorage(), dataDir: t.dataDir, gates: t.s.gates, scope: { kind: "shots", shotIds: [shots[0]!.id] }, joinAfter: false });
    const done = await t.run("video");
    expect(done.status).toBe("succeeded");
    const payload = done.payload as VideoPayload, input = t.sent.find((row) => row.role.startsWith("video"))!.input;
    expect(input).toMatchObject({ duration: 10, resolution: "480p" });
    expect(input).not.toHaveProperty("end_image");
    const words = String(input.prompt);
    expect(words).toMatch(/\[0-[\d.]+s\] Full shot, whole bodies filling the height of the frame, low, whipping right with the fist: The stone giant's fist comes down; the red-haired knight is already under it\./);
    expect(words).toMatch(/The red-haired knight[^"]*says, hoarse, amused[^"]*: "You are slow\."/);
    // What the writer says happens and the timed cut of it are told apart, so neither is played on top of the other.
    expect(words).toMatch(/^What happens, in short: .*The giant kicks him through a wall\. Opens with: .* It is cut between these camera angles, each at its second: \[0-/);
    expect(words).toMatch(/the stone giant: grey rock body with moss on its shoulders/i);
    expect(words).toContain("never stop to pose");
    expect(words).not.toMatch(/camera holds still|only holds, pans|hold a clear key pose|\bOren\b|\bGolem\b|the first character/);
    expect(payload.cameraPresetId).toBeNull();
    expect(payload.compile!.check!.spec.angles).toHaveLength(4);
    t.s.db.close();
  }, 60_000);

  it("is cut as finely as the model it goes to can cut, and no finer", async () => {
    const t = setup("google/veo-3.1");
    const { brief } = await t.planned(FIGHT, RUNS);
    expect(brief).toContain("up to 4 angles, about one for every 2 seconds, the exchanges long and the details short. A scene of up to about 8 seconds is one shot");
    expect(brief).toContain("in whole seconds");
    t.s.db.close();
  }, 60_000);
});

describe("a script that is not a fight", () => {
  it("is asked for as a scene, and an answer in single views is made as it always was", async () => {
    const t = setup();
    const { shots, brief, project } = await t.planned(DINNER, JSON.stringify({ story: "", shots: [{ from: { scene: 1, parts: [1, 2, 3] }, durationSec: 8, shotType: "medium", cameraPreset: "static", openState: "Oren stands at the table, Golem beside a chair.", openPeople: ["Oren", "Golem"], beats: ["Oren puts down the bowl", "Golem sits"], endState: "Golem sits at the table.", cast: ["Oren", "Golem"], cut: "hard" }, { from: { scene: 2, parts: [1] }, durationSec: 6, shotType: "wide", cameraPreset: "static", openState: "The yard stands empty.", openPeople: [], beats: ["Rain falls"], endState: "The yard is wet.", cast: [], cut: "hard" }] }));
    expect(brief).toContain("It is one scene, in one place and one stretch of time, cut inside between several angles");
    expect(brief).not.toContain("run of action");
    expect(shots[0]!.spec!.angles).toBeUndefined();
    expect(shots[0]!.prompt).toContain("Ends with: Golem sits at the table.");
    // This model takes no pictures of people, and nothing written tells the two apart: they are looked at, and the planner is told what was seen.
    expect(project.world.memory!.cast.map((item) => item.seen?.short)).toEqual(["the red-haired knight", "the stone giant"]);
    expect(brief).toContain("What their pictures show");
    await t.s.repository.updateShot(shots[0]!.id, { startFrom: "image", startImageAssetId: await t.picture("ast_START0") });
    t.sent.length = 0;
    await enqueueRenderScope({ ownerId: "local", groupId: "group_FIGHT", projectId: "prj_FIGHT", queue: t.s.jobQueue, settings: t.s.settings, secrets: t.s.secrets, repository: t.s.repository, hash: nodeSha256, storage: t.s.getStorage(), dataDir: t.dataDir, gates: t.s.gates, scope: { kind: "shots", shotIds: [shots[0]!.id] }, joinAfter: false });
    await t.run("video");
    const words = String(t.sent.find((row) => row.role.startsWith("video"))!.input.prompt);
    expect(words).toContain("The red-haired knight puts a bowl on the table.");
    expect(words).not.toMatch(/\bOren\b|\bGolem\b|the (?:first|second) character/);
    t.s.db.close();
  }, 60_000);
});
