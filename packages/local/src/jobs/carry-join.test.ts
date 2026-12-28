import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { parseWorld, picksForTier, type Shot } from "@riff/core";
import { openLocal } from "../runtime.js";
import { createEmptyPlannerProject, patchPlannerShot } from "./plan-api.js";
import { forgetRoutes, refreshShotRoutes } from "./shot-route.js";
import { needsShotPicture } from "./shot-pictures.js";

/**
 * A shot that carries on from a clip which ends on one person, and needs another. On a model that is sent the first frame and no
 * pictures of people, the other was drawn as a stranger.
 */
const dirs: string[] = [], open: Array<() => void> = [];
afterEach(() => { forgetRoutes(); for (const close of open.splice(0)) close(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const FIGHT = [
  `They meet. Opens with: Mara at frame-left, Orlo at frame-right. Motion: [0-3s] Full shot: Mara runs at Orlo. [3-6s] Medium shot, circling: Orlo stops the staff and Mara lands on a rock, hand raised.`,
  `The smoke. Opens with: Mara high at frame-left, Orlo at frame-right. Motion: [0-3s] Medium shot: Mara thrusts and Orlo beats it down. [3-6s] Close-up, flying with him: Orlo skids back and digs in a heel; his head snaps up. MARA (low): "Again."\nPeople in frame are limited to Mara and Orlo, each the same person in every angle.`,
  `The charge. Opens with: Mara charges from frame-left, Orlo guards at frame-right. Motion: [0-3s] Medium shot: Mara swings at Orlo. [3-6s] Full shot: Orlo flies back into the cliff and it folds over him.\nPeople in frame are limited to Mara and Orlo, each the same person in every angle.`,
  `Out of the rubble. Opens with: Orlo runs from the rubble at Mara. Motion: [0-3s] Full shot: Orlo runs. [3-6s] Medium shot: Mara and Orlo lock weapons.\nPeople in frame are limited to Mara and Orlo, each the same person in every angle.`,
];

async function film(model: string, words: readonly string[], people: readonly string[][], over: (i: number) => Partial<Shot> = () => ({})) {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-carry-join-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false }); open.push(() => s.db.close());
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: model, videoFinal: model });
  const now = new Date().toISOString();
  const made = await createEmptyPlannerProject({ ownerId: "local", repository: s.repository, prefs: s.prefs } as never);
  const project = (await s.repository.getProject(made.id))!;
  const memory = parseWorld(project.world).memory;
  const names = [...new Set(people.flat())];
  const cast = names.map((name) => ({ id: `cast_${name.toLowerCase()}`, name, kind: "person", pin: "named", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: `${name}, drawn`, identityAssets: [] }));
  await s.repository.saveProject({ ...project, world: { ...project.world, memory: { revision: 1, sceneReferences: [], ...memory, look: { ...memory?.look, stylePackId: "cel", photoreal: false }, cast } as never } });
  for (const [i, prompt] of words.entries()) await s.repository.insertShot({
    id: `sht_${i + 1}`, projectId: project.id, index: i, title: `Shot ${i + 1}`, prompt, durationSec: 6, cameraPresetId: null, stylePresetId: "cel", startFrom: i ? "previous" : "blank", startImageAssetId: null, mood: "", lighting: "", framing: "", cut: i ? "continue" : "hard",
    references: [], latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now,
    spec: { subjects: people[i]!.map((label) => ({ castId: `cast_${label.toLowerCase()}`, label, action: "" })), beats: [], camera: { motion: "static" }, durationSec: 6, aspect: "16:9", userText: "" }, ...over(i),
  } as never);
  const env = { settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir, ownerId: "local", projectId: project.id };
  const read = async (more: object = { settleJoins: true }) => { forgetRoutes(); return refreshShotRoutes({ ...env, ...more }); };
  return { s, project, read };
}
const both = ["Mara", "Orlo"], cuts = (shots: readonly Shot[]) => shots.map((shot) => shot.cut);
const KLING = "replicate:kwaivgi/kling-v4.5-preview";

describe.each([KLING, "fal:kling/v4.5-preview/image-to-video", "fal:alibaba/happy-wan/image-to-video", "fal:pixverse/v7/image-to-video"])("a fight on %s, which is sent a clip's first frame and no pictures of people", (model) => {
  it("starts on a cut where someone is missing, waits for a picture of its own, and says why", async () => {
    const { read } = await film(model, FIGHT, FIGHT.map(() => both));
    const { shots, problems } = await read();
    expect(problems).toEqual([]);
    // The first clip ends on both of them; the second and the third end on Orlo alone.
    expect(cuts(shots)).toEqual(["hard", "continue", "hard", "hard"]);
    expect(shots.map((shot) => needsShotPicture(shot))).toEqual([true, false, true, true]);
    expect(shots.map((shot) => shot.spec?.route?.model)).toEqual(FIGHT.map(() => model));
    expect(shots[2]!.spec?.route?.note).toContain("Starts on a cut: Mara is not in the last frame of shot 2, so this shot's own picture shows them.");
    expect(shots[1]!.spec?.route?.note ?? "").not.toContain("Starts on a cut");
    // Read again, it is the same film.
    expect(cuts((await read()).shots)).toEqual(["hard", "continue", "hard", "hard"]);
  });
});

