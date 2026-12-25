import type { ProviderClient } from "@riff/core";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyMemory, emptyVideoPayload, RiffError, picksForTier, resolveRole, type JobKind, type ReferenceUse, type Repository, type Shot, type VideoPayload } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers, type JobHandler } from "../worker/registry.js";
import { createPlanHandler } from "../worker/handlers/plan.js";
import { createVideoHandler } from "../worker/handlers/video.js";
import { createStitchHandler } from "../worker/handlers/stitch.js";
import { enqueuePlanJob, enqueueRenderScope, setProjectAspect, enqueueVariantSet, enqueueShotOne, enqueueReshootShot, parseRenderScope, selectPlannerProject } from "./plan-api.js";
import { enqueueResumeShot } from "./chain-api.js";
import { enqueuePlannerHd, enqueueStitchJob, joinPlannerDrafts, reconcilePlannerFinals } from "./stitch-api.js";
import { readEditor } from "./editor-api.js";
import { writeObjectFile } from "../ffmpeg/files.js";
import { probeMedia } from "../ffmpeg/poster.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup(store: (repository: Repository) => Repository = (repository) => repository) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-planner-contract-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoFinal: "fal:alibaba/wan-3.0/reference-to-video" }); s.settings.set("autoTagNewItems", false);
  const captured: Array<{ role: string; input: Record<string, unknown> }> = [];
  const repository = store(s.repository), during: { run: (() => Promise<unknown>) | null } = { run: null };
  const clients = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) };
  const deps = () => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository, usage: s.usage, gates: s.gates, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined,
    clientFor: ({ role, roles }: { role: Parameters<typeof resolveRole>[1]; roles: ReturnType<typeof s.settings.getModelRoles> }) => {
      const pick = resolveRole(roles, role); const base = (clients as Record<string, ProviderClient>)[pick.provider]!;
      return { pick, client: { ...base, submit: async (body: Parameters<typeof base.submit>[0]) => { captured.push({ role, input: body.input }); const now = during.run; during.run = null; await now?.(); return base.submit(body); } } };
    },
  });
  return { s, dataDir, captured, during, plan: createPlanHandler(deps), video: createVideoHandler(deps) };
}
async function run(s: ReturnType<typeof openLocal>, kind: JobKind, handler: JobHandler, commit = true) {
  const claimed = (await s.jobQueue.claim({ kinds: [kind] }))!;
  expect(claimed).toBeTruthy();
  const result = await handler(claimed, { queue: s.jobQueue, heartbeat: update => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
  if (commit) await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
  return { claimed, result: result as { assetId: string; generationId: string } };
}
function sentStart(input: Record<string, unknown>) { return input.image ?? input.start_image ?? input.start_image_url; }
function sentRefs(input: Record<string, unknown>) {
  const elements = (input.elements ?? []) as Array<{ frontal_image_url: string }>;
  return [...elements.map(row => row.frontal_image_url), ...((input.reference_images ?? input.reference_image_urls ?? input.image_urls ?? []) as string[])];
}
function options(s: ReturnType<typeof openLocal>) { return { ownerId: "local", groupId: "planner-contract", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, gates: s.gates, hash: nodeSha256 }; }
async function cast(s: ReturnType<typeof openLocal>): Promise<ReferenceUse[]> {
  const bytes = fakeStillBytes(); const key = "assets/local/ast_actor/original.png";
  await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: "image/png" });
  const now = new Date().toISOString();
  await s.repository.saveAsset({ id: "ast_actor", ownerId: "local", kind: "image", source: "upload", storageKey: key, contentType: "image/png", bytes: bytes.length, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: now });
  await s.repository.saveReference({ id: "ref_actor", ownerId: "local", kind: "character", name: "Lead", notes: "", assetIds: ["ast_actor"], createdAt: now, updatedAt: now });
  return [{ source: { type: "reference", id: "ref_actor" }, role: "identity", strength: 0.8 }];
}
async function planIdea(state: ReturnType<typeof setup>, text = "[plan] boat", newProject = false) {
  const job = await enqueuePlanJob({ ...options(state.s), body: { short: text, newProject, groupId: "planner-contract" } });
  await run(state.s, "plan", state.plan); return job.payload.projectId;
}

