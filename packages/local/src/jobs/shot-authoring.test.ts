import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openLocal } from "../runtime.js";
import { addPlannerShot, checkShotPatch, duplicatePlannerShot, duplicatePlannerProject, renamePlannerProject, movePlannerShot, removePlannerShot, setPlannerDefaults } from "./shot-authoring.js";
import { createEmptyPlannerProject, patchPlannerShot, sequenceForShot } from "./plan-api.js";
import { projectShots } from "./sequence-api.js";
import { COPY_SAYS, parseMemory } from "@riff/core";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-authoring-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  return { repository: s.repository, ownerId: "user_local" };
}
const ref = { source: { type: "reference", id: "ref_a" }, role: "character", strength: 0.8 } as never;

describe("manual shot authoring", () => {
  it("says the line a person wrote into the words, and not the old one as well", async () => {
    const opts = setup();
    const shot = await addPlannerShot({ ...opts, prompt: 'Mara points at the door.\nMARA: "Out."' });
    const spec = { sound: { dialogue: [{ who: "Mara", line: "Out.", delivery: "flat" }] } };
    await patchPlannerShot({ ...opts, shotId: shot.id, patch: checkShotPatch({ spec }) });
    await patchPlannerShot({ ...opts, shotId: shot.id, patch: checkShotPatch({ prompt: 'Mara points at the door.\nMARA: "Get out of my kitchen."' }) });
    expect((await opts.repository.getShot(shot.id))!.spec?.sound?.dialogue).toEqual([{ who: "Mara", line: "Get out of my kitchen.", delivery: "flat" }]);
    // Words changed around a line leave it as it is.
    await patchPlannerShot({ ...opts, shotId: shot.id, patch: checkShotPatch({ prompt: 'Mara points hard at the door.\nMARA: "Get out of my kitchen."' }) });
    expect((await opts.repository.getShot(shot.id))!.spec?.sound?.dialogue).toHaveLength(1);
  });
  it("persists camera details and duplicates an editable plan without borrowing its takes", async () => {
    const opts = setup();
    const shot = await addPlannerShot({ ...opts, prompt: "Maya waves." });
    await patchPlannerShot({ ...opts, shotId: shot.id, patch: checkShotPatch({ spec: { camera: { motion: "static", lens: "35mm", viewpoint: "eye level" } } }) });
    const saved = (await opts.repository.getShot(shot.id))!;
    expect(saved.spec?.camera).toMatchObject({ lens: "35mm", viewpoint: "eye level" });
    await opts.repository.updateShot(shot.id, { latestGenerationId: "gen_old" });
    const copy = await duplicatePlannerProject({ ...opts, projectId: shot.projectId });
    const copied = (await opts.repository.listShots(copy.id)).items;
    expect(copied[0]).toMatchObject({ prompt: "Maya waves.", latestGenerationId: null, spec: saved.spec });
    expect(copied[0]!.id).not.toBe(shot.id);
    expect(sequenceForShot(saved, undefined, null, "cel").stylePresetId).toBe("cel");
    expect(sequenceForShot({ ...saved, stylePresetId: "ink" }, undefined, null, "cel").stylePresetId).toBe("ink");
  });
  it("a copy keeps what the person chose, starts with paid sound extras off, and says so", async () => {
    const opts = setup();
    const shot = await addPlannerShot({ ...opts, prompt: "Maya waves." });
    const source = (await opts.repository.getProject(shot.projectId))!;
    await opts.repository.saveProject({ ...source, world: { ...source.world, logline: "A boat ad", sound: { ...(source.world.sound ?? {}), effects: true, makeMusic: true, endCard: "Out now", modelSpeech: "voice-track", captions: true } } as never });
    await opts.repository.updateShot(shot.id, { startImageAssetId: "ast_picture" });
    const copy = await duplicatePlannerProject({ ...opts, projectId: shot.projectId });
    const sound = copy.world.sound as Record<string, unknown>;
    expect(copy.world.logline).toBe("A boat ad");
    expect(sound).toMatchObject({ effects: false, makeMusic: false, endCard: "Out now", captions: true });
    expect(sound.modelSpeech).toBeUndefined();
    expect((await opts.repository.listShots(copy.id)).items[0]).toMatchObject({ startImageAssetId: "ast_picture", latestGenerationId: null });
    // The original is untouched.
    expect(((await opts.repository.getProject(shot.projectId))!.world.sound as Record<string, unknown>).effects).toBe(true);
    for (const word of ["brief", "cast", "pictures", "end card", "no clips", "turned off"]) expect(COPY_SAYS).toContain(word);
  });
  it("a copy's shots stand under the scenes theirs were made from", async () => {
    const opts = setup();
    const first = await addPlannerShot({ ...opts, prompt: "Maya waves." }), second = await addPlannerShot({ ...opts, projectId: first.projectId, prompt: "The boat leaves." });
    const source = (await opts.repository.getProject(first.projectId))!, text = "Scene 1. A pier. Maya waves.\n\nScene 2. The sea. The boat leaves.";
    await opts.repository.saveProject({ ...source, world: { ...source.world, script: { text, scriptSec: null, notes: { [second.id]: "Kept to 4 seconds." }, madeFrom: { [first.id]: 0, [second.id]: 1 } } } as never });
    const copy = await duplicatePlannerProject({ ...opts, projectId: first.projectId }), [one, two] = await projectShots(opts.repository, copy.id);
    expect(copy.world.script).toEqual({ text, scriptSec: null, notes: { [two!.id]: "Kept to 4 seconds." }, madeFrom: { [one!.id]: 0, [two!.id]: 1 } });
  });
  it("the New project button hands back an untouched empty project; the plain call still always makes one", async () => {
    const opts = setup();
    const press = () => createEmptyPlannerProject({ ...opts, reuseEmpty: true });
    const first = await press();
    expect((await press()).id).toBe(first.id);
    // Without the flag (the API, tests, tools) a new project is always made.
    const plain = await createEmptyPlannerProject(opts);
    expect(plain.id).not.toBe(first.id);
    // Anything the person puts in makes a project theirs.
    await addPlannerShot({ ...opts, projectId: first.id, prompt: "Maya waves." });
    await opts.repository.saveProject({ ...plain, world: { ...plain.world, logline: "A brief" } as never });
    const next = await press();
    expect([first.id, plain.id]).not.toContain(next.id);
    expect((await press()).id).toBe(next.id);
    // A project with a take made in Create (no shot, no brief) is not empty, nor is one with work in the queue.
    await opts.repository.saveGeneration({ id: "gen_create", ownerId: opts.ownerId, kind: "video", prompt: "a boat", model: "m", params: { projectId: next.id }, references: [], jobId: "job_1", outputAssetId: null, seed: null, createdAt: new Date().toISOString() } as never);
    const afterTake = await press();
    expect(afterTake.id).not.toBe(next.id);
    expect((await createEmptyPlannerProject({ ...opts, reuseEmpty: true, hasWork: async (id) => id === afterTake.id })).id).not.toBe(afterTake.id);
  });
  it("renames a project, trims spaces and rejects an empty name", async () => {
    const opts = setup();
    const shot = await addPlannerShot({ ...opts, prompt: "Maya waves." });
    const renamed = await renamePlannerProject({ ...opts, projectId: shot.projectId, title: "  Beach   day  " });
    expect(renamed.title).toBe("Beach day");
    expect((await opts.repository.getProject(shot.projectId))!.title).toBe("Beach day");
    await expect(renamePlannerProject({ ...opts, projectId: shot.projectId, title: "   " })).rejects.toThrow();
    await expect(renamePlannerProject({ ...opts, projectId: "project_missing", title: "x" })).rejects.toThrow();
  });
  it("creates three shots without a plan and keeps indices dense", async () => {
    const { repository, ownerId } = setup();
    const a = await addPlannerShot({ ownerId, repository, prompt: "A fox wakes" });
    await addPlannerShot({ ownerId, repository, projectId: a.projectId, prompt: "The fox runs" });
    await addPlannerShot({ ownerId, repository, projectId: a.projectId, prompt: "The fox rests" });
    const shots = (await repository.listShots(a.projectId)).items;
    expect(shots.map(shot => shot.index)).toEqual([0, 1, 2]);
    expect(shots.map(shot => shot.prompt)).toEqual(["A fox wakes", "The fox runs", "The fox rests"]);
  });

  /** The pictures these films attach, saved as the person's own: a film takes no one else's, and none that is not there. */
  async function withMedia({ repository, ownerId }: ReturnType<typeof setup>) {
    const at = { createdAt: "2027-01-01T00:00:00.000Z", updatedAt: "2027-01-01T00:00:00.000Z" };
    await repository.saveAsset({ id: "ast_scene", ownerId, kind: "image", source: "upload", storageKey: "assets/scene.png", contentType: "image/png", bytes: 1, width: 64, height: 64, durationSec: null, posterKey: null, createdAt: at.createdAt });
    await repository.saveReference({ id: "ref_a", ownerId, kind: "character", name: "Ada", notes: "", assetIds: ["ast_scene"], ...at });
    await repository.saveAvatar({ id: "avt_a", ownerId, name: "Ada", look: "A woman with a lantern.", locked: true, views: [{ id: "view_a", label: "Front", assetId: "ast_scene", position: 0 }], ...at });
    return { repository, ownerId };
  }

  it("new shots and apply-to-all copy project cast and style", async () => {
    const { repository, ownerId } = await withMedia(setup());
    const first = await addPlannerShot({ ownerId, repository });
    await setPlannerDefaults({ ownerId, repository, projectId: first.projectId, references: [ref], stylePresetId: "cel", apply: true });
    expect((await repository.getShot(first.id))?.stylePresetId).toBe("cel");
    const next = await addPlannerShot({ ownerId, repository, projectId: first.projectId });
    expect(next.references).toHaveLength(1);
    expect(next.stylePresetId).toBe("cel");
  });

  it("a scene picture is kept on shots that use an avatar", async () => {
    const { repository, ownerId } = await withMedia(setup());
    const first = await addPlannerShot({ ownerId, repository });
    const scene = { source: { type: "asset", id: "ast_scene" }, role: "scene", strength: 0.8 } as never;
    const avatar = { source: { type: "avatar", id: "avt_a" }, role: "character", strength: 0.8 } as never;
    await setPlannerDefaults({ ownerId, repository, projectId: first.projectId, references: [avatar, scene], stylePresetId: null, apply: true });
    expect((await repository.getShot(first.id))?.references.map(use => use.source.id)).toEqual(["avt_a", "ast_scene"]);
    const kept = await addPlannerShot({ ownerId, repository, projectId: first.projectId });
    expect(kept.references.map(use => use.source.id)).toEqual(["avt_a", "ast_scene"]);
    await setPlannerDefaults({ ownerId, repository, projectId: first.projectId, references: [ref, scene], stylePresetId: null, apply: true });
    expect((await repository.getShot(first.id))?.references.map(use => use.source.id)).toEqual(["ref_a", "ast_scene"]);
  });

  it("setting the cast's pictures or the style keeps what is known of its people, and those with no picture", async () => {
    const { repository, ownerId } = await withMedia(setup());
    const first = await addPlannerShot({ ownerId, repository }), project = (await repository.getProject(first.projectId))!;
    const pictured = { source: { type: "reference", id: "ref_a" }, role: "identity", strength: 1 } as never;
    const person = (id: string, name: string, more: Record<string, unknown> = {}) => ({ id, name, kind: "person", pin: "named", ...more });
    const mara = person("cast_mara", "Mara", { description: "60, flour to her elbows", wardrobe: "a white coat", voiceId: "voice_7", references: [pictured] }), sol = person("cast_sol", "Sol", { description: "20, nervous" });
    await repository.saveProject({ ...project, world: { ...project.world, memory: parseMemory({ cast: [mara, sol] }) } });
    const cast = async () => (await repository.getProject(first.projectId))!.world.memory!.cast.map((item) => [item.name, item.description, item.wardrobe, item.voiceId, item.references.length]);
    const was = await cast();
    await setPlannerDefaults({ ownerId, repository, projectId: first.projectId, references: [pictured], stylePresetId: "cel", apply: true });
    expect(await cast()).toEqual(was); expect((await repository.getProject(first.projectId))!.world.memory!.look.stylePackId).toBe("cel");
    // Someone new joins after them; someone whose picture is taken off the list leaves.
    const avatar = { source: { type: "avatar", id: "avt_a" }, role: "identity", strength: 1, character: "Ola" } as never;
    await setPlannerDefaults({ ownerId, repository, projectId: first.projectId, references: [avatar, pictured], stylePresetId: "cel" });
    expect((await cast()).map((row) => row[0])).toEqual(["Mara", "Sol", "Ola"]);
    await setPlannerDefaults({ ownerId, repository, projectId: first.projectId, references: [avatar], stylePresetId: "cel" });
    expect((await cast()).map((row) => row[0])).toEqual(["Sol", "Ola"]);
    // A picture given for someone known by words alone, by their name, is theirs: they are not in the film twice.
    await setPlannerDefaults({ ownerId, repository, projectId: first.projectId, references: [{ ...(pictured as object), character: "SOL" } as never, avatar], stylePresetId: "cel" });
    expect(await cast()).toEqual([["SOL", "20, nervous", undefined, undefined, 1], ["Ola", "", undefined, undefined, 1]]);
    expect((await repository.getProject(first.projectId))!.world.memory!.cast[0]!.id).toBe("cast_sol");
  });

  it("duplicate drops the take, move reorders, remove closes the gap", async () => {
    const { repository, ownerId } = setup();
    const a = await addPlannerShot({ ownerId, repository, prompt: "one" });
    await repository.updateShot(a.id, { latestGenerationId: "gen_x" });
    const copy = await duplicatePlannerShot({ ownerId, repository, shotId: a.id });
    expect(copy.latestGenerationId).toBeNull();
    expect(copy.index).toBe(1);
    const c = await addPlannerShot({ ownerId, repository, projectId: a.projectId, prompt: "three" });
    await movePlannerShot({ ownerId, repository, shotId: c.id, toIndex: 0 });
    expect((await repository.listShots(a.projectId)).items[0]?.id).toBe(c.id);
    await removePlannerShot({ ownerId, repository, shotId: c.id });
    expect((await repository.listShots(a.projectId)).items.map(shot => shot.index)).toEqual([0, 1]);
    await expect(movePlannerShot({ ownerId, repository, shotId: a.id, toIndex: 9 })).rejects.toThrow();
  });

  it("rejects other owners and bad field values", async () => {
    const { repository, ownerId } = setup();
    const a = await addPlannerShot({ ownerId, repository });
    await expect(removePlannerShot({ ownerId: "someone-else", repository, shotId: a.id })).rejects.toThrow();
    expect(() => checkShotPatch({ durationSec: 0 })).toThrow("Duration must be at least 1 second.");
    expect(checkShotPatch({ durationSec: 45 })).toMatchObject({ durationSec: 45 });
    expect(() => checkShotPatch({ cut: "wipe" })).toThrow();
    expect(checkShotPatch({ durationSec: 6.4, startFrom: "image", startImageAssetId: "ast_a" })).toMatchObject({ durationSec: 6, startFrom: "image" });
  });

  it("shots are added by hand past one page of the list, in order", async () => {
    const { repository, ownerId } = setup();
    const first = await addPlannerShot({ ownerId, repository });
    for (let i = 1; i < 205; i++) await addPlannerShot({ ownerId, repository, projectId: first.projectId });
    const copy = await duplicatePlannerShot({ ownerId, repository, shotId: first.id });
    const last = await addPlannerShot({ ownerId, repository, projectId: first.projectId });
    expect([copy.index, last.index]).toEqual([1, 206]);
    expect((await projectShots(repository, first.projectId)).map((shot) => shot.index)).toEqual(Array.from({ length: 207 }, (_v, i) => i));
  }, 30_000);
});

describe("trims on a shot patch", () => {
  it("accepts whole milliseconds with the out point after the in point, and clears the out point with null", async () => {
    const { checkShotPatch } = await import("./shot-authoring.js");
    expect(checkShotPatch({ trimInMs: 0, trimOutMs: null })).toEqual({ trimInMs: 0, trimOutMs: null });
    expect(checkShotPatch({ trimInMs: 200, trimOutMs: 3000 })).toEqual({ trimInMs: 200, trimOutMs: 3000 });
    expect(() => checkShotPatch({ trimInMs: -1 })).toThrow("The in point is not valid.");
    expect(() => checkShotPatch({ trimInMs: 500, trimOutMs: 400 })).toThrow("The out point is before the in point.");
  });
});