it("changes nothing on a model that is sent the cast's pictures beside a first frame", async () => {
  for (const model of ["replicate:kwaivgi/kling-v3-omni-video", "fal:kling/v4/reference-to-video", "fal:fal-ai/kling-video/o3/standard/reference-to-video"]) {
    const { read } = await film(model, FIGHT, FIGHT.map(() => both));
    const { shots } = await read();
    expect(cuts(shots), model).toEqual(["hard", "continue", "continue", "continue"]);
    expect(shots.map((shot) => shot.spec?.route?.note ?? "").join(" "), model).not.toMatch(/last frame/);
  }
});

it("leaves the person's own join and a shot that has its clip, and says what is missing there", async () => {
  const { s, project, read } = await film(KLING, FIGHT, FIGHT.map(() => both), (i) => (i === 2 ? { latestGenerationId: "gen_3" } : {}));
  await patchPlannerShot({ ownerId: "local", projectId: project.id, shotId: "sht_4", patch: { cut: "continue" }, repository: s.repository });
  const { shots } = await read();
  expect(cuts(shots)).toEqual(["hard", "continue", "continue", "continue"]);
  for (const [i, before] of [[2, 2], [3, 3]] as const) expect(shots[i]!.spec?.route?.note).toBe(`Mara is not in the last frame of shot ${before}, where this one starts, and Kling 4.5 is sent no pictures of people. Change it to a cut so its picture can show them.`);
  // Told to be a cut, there is nothing more to say.
  await patchPlannerShot({ ownerId: "local", projectId: project.id, shotId: "sht_3", patch: { cut: "hard" }, repository: s.repository });
  expect((await read()).shots[2]!.spec?.route?.note ?? "").toBe("");
});

describe("a face that a shot's own words bring near", () => {
  const PHONE = "By the river. Motion: [0-3s] Extreme close-up of a phone in wet hands: a bridge breaks on its screen. [3-4.4s] Close-up, side of Mara's face: the light flickers in her eye. [4.4-6s] Medium shot from behind Mara: Orlo takes the phone.";
  const BACKS = "On the roof. Motion: [0-3s] Full shot from behind Orlo: Mara climbs up behind him. [3-6s] Medium shot: Orlo turns round.";
  const WALK = "On the bank. Motion: [0-3s] Full shot, side-on: Mara and Orlo walk along the wall. [3-6s] Close-up of a boot.";
  const apart = (end: string | null) => (i: number): Partial<Shot> => ({ cut: "hard", startFrom: "image", startImageAssetId: `ast_${i + 1}`, ...(i ? {} : { endImageAssetId: end }) });
  const noteOf = async (model: string, words: readonly string[], end: string | null) => { const { read } = await film(model, words, words.map(() => both), apart(end)); return (await read()).shots[0]!.spec?.route?.note ?? ""; };
  it("is told on the shot where neither of its pictures shows it", async () => {
    expect(await noteOf(KLING, [PHONE, BACKS], "ast_2")).toBe("The face of Mara comes near (3-4.4s) and is not in the picture this shot starts on or the one it ends on. Kling 4.5 is sent no other, so it makes up a stranger's. End the shot on a picture that shows it from the side, or tell that moment without it.");
    expect(await noteOf(KLING, [PHONE, BACKS], null)).toContain("not in the picture this shot starts on. Kling 4.5");
  });
  it("is not where the picture it ends on shows it, or its model is sent pictures of the cast", async () => {
    expect(await noteOf(KLING, [PHONE, WALK], "ast_2")).toBe("");
    expect(await noteOf("fal:kling/v4/reference-to-video", [PHONE, BACKS], "ast_2")).not.toContain("comes near");
  });
  it("lets a shot carry on without somebody whose face the picture it ends on shows", async () => {
    const words = [FIGHT[1]!, FIGHT[2]!, "Out of the rubble. Motion: [0-3s] Full shot, side-on: Mara and Orlo lock weapons. [3-6s] Close-up of a boot."];
    const { read } = await film(KLING, words, words.map(() => both), (i) => (i === 1 ? { endImageAssetId: "ast_3" } : i === 2 ? { cut: "hard", startFrom: "image", startImageAssetId: "ast_3" } : {}));
    const { shots } = await read();
    expect(cuts(shots)).toEqual(["hard", "continue", "hard"]); expect(shots[1]!.spec?.route?.note ?? "").toBe("");
  });
});

it("changes nothing while the film is being made, or when a run is priced or sent", async () => {
  const { read } = await film(KLING, FIGHT, FIGHT.map(() => both));
  for (const how of [{}, { sending: true, settleJoins: true }, { settleJoins: false }]) expect(cuts((await read(how)).shots)).toEqual(["hard", "continue", "continue", "continue"]);
});

describe("films of single views keep their joins", () => {
  it.each([
    ["a story", ["Mara pours tea for Orlo.", "Mara sits down beside Orlo.", "Orlo laughs."], [both, both, ["Orlo"]]],
    ["a creator's ad", ["Mara holds up the bottle and smiles.", "Mara pours it.", "Mara drinks."], [["Mara"], ["Mara"], ["Mara"]]],
    ["an explainer", ["A map unrolls.", "Arrows cross the sea.", "A harbour."], [[], [], []]],
  ])("%s", async (_kind, words, people) => {
    const { read } = await film(KLING, words, people as string[][]);
    const { shots } = await read();
    expect(cuts(shots)).toEqual(["hard", "continue", "continue"]);
    expect(shots.map((shot) => shot.spec?.route?.note ?? "")).toEqual(["", "", ""]);
  });
  it("but a stranger to the shot before is not drawn from nothing", async () => {
    const { read } = await film(KLING, ["Orlo waits at the gate.", "Mara takes his hand."], [["Orlo"], both]);
    expect(cuts((await read()).shots)).toEqual(["hard", "hard"]);
  });
});