describe("Planner alternatives and projects", () => {
  it("keeps reviewed draft rendering separate from the explicit Join the cut action", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state);
    const shot = (await s.repository.listShots(projectId)).items[0]!;
    await s.repository.updateShot(shot.id, { durationSec: 6, spec: { durationSec: 1, aspect: "1:1", camera: { motion: "static", lens: "35mm" } } });
    const jobs = await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "all" }, confirmRerender: true, joinAfter: false });
    expect(jobs.payload).toMatchObject({ joinAfter: false });
    expect((jobs.payload as VideoPayload).compile?.check?.spec).toMatchObject({ durationSec: 6, aspect: "16:9" });
    const first = await run(s, "video", state.video);
    expect(await joinPlannerDrafts({ job: { ...first.claimed, status: "succeeded" }, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 })).toBeNull();
    const second = await run(s, "video", state.video);
    expect(second.claimed.payload).toMatchObject({ joinAfter: false });
    expect(await joinPlannerDrafts({ job: { ...second.claimed, status: "succeeded" }, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 })).toBeNull();
    const joined = await enqueueStitchJob({ ...options(s), projectId });
    expect(joined.kind).toBe("stitch");
    const claim = (await s.jobQueue.claim({ kinds: ["stitch"] }))!;
    const sha = "c".repeat(64);
    await s.jobQueue.complete(joined.id, claim.claimToken, { assetId: "cut", artifactSha256: sha });
    await expect(enqueuePlannerHd({ ...options(s), projectId })).rejects.toThrow(/not approved/);
    await s.qa.approveTake(joined.id, sha);
    expect((await enqueuePlannerHd({ ...options(s), projectId })).kind).toBe("video");
  }, 30_000);
  it("replans a reviewed scene in place and preserves the other shot and its take", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state, "SCENE 1. Maya walks. [plan]\nSCENE 2. Maya waits.");
    const before = (await s.repository.listShots(projectId)).items;
    await s.repository.updateShot(before[0]!.id, { latestGenerationId: "gen_kept" });
    const job = await enqueuePlanJob({ ...options(s), projectId, body: { short: "SCENE 1. Maya walks. [plan]\nSCENE 2. Maya smiles.", replanIndices: [1], groupId: "scene-review" } });
    await run(s, "plan", state.plan);
    expect(job.payload.projectId).toBe(projectId);
    const after = (await s.repository.listShots(projectId)).items;
    expect(after[0]).toMatchObject({ id: before[0]!.id, prompt: before[0]!.prompt, latestGenerationId: "gen_kept" });
    expect(after[1]).toMatchObject({ id: before[1]!.id, prompt: "Maya smiles.", latestGenerationId: null });
  });
  it("replans one scene of several shots as a whole: the other scenes keep their shots, their takes and their order", async () => {
    const state = setup(); const { s } = state;
    const scene = (n: number, words: string) => `SCENE ${n}. ${words}`;
    const script = (second: string) => [scene(1, "Maya walks to the pier. [plan]"), scene(2, second), scene(3, "Maya sits on the steps.")].join("\n");
    const projectId = await planIdea(state, script("Maya waits by the water."));
    const [one, two, three] = (await s.repository.listShots(projectId)).items;
    // The film as it stands after its middle scene took three shots.
    const extra: Array<{ id: string }> = [];
    for (const n of [1, 2]) extra.push(await s.repository.insertShot({ ...two!, id: `middle-${n}`, index: 1 + n, latestGenerationId: `gen_middle_${n}` }));
    const project = (await s.repository.getProject(projectId))!;
    await s.repository.saveProject({ ...project, world: { ...project.world, script: { ...project.world.script!, madeFrom: { ...project.world.script!.madeFrom, "middle-1": 1, "middle-2": 1 } } } });
    for (const shot of [one!, three!]) await s.repository.updateShot(shot.id, { latestGenerationId: `gen_${shot.id}` });
    await s.repository.updateShot(two!.id, { endImageAssetId: "ast_old_end" });
    await enqueuePlanJob({ ...options(s), projectId, body: { short: script("Maya smiles at the water."), replanIndices: [1], groupId: "scene-many" } });
    await run(s, "plan", state.plan);
    const after = (await s.repository.listShots(projectId)).items;
    expect(after.map((shot) => shot.index)).toEqual(after.map((_shot, i) => i));
    expect(after[0]).toMatchObject({ id: one!.id, prompt: one!.prompt, latestGenerationId: `gen_${one!.id}` });
    expect(after.at(-1)).toMatchObject({ id: three!.id, prompt: three!.prompt, latestGenerationId: `gen_${three!.id}` });
    const middle = after.slice(1, -1);
    expect(middle[0]).toMatchObject({ id: two!.id, latestGenerationId: null, endImageAssetId: null });
    expect(middle.map((shot) => shot.prompt).join(" ")).toContain("Maya smiles");
    expect(after.some((shot) => extra.some((row) => row.id === shot.id && shot.latestGenerationId))).toBe(false);
    const madeFrom = (await s.repository.getProject(projectId))!.world.script!.madeFrom!;
    expect(after.map((shot) => madeFrom[shot.id])).toEqual([0, ...middle.map(() => 1), 2]);
    expect(Object.keys(madeFrom).sort()).toEqual(after.map((shot) => shot.id).sort());
  });
  describe("a scene planned again by itself", () => {
    const script = (second: string, first = "Maya walks to the pier.") => [`SCENE 1. ${first} [plan]`, `SCENE 2. ${second}`, "SCENE 3. Maya sits on the steps."].join("\n");
    /** More than one clip can say, so its scene takes several shots. */
    const SAID = Array.from({ length: 12 }, (_v, i) => `This is thing number ${i + 1} I have to tell you before the last boat leaves.`);
    const LONG = SAID.map((line) => `Maya says: "${line}"`).join(" ");
    const film = async (s: ReturnType<typeof openLocal>, id: string) => ({ shots: (await s.repository.listShots(id)).items, project: (await s.repository.getProject(id))! });
    /** Three scenes, every shot with a clip, the first scene standing as two shots. */
    async function threeScenes(state: ReturnType<typeof setup>) {
      const { s } = state, id = await planIdea(state, script("Maya waits by the water.")), [one] = (await film(s, id)).shots;
      await s.repository.insertShot({ ...one!, id: "one-more", index: 1, title: "Shot 2" });
      for (const shot of (await film(s, id)).shots) await s.repository.updateShot(shot.id, { latestGenerationId: `gen_${shot.id}` });
      const { project } = await film(s, id);
      await s.repository.saveProject({ ...project, world: { ...project.world, script: { ...project.world.script!, notes: { [one!.id]: "Kept." }, madeFrom: { ...project.world.script!.madeFrom, "one-more": 0 } } } });
      return id;
    }

    it("puts the shots it needs more of right after its last one, and the rest of the film moves along whole", async () => {
      const state = setup(), { s } = state, id = await threeScenes(state), before = (await film(s, id)).shots;
      await enqueuePlanJob({ ...options(s), projectId: id, body: { short: script(LONG), replanIndices: [1], groupId: "grows" } });
      await run(s, "plan", state.plan);
      const { shots, project } = await film(s, id), made = shots.slice(2, -1);
      expect(made.length).toBeGreaterThan(1);
      expect(shots.map((shot) => shot.index)).toEqual(shots.map((_shot, i) => i));
      const same = (shot: Shot) => ({ ...shot, index: 0 });
      expect([...shots.slice(0, 2), shots.at(-1)!].map(same)).toEqual([before[0]!, before[1]!, before[3]!].map(same));
      expect(made[0]!.id).toBe(before[2]!.id); expect(made.map((shot) => shot.title)).toEqual(made.map((_shot, n) => `Shot ${n + 3}`));
      // Said in order, and nothing of it lost.
      expect(made.flatMap((shot) => (shot.spec?.sound?.dialogue ?? []).map((row) => row.line)).join(" ")).toBe(SAID.join(" "));
      expect(shots.map((shot) => project.world.script!.madeFrom![shot.id])).toEqual([0, 0, ...made.map(() => 1), 2]);
      expect(project.world.script!.notes).toMatchObject({ [before[0]!.id]: "Kept." });
    });

    it("leaves the film as it was when one of its shots cannot be written", async () => {
      // Two scenes at once: by the time the second one fails, the first has its new words and the second its extra shots.
      let left = Infinity;
      const state = setup((repository) => new Proxy(repository, { get: (target, prop) => {
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === "updateShot") return async (shotId: string, patch: Parameters<Repository["updateShot"]>[1]) => { if (left-- === 0) throw new Error("The disk is full."); return target.updateShot(shotId, patch); };
        return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      } })), { s } = state, id = await threeScenes(state);
      await enqueuePlanJob({ ...options(s), projectId: id, body: { short: script(LONG, "Maya runs to the pier."), replanIndices: [0, 1], groupId: "fails" } });
      const before = JSON.stringify(await film(s, id)); left = 1;
      await expect(run(s, "plan", state.plan)).rejects.toThrow("The disk is full.");
      expect(left).toBeLessThan(0); expect(JSON.stringify(await film(s, id))).toBe(before);
    });

    it("takes the place of the shots it was asked about, whatever was added, moved or taken out meanwhile", async () => {
      const state = setup(), { s } = state, id = await planIdea(state, script("Maya waits by the water.")), [one, two, three] = (await film(s, id)).shots;
      const job = async (words: string, meanwhile: () => Promise<unknown>) => {
        await enqueuePlanJob({ ...options(s), projectId: id, body: { short: script(words), replanIndices: [1], groupId: words } });
        state.during.run = meanwhile; await run(s, "plan", state.plan); return (await film(s, id)).shots;
      };
      const words = (shots: Shot[]) => shots.map((shot) => [shot.id, shot.prompt]);
      const added = { ...one!, id: "by-hand", prompt: "Gulls over the roofs.", index: 0 };
      expect(words(await job("Maya smiles at the water.", () => s.repository.insertShot(added)))).toEqual([["by-hand", added.prompt], [one!.id, one!.prompt], [two!.id, "Maya smiles at the water."], [three!.id, three!.prompt]]);
      await s.repository.deleteShot("by-hand");
      expect(words(await job("Maya laughs at the water.", () => s.repository.moveShot(three!.id, 0)))).toEqual([[three!.id, three!.prompt], [one!.id, one!.prompt], [two!.id, "Maya laughs at the water."]]);
      await s.repository.moveShot(three!.id, 2);
      // Its own shot gone, it stands where that one stood.
      const [a, b, c, ...more] = await job("Maya turns from the water.", () => s.repository.deleteShot(two!.id));
      expect([a!.id, b!.prompt, c!.id, more]).toEqual([one!.id, "Maya turns from the water.", three!.id, []]);
      expect((await film(s, id)).project.world.script!.madeFrom).toEqual({ [one!.id]: 0, [b!.id]: 1, [three!.id]: 2 });
    });
  });
  it("starting again plans a new project and leaves the first with its shots, takes and brief", async () => {
    const state = setup(); const { s } = state;
    const first = await planIdea(state);
    const shot = (await s.repository.listShots(first)).items[0]!;
    await s.repository.updateShot(shot.id, { latestGenerationId: "gen_kept" });
    const before = (await s.repository.listShots(first)).items;
    const title = (await s.repository.getProject(first))!.title;
    const again = await enqueuePlanJob({ ...options(s), projectId: first, body: { short: "[plan] boat", newProject: true, groupId: "again" } });
    await run(s, "plan", state.plan);
    expect(again.payload.projectId).not.toBe(first);
    expect((await s.repository.listShots(first)).items).toEqual(before);
    expect((await s.repository.listShots(again.payload.projectId)).items.length).toBeGreaterThan(0);
    expect((await s.repository.getProject(again.payload.projectId))!.title).toBe(`${title} 2`);
  });
  it("an alternative keeps what each shot of the plan says and does; only what it changes is new", async () => {
    const state = setup(); const { s } = state;
    const original = await planIdea(state, "[plan-long] boat");
    const before = (await s.repository.listShots(original)).items;
    const lines = (rows: typeof before) => rows.map((shot) => (shot.spec?.sound?.dialogue ?? []).map((row) => row.line));
    expect(lines(before).flat().length).toBeGreaterThan(0);
    const variants = await enqueueVariantSet({ ...options(s), projectId: original, short: "[plan-long] boat", format: "short-story" });
    for (let i = 0; i < 3; i++) await run(s, "plan", state.plan);
    const made = await Promise.all(variants.map(async (job) => ({ setting: job.payload.variant!.setting, value: job.payload.variant!.value, rows: (await s.repository.listShots(job.payload.projectId)).items })));
    const said = (rows: typeof before) => rows.map((shot) => [shot.prompt, shot.spec?.shotType, shot.spec?.beats, shot.spec?.purpose, shot.framing, shot.spec?.sound?.dialogue]);
    for (const { setting, rows } of made) {
      // The one that opens another way has an opening of its own, lines and all; every shot after it is the plan's.
      if (setting === "hook") { expect(lines(rows)[0]!.length).toBeGreaterThan(0); expect(said(rows).slice(-1)).toEqual(said(before).slice(-1)); }
      else expect(said(rows), setting).toEqual(said(before));
      // Six seconds each, or as long as the line takes to say.
      if (setting === "length") expect(rows.map((shot) => shot.durationSec)).toEqual([13, 6]);
      // What belongs to a picture or a model chosen for the first plan is settled again for this one.
      expect(rows.every((shot) => !shot.spec?.pictureNote && !shot.spec?.scene), setting).toBe(true);
    }
    // Each kind of film opens another way of its own: a story has no product to open on.
    expect(made.find((row) => row.setting === "hook")!.value).not.toMatch(/product/i);
  });
  it("retains independent alternatives and revisitable ideas, selecting a set updates Editor explicitly", async () => {
    const state = setup(); const { s } = state;
    const original = await planIdea(state);
    const initial = (await s.repository.listShots(original)).items;
    await s.repository.updateShot(initial[0]!.id, { references: await cast(s), stylePresetId: "cel", mood: "quiet", lighting: "warm" });
    const before = (await s.repository.listShots(original)).items;
    const variants = await enqueueVariantSet({ ...options(s), projectId: original, short: "[plan] boat", format: "influencer" });
    expect(new Set(variants.map(job => job.payload.projectId)).size).toBe(3);
    const repeated = await enqueueVariantSet({ ...options(s), projectId: original, short: "[plan] boat", format: "influencer" });
    expect(repeated.map(job => job.id)).toEqual(variants.map(job => job.id));
    for (let i = 0; i < 3; i++) await run(s, "plan", state.plan);
    expect((await s.repository.listShots(original)).items).toEqual(before);
    for (const job of variants) { expect((await s.repository.getProject(job.payload.projectId))!.world.variantOf).toBe(original); expect((await s.repository.listShots(job.payload.projectId)).items).toHaveLength(2); }
    // The first plan and its review, then one call per alternative.
    expect(await s.ledger.openCount({ projectId: original, kind: "call" })).toBe(5);
    await expect(s.ledger.reserve({ jobId: "blocked", projectId: variants[0]!.payload.projectId, caps: { ...s.settings.getBudget(), perProjectCalls: 5 } })).rejects.toThrow(/cap/i);
    for (const variant of variants) {
      const rows = (await s.repository.listShots(variant.payload.projectId)).items;
      expect(rows.every(shot => shot.references.some(use => use.source.id === "ref_actor"))).toBe(true);
      expect(rows.every(shot => shot.stylePresetId === "cel")).toBe(true);
      if (variant.payload.variant?.setting === "length") expect(rows.every(shot => shot.durationSec === 6)).toBe(true);
    }
    const selected = variants[1]!.payload.projectId;
    await selectPlannerProject({ ownerId: "local", projectId: selected, repository: s.repository, prefs: s.prefs });
    const editor = await readEditor({ ...options(s), qa: s.qa, projectId: s.settings.get<string>("activeProjectId")! });
    expect(editor.project!.id).toBe(selected); expect(editor.shots.every(shot => shot.projectId === selected)).toBe(true);
    await expect(selectPlannerProject({ ownerId: "another", projectId: original, repository: s.repository, prefs: s.prefs })).rejects.toMatchObject({ code: "invalid_input" });
    const second = await planIdea(state, "[plan] another idea", true);
    expect(second).not.toBe(original); expect((await s.repository.listShots(original)).items).toEqual(before);
    await selectPlannerProject({ ownerId: "local", projectId: original, repository: s.repository, prefs: s.prefs });
    expect((await readEditor({ ...options(s), qa: s.qa, projectId: original })).shots.map(shot => shot.id)).toEqual(before.map(shot => shot.id));
    s.db.close();
    const reopened = openLocal({ dataDir: state.dataDir, start: false });
    expect(reopened.settings.get("activeProjectId")).toBe(original); expect((await reopened.repository.listShots(second)).items).toHaveLength(2); reopened.db.close();
  }, 30_000);

  it("shot two, reshoot and HD send the frozen cast, look, seed policy, mood and lighting", async () => {
    const state = setup(); const { s } = state; const refs = await cast(s);
    const projectId = await planIdea(state); const shots = (await s.repository.listShots(projectId)).items;
    const project = (await s.repository.getProject(projectId))!;
    await s.repository.updateProjectMemory("local", project.id, project.world.memory?.revision ?? 0, { scene: { setting: "rainy alley", props: "paper boat", colours: "blue", lighting: "soft", camera: "wide" } });
    await s.repository.updateShot(shots[0]!.id, { references: refs, stylePresetId: "cel", mood: "quiet", lighting: "warm" });
    await enqueueShotOne({ ...options(s), projectId });
    const first = await run(s, "video", state.video); const second = await run(s, "video", state.video);
    const firstRequest = state.captured.filter(row => row.role === "videoPreview")[0]!.input;
    const secondRequest = state.captured.filter(row => row.role === "videoPreview")[1]!.input;
    expect(sentRefs(secondRequest)).toEqual(sentRefs(firstRequest)); expect(JSON.stringify(sentRefs(secondRequest))).toContain("ast_actor");
    if (secondRequest.seed !== undefined) expect(secondRequest.seed).toBe(firstRequest.seed);
    expect(((await s.jobQueue.get(second.claimed.id))!.payload as VideoPayload).seed).toBe(firstRequest.seed);
    expect(secondRequest.prompt).toEqual(expect.stringContaining("Scene: rainy alley."));
    // Shot two has its own mood and light, so they win over the run's; sending both asked for two moods at once.
    expect(secondRequest.prompt).toEqual(expect.stringContaining("Mood: hopeful."));
    expect(secondRequest.prompt).toEqual(expect.stringContaining("Lighting: overcast."));
    expect(secondRequest.prompt).not.toContain("quiet");
    expect(secondRequest.prompt).toEqual(expect.stringContaining("cel look"));
    await s.repository.deleteReference("ref_actor");
    const alternatives = await enqueueVariantSet({ ...options(s), projectId, short: "[plan] boat", format: "talking-head" });
    for (const alternative of alternatives) {
      expect(alternative.payload.references.every(use => use.source.type === "asset")).toBe(true);
      await run(s, "plan", state.plan);
      const rows = (await s.repository.listShots(alternative.payload.projectId)).items;
      expect(rows.every(shot => shot.references.some(use => use.source.id === "ast_actor"))).toBe(true);
    }
    const secondPayload = (await s.jobQueue.get(second.claimed.id))!.payload as VideoPayload;
    expect(secondPayload.sequence!.seedPolicy).toBe("fixed");
    await enqueueReshootShot({ ...options(s), shotId: shots[1]!.id });
    await run(s, "video", state.video);
    const reshoot = state.captured.filter(row => row.role === "videoPreview")[2]!.input;
    expect(sentStart(reshoot)).toBe(sentStart(secondRequest)); expect(sentRefs(reshoot)).toEqual(sentRefs(secondRequest)); expect(reshoot.seed).toBe(secondRequest.seed);
    await enqueueStitchJob({ ...options(s), projectId });
    const cut = (await s.jobQueue.claim({ kinds: ["stitch"] }))!;
    await s.jobQueue.complete(cut.id, cut.claimToken, { assetId: "ast_cut", artifactSha256: "ab".repeat(32) });
    const hd = await enqueuePlannerHd({ ...options(s), projectId });
    const hdFirst = await run(s, "video", state.video);
    await s.repository.updateShot(shots[1]!.id, { prompt: "changed", references: [], stylePresetId: "clay", mood: "loud", lighting: "dark", startImageAssetId: "ast_actor" });
    const hdLast = await run(s, "video", state.video, false);
    const hdRequests = state.captured.filter(row => row.role === "videoFinal");
    expect(hdRequests).toHaveLength(2);
    expect(sentRefs(hdRequests[1]!.input)).toEqual(sentRefs(secondRequest));
    expect(hdRequests[1]!.input.seed).toBe(secondRequest.seed);
    expect(hdRequests[1]!.input.prompt).toBe(reshoot.prompt);
    const previous = await s.repository.getGeneration(hdFirst.result.generationId);
    expect(sentStart(hdRequests[1]!.input)).toEqual(expect.stringContaining(String(previous!.params.lastAssetId)));
    expect(await reconcilePlannerFinals(options(s))).toBe(0);
    await s.jobQueue.complete(hdLast.claimed.id, hdLast.claimed.claimToken, hdLast.result);
    await Promise.all([reconcilePlannerFinals(options(s)), reconcilePlannerFinals(options(s))]);
    await reconcilePlannerFinals(options(s));
    const finals = (await s.jobQueue.list({ ownerId: "local", kind: ["stitch"] })).items.filter(job => (job.payload as { quality: string }).quality === "final");
    expect(finals).toHaveLength(1); expect(finals[0]!.idempotencyKey).toContain((hd.payload as VideoPayload).hdRun!.cutId);
    const joined = await run(s, "stitch", createStitchHandler(() => ({ storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, dataDir: state.dataDir, clock: { now: () => Date.now() } })));
    const asset = await s.repository.getAsset(joined.result.assetId); const path = join(state.dataDir, "final.mp4"); await writeObjectFile(s.getStorage(), asset!.storageKey, path);
    expect((await probeMedia(path)).width).toBeGreaterThan(64);
    expect(first.result.assetId).toBeTruthy(); s.db.close();
  }, 30_000);
  it("render scope: one shot, a shot and what follows, or the whole short once confirmed", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state); const shots = (await s.repository.listShots(projectId)).items;
    expect(shots.length).toBeGreaterThanOrEqual(2);
    expect(shots[0]!.framing).toBe("establishing");
    expect(parseRenderScope({ kind: "shot", shotId: "a" })).toEqual({ kind: "shot", shotId: "a" });
    expect(parseRenderScope({ kind: "shot" })).toBeNull();
    expect(parseRenderScope("all")).toBeNull();
    // Whole short: the first render needs no confirmation.
    const first = await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "all" } });
    expect((first.payload as VideoPayload).shotId).toBe(shots[0]!.id);
    await run(s, "video", state.video); await run(s, "video", state.video);
    // Every shot has a take now: the whole short is refused until confirmed.
    await expect(enqueueRenderScope({ ...options(s), projectId, scope: { kind: "all" } })).rejects.toThrow(/already has takes/);
    expect(await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] })).toMatchObject({ items: [] });
    // One shot: a single job that does not carry on.
    const one = await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "shot", shotId: shots[0]!.id } });
    expect((one.payload as VideoPayload).shotId).toBe(shots[0]!.id);
    expect((one.payload as VideoPayload).thenShotId).toBeNull();
    // It is rendering, so the same shot is not queued twice.
    await expect(enqueueRenderScope({ ...options(s), projectId, scope: { kind: "shot", shotId: shots[0]!.id } })).rejects.toThrow(/already rendering/);
    await run(s, "video", state.video);
    // From a shot: the job carries on into the next one.
    const from = await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "from", shotId: shots[0]!.id } });
    expect((from.payload as VideoPayload).thenShotId).toBe(shots[1]!.id);
    await run(s, "video", state.video); await run(s, "video", state.video);
    // Confirmed, the whole short goes again.
    const again = await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "all" }, confirmRerender: true });
    expect((again.payload as VideoPayload).shotId).toBe(shots[0]!.id);
    await expect(enqueueRenderScope({ ...options(s), projectId, scope: { kind: "shot", shotId: "nope" } })).rejects.toThrow(/not found/);
    s.db.close();
  }, 60_000);

  it("choosing a run of continue shots starts only its head, and a continue shot with no take behind it is refused", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state); const shots = (await s.repository.listShots(projectId)).items;
    await s.repository.updateShot(shots[1]!.id, { cut: "continue" });
    await expect(enqueueRenderScope({ ...options(s), projectId, scope: { kind: "shots", shotIds: [shots[1]!.id] } })).rejects.toThrow(/has no take yet/);
    const first = await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "shots", shotIds: [shots[0]!.id, shots[1]!.id] } });
    expect((first.payload as VideoPayload).shotId).toBe(shots[0]!.id);
    expect((first.payload as VideoPayload).thenShotId).toBe(shots[1]!.id);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] })).items.map(job => (job.payload as VideoPayload).shotId)).toEqual([shots[0]!.id]);
    s.db.close();
  }, 60_000);

  it("a new plan gives each shot the project style", async () => {
    const state = setup(); const { s } = state;
    const job = await enqueuePlanJob({ ...options(s), body: { short: "[plan] boat", newProject: false, groupId: "planner-contract" } });
    const project = (await s.repository.getProject(job.payload.projectId))!;
    await s.repository.updateProjectMemory("local", project.id, project.world.memory?.revision ?? 0, { look: { ...emptyMemory().look, stylePackId: "cel" } });
    await run(s, "plan", state.plan);
    const shots = (await s.repository.listShots(job.payload.projectId)).items;
    expect(shots.length).toBeGreaterThan(0);
    expect(shots.every(shot => shot.stylePresetId === "cel")).toBe(true);
    s.db.close();
  }, 60_000);

  it("chain scope redoes a shot and only what continues from it", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state); const shots = (await s.repository.listShots(projectId)).items;
    expect(parseRenderScope({ kind: "chain", shotId: "a" })).toEqual({ kind: "chain", shotId: "a" });
    await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "all" } });
    await run(s, "video", state.video); await run(s, "video", state.video);
    // Shot 2 is a hard cut: it does not depend on shot 1, so a chain redo leaves it alone and a "from" redo starts it too.
    await s.repository.updateShot(shots[1]!.id, { cut: "hard" });
    const chain = await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "chain", shotId: shots[0]!.id } });
    expect((chain.payload as VideoPayload).thenShotId).toBeNull();
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] })).items.map(job => (job.payload as VideoPayload).shotId)).toEqual([shots[0]!.id]);
    await run(s, "video", state.video);
    await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "from", shotId: shots[0]!.id } });
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] })).items).toHaveLength(2);
    s.db.close();
  }, 60_000);

  it("hard cuts start together; a continue cut waits for the shot before it", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state); const shots = (await s.repository.listShots(projectId)).items;
    await s.repository.updateShot(shots[1]!.id, { cut: "hard" });
    const first = await enqueueShotOne({ ...options(s), projectId });
    const queued = (await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] })).items.map(job => job.payload as VideoPayload);
    expect(queued.map(p => p.shotId).sort()).toEqual([shots[0]!.id, shots[1]!.id].sort());
    expect((first.payload as VideoPayload).thenShotId).toBeNull();
    expect(queued.every(p => p.thenShotId === null)).toBe(true);
    // Both ran as separate segments, so finishing one starts nothing new.
    await run(s, "video", state.video); await run(s, "video", state.video);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] })).items).toHaveLength(0);
    // A continue cut keeps the old behaviour.
    await s.repository.updateShot(shots[1]!.id, { cut: "continue" });
    await enqueueRenderScope({ ...options(s), projectId, scope: { kind: "all" }, confirmRerender: true });
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["video"], status: ["queued"] })).items).toHaveLength(1);
    s.db.close();
  }, 60_000);

  it("a plan that failed does not block planning the same text again", async () => {
    const state = setup(); const { s } = state;
    const first = await enqueuePlanJob({ ...options(s), body: { short: "[plan] boat", groupId: "planner-contract" } });
    const claimed = (await s.jobQueue.claim({ kinds: ["plan"] }))!;
    await s.jobQueue.fail(claimed.id, claimed.claimToken, { code: "timeout", message: "The job took too long.", hint: "Reshoot, or try a shorter clip." });
    const again = await enqueuePlanJob({ ...options(s), body: { short: "[plan] boat", groupId: "planner-contract" } });
    expect(again.id).not.toBe(first.id);
    expect(again.status).toBe("queued");
    // While one is waiting, pressing it twice is still one job.
    expect((await enqueuePlanJob({ ...options(s), body: { short: "[plan] boat", groupId: "planner-contract" } })).id).toBe(again.id);
    s.db.close();
  });

  it("the last draft joins the short once, and an earlier one waits", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state); const shots = (await s.repository.listShots(projectId)).items;
    await s.repository.updateShot(shots[1]!.id, { cut: "hard" });
    await enqueueShotOne({ ...options(s), projectId });
    const first = await run(s, "video", state.video);
    expect(await joinPlannerDrafts({ job: (await s.jobQueue.get(first.claimed.id))!, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 })).toBeNull();
    const second = await run(s, "video", state.video);
    const last = (await s.jobQueue.get(second.claimed.id))!;
    const joined = await joinPlannerDrafts({ job: last, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 });
    expect(joined?.kind).toBe("stitch");
    expect((await joinPlannerDrafts({ job: last, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 }))?.id).toBe(joined?.id);
    expect((await s.jobQueue.list({ ownerId: "local", kind: ["stitch"] })).items).toHaveLength(1);
    s.db.close();
  }, 60_000);

  it("a chosen format is stored, applies to new takes, and refuses a model that cannot make it", async () => {
    const state = setup(); const { s } = state;
    const projectId = await planIdea(state);
    expect((await s.repository.getProject(projectId))!.aspectSource).toBeUndefined();
    await expect(setProjectAspect({ ownerId: "local", projectId, aspectRatio: "7:5", repository: s.repository })).rejects.toThrow(/not available/);
    const done = await enqueueShotOne({ ...options(s), projectId });
    expect((done.payload as VideoPayload).aspectRatio).toBe("16:9");
    await run(s, "video", state.video); await run(s, "video", state.video);
    const saved = await setProjectAspect({ ownerId: "local", projectId, aspectRatio: "9:16", repository: s.repository });
    expect([saved.aspectRatio, saved.aspectSource]).toEqual(["9:16", "user"]);
    // The earlier take keeps its ratio; the fake Wan pin sets its own ratio, so a 9:16 project stops it as a zero-spend Failed card.
    expect(((await s.jobQueue.get(done.id))!.payload as VideoPayload).aspectRatio).toBe("16:9");
    const refused = await enqueueReshootShot({ ...options(s), shotId: (await s.repository.listShots(projectId)).items[0]!.id });
    expect((refused.payload as VideoPayload).routingError?.message).toMatch(/aspect ratio/i);
    s.db.close();
  }, 60_000);

  it("the first plan creates the project at the chosen ratio", async () => {
    const state = setup(); const { s } = state;
    const chosen = await setProjectAspect({ ownerId: "local", aspectRatio: "9:16", repository: s.repository });
    const projectId = await planIdea(state);
    expect(projectId).toBe(chosen.id);
    const project = (await s.repository.getProject(projectId))!;
    expect([project.aspectRatio, project.aspectSource]).toEqual(["9:16", "user"]);
    s.db.close();
  });

  it("ad format suggests a ratio only when none was chosen", async () => {
    const state = setup(); const { s } = state;
    const job = await enqueuePlanJob({ ...options(s), body: { short: "[plan] boat", format: "talking-head", groupId: "planner-contract" } });
    const suggested = (await s.repository.getProject(job.payload.projectId))!;
    expect([suggested.aspectRatio, suggested.aspectSource]).toEqual(["9:16", undefined]);
    await setProjectAspect({ ownerId: "local", projectId: suggested.id, aspectRatio: "1:1", repository: s.repository });
    await enqueuePlanJob({ ...options(s), body: { short: "[plan] boat again", format: "podcast-16-9", retry: true, groupId: "planner-contract" } });
    expect((await s.repository.getProject(suggested.id))!.aspectRatio).toBe("1:1");
    s.db.close();
  });

  it("a restart after the last HD commit recovers exactly one final stitch", async () => {
    const state = setup(); const { s } = state; const projectId = await planIdea(state);
    const hdRun = { cutId: "frozen-cut", shots: ["one", "two"].map(shotId => ({ shotId, draftJobId: `draft-${shotId}`, inMs: 0, outMs: null })) };
    for (const shotId of ["one", "two"]) {
      await s.jobQueue.enqueue({ ownerId: "local", groupId: "hd-recovery", kind: "video", payload: { ...emptyVideoPayload(), prompt: shotId, quality: "final", projectId, shotId, hdRun } });
      const child = (await s.jobQueue.claim({ kinds: ["video"] }))!;
      expect(await reconcilePlannerFinals(options(s))).toBe(0);
      await s.jobQueue.complete(child.id, child.claimToken, { assetId: `asset-${shotId}` });
    }
    s.db.close();
    const reopened = openLocal({ dataDir: state.dataDir, start: false });
    expect(await reconcilePlannerFinals(options(reopened))).toBe(1);
    expect(await reconcilePlannerFinals(options(reopened))).toBe(0);
    const cuts = (await reopened.jobQueue.list({ ownerId: "local", kind: ["stitch"] })).items;
    expect(cuts).toHaveLength(1); expect((cuts[0]!.payload as { clips: Array<{ assetId: string }> }).clips.map(clip => clip.assetId)).toEqual(["asset-one", "asset-two"]);
    reopened.db.close();
  }, 30_000);

  it("a cap-stopped first shot resumes on one new child key", async () => {
    const state = setup(); const { s } = state; const projectId = await planIdea(state);
    const first = await enqueueShotOne({ ...options(s), projectId });
    const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    await s.jobQueue.fail(claimed.id, claimed.claimToken, new RiffError("budget", "Over the cap.", "Raise it in Settings.").toJobError(), { retry: false });
    const shotId = (first.payload as VideoPayload).shotId!;
    const resumed = await enqueueResumeShot({ ...options(s), shotId });
    expect(resumed.id).not.toBe(first.id);
    expect((await enqueueResumeShot({ ...options(s), shotId })).id).toBe(resumed.id);
    expect((resumed.payload as VideoPayload).sequence).toEqual((first.payload as VideoPayload).sequence);
    s.db.close();
  }, 30_000);

});
