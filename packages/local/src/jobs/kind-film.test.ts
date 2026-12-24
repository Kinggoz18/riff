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
import { enqueuePlanJob, enqueueRenderScope, enqueueVariantSet } from "./plan-api.js";
import { enqueueShotPicture } from "./shot-pictures.js";
import { forgetRoutes } from "./shot-route.js";

/**
 * Films that are neither a fight nor a quiet story, pasted with no format and no genre chosen: planned, pictured and drafted with
 * the fake provider, on models that are each told the shots of a clip in a way of their own.
 */
const dirs: string[] = [];
afterEach(() => { forgetRoutes(); resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const PHONE_AD = `[HOOK - 0-4s] Selfie, in the car, holding the bottle right up to the lens.
"Okay stop scrolling if your hair looks like this."
[SOLUTION - 4-12s] Bathroom. She sprays the roots, scrunches and shakes it out.
"This one. Two sprays, flip, done."
[CTA - 12-15s] She taps the bottle with one nail.
"Link's down there."`;
const MATCH = "A Sunday-league football match in the rain. The winger breaks down the left, beats two and scores at the near post. 12 seconds.";

const angle = (sec: number, size: string, camera: string, action: string, says?: string) => ({ sec, size, camera, action, ...(says ? { says } : {}) });
const said = (line: string) => ({ who: "Noor", line, delivery: "quick, half laughing" });
const TAKES = JSON.stringify({ story: "", characters: [], places: [{ name: "Car", setting: "a parked hatchback", lighting: "flat noon light" }, { name: "Bathroom", setting: "a small tiled bathroom", lighting: "one bulb over the mirror" }], shots: [
  { from: { scene: 1, parts: [1, 2] }, durationSec: 4, openState: "Close at arm's length: Noor's face frame-left in the middle of a word, the bottle in her fist up by the lens.", openPeople: ["Noor"], cast: ["Noor"], location: "Car", cut: "hard", dialogue: [said("Okay stop scrolling if your hair looks like this.")],
    angles: [angle(2, "medium-close", "held at arm's length, tipping", "Noor shoves the bottle up at the lens", "Okay stop scrolling if your hair looks like this."), angle(2, "close", "swinging up to her roots", "Her fingers rake through flat hair")] },
  { from: { scene: 2, parts: [1, 2, 3] }, durationSec: 8, openState: "Medium close at arm's length: Noor in the mirror light, bottle already at her roots.", openPeople: ["Noor"], cast: ["Noor"], location: "Bathroom", cut: "hard", dialogue: [said("This one. Two sprays, flip, done.")],
    angles: [angle(2, "medium-close", "propped on the shelf", "Noor sprays her roots, twice", "This one. Two sprays, flip, done."), angle(1, "close", "right beside her hand", "Mist lands on dark roots"), angle(3, "medium", "propped on the shelf, shaking", "She flips her hair over and scrunches it"), angle(2, "medium-close", "back at arm's length", "She throws it back and laughs at how high it stands")] },
  { from: { scene: 3, parts: [1, 2] }, durationSec: 3, openState: "Medium close at arm's length: Noor grinning in the middle of a word, bottle by her cheek.", openPeople: ["Noor"], cast: ["Noor"], location: "Bathroom", cut: "hard", dialogue: [said("Link's down there.")],
    angles: [angle(1.5, "medium-close", "held at arm's length", "Noor taps the bottle with one nail", "Link's down there."), angle(1.5, "close", "tipping down as she reaches", "Her palm comes at the lens")] },
] });
const PLAY = JSON.stringify({ story: "", characters: [{ name: "Ada", look: "woman, 19, red shirt number seven, cropped hair", voice: "" }], scene: { setting: "a muddy Sunday-league pitch in the rain", lighting: "grey daylight", props: "goal frame-right" }, shots: [
  { prompt: "Ada breaks down the left, beats two and scores at the near post.", durationSec: 12, openState: "Ada frame-left at a sprint to the right, the ball a stride ahead, water flying off her boots; two defenders in blue closing from frame-right.", openPeople: ["Ada"], cast: ["Ada"], cut: "hard",
    angles: [angle(3, "wide", "low on the touchline, racing right with her", "Ada drives down the wing, the ball a stride ahead"), angle(2, "extreme-close", "on the ground as they go over", "Her studs tear up wet turf"), angle(3, "medium", "at her shoulder", "She drops her hip and the first defender slides past on his back"), angle(1, "close", "snapping down to her boot", "Her laces go through the ball"), angle(3, "wide", "behind the goal", "The ball bends inside the near post and the net jumps")] },
] });

function setup(model: string) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-kind-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false }), [provider, id] = [model.slice(0, model.indexOf(":")), model.slice(model.indexOf(":") + 1)];
  s.secrets.set("replicate", Buffer.from("fake-token")); s.secrets.set("fal", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: model, videoFinal: model }); s.settings.set("autoTagNewItems", false);
  const sent: Array<{ role: string; input: Record<string, unknown> }> = [];
  const bases: Record<string, ProviderClient> = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) };
  const deps = (reply: string) => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, gates: s.gates, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined,
    clientFor: ({ role, roles }: { role: Parameters<typeof resolveRole>[1]; roles: Parameters<typeof resolveRole>[0] }) => {
      const pick = resolveRole(roles, role), base = bases[pick.provider]!;
      const client: ProviderClient = { ...base, submit: async (body, signal) => { sent.push({ role, input: body.input as Record<string, unknown> }); return base.submit(body, signal); },
        getPrediction: async (...args) => {
          const got = await base.getPrediction(...args); if (got.status !== "succeeded") return got;
          const asked = JSON.stringify(sent.filter((row) => row.role === role).at(-1)?.input ?? {});
          if (role === "describe") return { ...got, output: '{"people":[{"short":"the woman in the denim jacket","look":"long dark hair, denim jacket, small hoop earrings"}]}' };
          return role === "planner" ? { ...got, output: asked.includes(REVIEW_OPENING) ? '{"edits":[]}' : reply } : got;
        } };
      return { pick, client };
    } });
  async function run(kind: "plan" | "video", reply = "") {
    const claimed = (await s.jobQueue.claim({ kinds: [kind] }))!;
    const handler = kind === "plan" ? createPlanHandler(() => deps(reply) as never) : createVideoHandler(() => deps(reply) as never);
    const result = await handler(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never);
    return (await s.jobQueue.get(claimed.id))!;
  }
  async function picture(asset: string) {
    const bytes = fakeStillBytes(), key = `assets/local/${asset.toLowerCase()}/original.png`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
    await s.repository.saveAsset({ id: asset, ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 360, height: 640, durationSec: null, posterKey: null, createdAt: new Date().toISOString() });
    return asset;
  }
  /** A live-action project planned from these words, with nothing else chosen. `person` has a picture; without one the plan brings its own people. */
  async function planned(words: string, reply: string, person?: string) {
    const now = new Date().toISOString(), memory = emptyMemory();
    const use: ReferenceUse[] = person ? [{ source: { type: "asset", id: await picture("ast_PERSON") }, role: "identity", strength: 1, character: person }] : [];
    const cast: CastItem[] = person ? [{ id: "cast_person", name: person, kind: "person", sourceId: null, references: use, sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [] }] : [];
    await s.repository.saveProject({ id: "prj_KIND", ownerId: "local", title: "Film", aspectRatio: "9:16", world: { logline: "", story: "", scene: null, format: null, shots: [], models: { clips: { provider, id } }, memory: { ...memory, cast } } as never, createdAt: now, updatedAt: now });
    await enqueuePlanJob({ ownerId: "local", projectId: "prj_KIND", body: { short: words, groupId: "group_KIND0000000000", references: use }, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
    await run("plan", reply);
    return { project: (await s.repository.getProject("prj_KIND"))!, shots: (await s.repository.listShots("prj_KIND", { limit: 50 })).items, brief: String(sent.filter((row) => row.role === "planner")[0]?.input.prompt ?? "") };
  }
  /** What is asked for other ways to make a film that is planned already. */
  async function alternatives(words: string, format: string) {
    sent.length = 0;
    const jobs = await enqueueVariantSet({ ownerId: "local", projectId: "prj_KIND", short: words, format, groupId: "group_KIND0000000001", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 });
    for (const _job of jobs) await run("plan", TAKES);
    const seconds = async (project: string) => (await s.repository.listShots(project, { limit: 50 })).items.map((shot) => shot.durationSec);
    return { asked: sent.filter((row) => row.role === "planner").map((row) => String(row.input.prompt)), seconds: await Promise.all(jobs.map((job) => seconds((job.payload as { projectId: string }).projectId))) };
  }
  const still = async (shotId: string) => (await enqueueShotPicture({ ownerId: "local", groupId: "group_KIND", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256, shotId })).payload as ImagePayload;
  /** What the model that makes this shot's clip is sent, and what is saved of the take. */
  async function clip(shotId: string) {
    await s.repository.updateShot(shotId, { startFrom: "image", startImageAssetId: await picture(`ast_${shotId.toUpperCase()}`) });
    sent.length = 0;
    await enqueueRenderScope({ ownerId: "local", groupId: "group_KIND", projectId: "prj_KIND", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256, storage: s.getStorage(), dataDir, gates: s.gates, scope: { kind: "shots", shotIds: [shotId] }, joinAfter: false });
    const done = await run("video");
    return { input: sent.find((row) => row.role.startsWith("video"))!.input, payload: done.payload as VideoPayload, result: done.result as { referenceSnapshot?: { prompt?: string } } };
  }
  return { s, planned, alternatives, still, clip };
}

describe("a creator's ad pasted with no format chosen", () => {
  it("is planned as takes of somebody talking while their hands work, in the writer's own words and times", async () => {
    const t = setup("replicate:kwaivgi/kling-v4.5-preview");
    const { shots, brief, project } = await t.planned(PHONE_AD, TAKES, "Noor");
    expect(brief).toContain("It is one take in one place, cut inside with jump cuts");
    expect(brief).toContain("Format: UGC ad.");
    expect(brief).toContain("Scene 1, the hook (4 seconds in all");
    expect(brief).toContain("In dialogue, give each one that is spoken to whoever says it.");
    for (const old of ["starting pose", "One simple move at most", "hardly any while someone speaks", "two alike in a row look like a mistake", "say how the line is delivered as a process"]) expect(brief, old).not.toContain(old);
    expect(shots.map((shot) => [shot.durationSec, shot.spec!.craft, shot.spec!.angles!.length])).toEqual([[4, "ugc-ad", 2], [8, "ugc-ad", 4], [3, "ugc-ad", 2]]);
    // A line with no name beside it is hers, said once, inside an angle; what each part is called is nobody's words.
    expect(shots[0]!.spec!.sound!.dialogue).toEqual([said("Okay stop scrolling if your hair looks like this.")]);
    for (const shot of shots) { expect(shot.prompt).not.toMatch(/HOOK|SOLUTION|CTA|\d-\d+s\]\s*Selfie|From the first frame into|Ends with:/); expect(shot.cameraPresetId).toBeNull(); }
    // Nobody chose a format, so none is shown as chosen.
    expect(project.world.format).toBeNull();
    expect(project.world.genre).toBeUndefined();
    // Another way to make it is asked for as the same kind of film: its clips are cut as finely as its model can.
    const { asked, seconds } = await t.alternatives(PHONE_AD, "ugc-ad");
    expect(asked).toHaveLength(3);
    for (const other of asked) { expect(other).toContain("It is one take in one place, cut inside with jump cuts"); expect(other).toContain("up to 10 angles"); expect(other).not.toContain("exactly one"); }
    // What an alternative takes over as it is keeps its length: its words have its angles, timed.
    expect(seconds[0]).toEqual([4, 8, 3]);
    expect(seconds[1]!.slice(-2)).toEqual([8, 3]);
    t.s.db.close();
  }, 60_000);

  it("starts from a picture of her in the middle of a word, as near as the first angle, and is never told two things at once", async () => {
    const t = setup("replicate:kwaivgi/kling-v4.5-preview");
    const { shots } = await t.planned(PHONE_AD, TAKES, "Noor");
    const { prompt } = await t.still(shots[1]!.id);
    expect(prompt).toMatch(/^Medium close-up\. Medium close at arm's length: Noor in the mirror light, bottle already at her roots\./);
    expect(prompt).toContain("Caught in the middle of a word and a gesture");
    expect(prompt).toContain("The background is in focus and plainly visible.");
    expect(prompt).not.toMatch(/out of focus|shakes it out|every body off balance|The first moment of the shot/);
    const { input, payload } = await t.clip(shots[1]!.id), words = String(input.prompt);
    expect(words).toContain("[0-");
    expect(words).toMatch(/The woman in the denim jacket[^"]*says, quick, half laughing: "This one\. Two sprays, flip, done\."/);
    expect(words).toContain("Filmed by hand by the person in it");
    expect(words).not.toMatch(/camera holds still|Handheld at arm's length, slightly off level|\bNoor\b|the first character|(?:unhurried|even|brisk) pace/);
    expect(payload.compile!.check!.spec).toMatchObject({ craft: "ugc-ad" });
    t.s.db.close();
  }, 60_000);

  it("is what its shots were planned as, and its words are not read again when one is made", async () => {
    const t = setup("replicate:kwaivgi/kling-v4.5-preview");
    const { shots } = await t.planned(PHONE_AD, TAKES, "Noor");
    // The same film as it was planned before Riff knew such a kind: one view, and no record of what it is.
    await t.s.repository.updateShot(shots[0]!.id, { prompt: "Medium shot of Noor in the car. Opens with: Noor frame-left. Ends with: Noor still.", spec: { subjects: shots[0]!.spec!.subjects } as never });
    expect((await t.still(shots[0]!.id)).prompt).not.toMatch(/mid-sentence|arm's length|middle of a word/);
    const words = String((await t.clip(shots[0]!.id)).input.prompt);
    expect(words).not.toMatch(/arm's length|Filmed by hand/);
    t.s.db.close();
  }, 60_000);

  it("goes to a model with a field for shots as a list of whole seconds, and is kept as Riff writes it", async () => {
    const t = setup("fal:fal-ai/kling-video/o3/standard/reference-to-video");
    const { shots, brief } = await t.planned(PHONE_AD, TAKES, "Noor");
    expect(brief).toContain("up to 6 angles");
    expect(brief).toContain("in whole seconds");
    const { input, payload, result } = await t.clip(shots[1]!.id);
    expect(input).not.toHaveProperty("prompt");
    const list = input.multi_prompt as Array<{ prompt: string; duration: string }>;
    expect(list.length).toBe(4);
    expect(list.reduce((sum, row) => sum + Number(row.duration), 0)).toBe(Number(input.duration));
    for (const row of list) { expect(row.prompt.length).toBeLessThanOrEqual(512); expect(row.prompt).toContain("Scene: a small tiled bathroom."); expect(row.prompt).toContain("Filmed by hand by the person in it"); }
    // The take keeps the words as they are written, so another model can be told them its own way.
    for (const kept of [payload.prompt, String(result.referenceSnapshot?.prompt)]) expect(kept).toContain("each at its second: [0-");
    t.s.db.close();
  }, 60_000);
});

describe("a match, with no genre chosen", () => {
  it("is planned as a run of play and sent with its contacts cut across angles", async () => {
    const t = setup("replicate:kwaivgi/kling-v4.0");
    const { shots, brief, project } = await t.planned(MATCH, PLAY);
    expect(brief).toContain("It is one run of play in one place");
    expect(brief).toContain("One direction of play.");
    expect(brief).not.toMatch(/plan a smaller move|a blow, the hit, and what it did/);
    expect(shots[0]!.spec).toMatchObject({ craft: "sport" });
    expect(project.world.genre).toBeUndefined();
    expect((await t.still(shots[0]!.id)).prompt).toContain("Caught in the middle of the play, at full stretch");
    const words = String((await t.clip(shots[0]!.id)).input.prompt);
    expect(words).toContain("Real sport at full speed, with real weight");
    // It cuts between angles, so it is not asked for one unbroken view.
    expect(words).not.toContain("One continuous shot");
    t.s.db.close();
  }, 60_000);

  it("is one angle to a clip, on the move from end to end, on a model whose maker asks for fast action that way", async () => {
    const t = setup("replicate:bytedance/seedance-2.0");
    const { brief } = await t.planned(MATCH, PLAY);
    expect(brief).toContain("So a shot here is one angle on one moment of the play. Open in the middle of a stride, a swing or a breath and end in the middle of the next");
    expect(brief).toContain("exactly one");
    expect(brief).toContain("Cut it: the take-off in one angle");
    t.s.db.close();
  }, 60_000);
});
