import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { endPicturesDue, endStateOf, PEOPLE_APART_LINE, LINE_BREATH_MS, parseWorld, picksForTier, planHd, resolveRole, type CastItem, type EditPayload, type ImagePayload, type ProviderClient, type StitchFrozenClip } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { createImageHandler } from "../worker/handlers/image.js";
import { addPlannerShot } from "./shot-authoring.js";
import { approvePlannerFilm, enqueueShotOne, setApproveFilm, setPlannerSound } from "./plan-api.js";
import { enqueueEndPicture, setEndPictures, continueAfterCastSheets, continueAfterPlaceLeads, enqueueMissingPictures, enqueueShotPicture, enqueueShotPreview, SAME_PLACE } from "./shot-pictures.js";
import { bindCastSheet, castSheetPrompt, enqueueCastSheets } from "./cast-sheets.js";
import { endCardStart, END_CARD_MIN_MS, effectsStatus, enqueuePlannerEffects, enqueuePlannerLipSync, enqueuePlannerVoices, lipSyncChosen, lipSyncStatus, lipSyncedClips, plannerTracks, voiceLines, voiceStatus, withPlannerText, EFFECTS_VOLUME, SPLIT_LEAD_MS, lipSyncWouldRun } from "./planner-sound.js";
import { duckUnderVoices } from "../ffmpeg/stitch.js";
import { enqueueFinalStitch, enqueueStitchJob, rejoinAfterLipSync } from "./stitch-api.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const NOW = "2026-11-07T00:00:00.000Z";
// Each person has a voice already, as after a plan: these tests hold one project object across steps, and a voice chosen
// mid-test would not be on it. Choosing voices has its own tests (planner-voices.test.ts).
const person = (id: string, name: string, extra: Partial<CastItem> = {}): CastItem => ({ id, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], voiceId: `Voice_${name}`, ...extra });

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-formats-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false);
  const clients = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) };
  const image = createImageHandler(() => ({ queue: s.jobQueue, settings: s.settings, secrets: s.secrets, storage: s.getStorage(), artifacts: s.getArtifacts(), repository: s.repository, usage: s.usage, ledger: s.ledger, log: s.log, dataDir, clock: { now: () => Date.now() }, hash: nodeSha256, sleep: async () => undefined,
    clientFor: ({ role, roles }) => { const pick = resolveRole(roles, role); return { pick, client: (clients as Record<string, ProviderClient>)[pick.provider]! }; } }));
  const opts = { ownerId: "local", groupId: "formats", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  async function runImage() {
    const claimed = (await s.jobQueue.claim({ kinds: ["image"] }))!;
    const result = await image(claimed, { queue: s.jobQueue, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update) }, new AbortController().signal);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result);
    return (await s.jobQueue.get(claimed.id))!;
  }
  async function media(id: string, kind: "image" | "audio" | "video", durationSec: number | null = null) {
    const bytes = fakeStillBytes(); const key = `assets/local/${id.toLowerCase()}/original`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: kind === "image" ? "image/png" : kind === "audio" ? "audio/mpeg" : "video/mp4" });
    await s.repository.saveAsset({ id, ownerId: "local", kind, source: "upload", storageKey: key, contentType: kind === "image" ? "image/png" : kind === "audio" ? "audio/mpeg" : "video/mp4", bytes: bytes.length, width: kind === "audio" ? null : 64, height: kind === "audio" ? null : 64, durationSec, posterKey: null, name: id, createdAt: NOW } as never);
    return id;
  }
  async function withCast(projectId: string, cast: CastItem[], format: string | null = null) {
    const project = (await s.repository.getProject(projectId))!;
    const memory = project.world.memory ?? parseWorld(project.world).memory!;
    await s.repository.saveProject({ ...project, world: { ...project.world, format, memory: { ...memory, revision: memory.revision + 1, cast } } });
  }
  async function speak(shotId: string, dialogue: Array<{ who: string; line: string }>) {
    const shot = (await s.repository.getShot(shotId))!;
    await s.repository.updateShot(shot.id, { ...shot, spec: { ...shot.spec, sound: { dialogue } } } as never);
  }
  /** Finishes the oldest queued job of a kind with the given result, as the worker would. */
  async function finish(kind: "edit" | "video", result: unknown) {
    const claimed = (await s.jobQueue.claim({ kinds: [kind] }))!;
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never);
    return claimed;
  }
  return { s, opts, runImage, media, withCast, speak, finish };
}

describe("formats: cast lock", () => {
  it("a cast picture is made for each person without one, in the project look, and becomes their identity picture", async () => {
    const { s, opts, runImage, media, withCast } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya waves at the camera" });
    const bottle = await media("ast_BOTTLE", "image");
    await withCast(shot.projectId, [person("cast_maya", "Maya", { description: "30s, short black hair, green bomber jacket" }), { ...person("cast_bottle", "The product"), kind: "product", pin: "always", references: [{ source: { type: "asset", id: bottle }, role: "object", strength: 1 }] }]);
    const jobs = await enqueueCastSheets({ ...opts, projectId: shot.projectId });
    expect(jobs).toHaveLength(1);
    const payload = jobs[0]!.payload as ImagePayload;
    expect(payload).toMatchObject({ useAs: "sheet", n: 1, aspectRatio: "4:3", castSheet: { projectId: shot.projectId, castId: "cast_maya" } });
    expect(payload.prompt).toContain(castSheetPrompt({ name: "Maya", description: "30s, short black hair, green bomber jacket" }).slice(0, 60));
    // Drawn on the avatar creator's sheet layout, with the person's look and no writing; the product is not sent with it.
    expect(payload.references.map((use) => use.source.id)).toEqual(["builtin-layout:sheet"]);
    expect(payload.prompt).toContain("The person: 30s, short black hair, green bomber jacket.");
    expect(payload.prompt).toContain("No text, captions, speech bubbles");
    const done = await runImage();
    expect(await bindCastSheet({ job: done, repository: s.repository })).toBe(true);
    const maya = (await s.repository.getProject(shot.projectId))!.world.memory!.cast.find((item) => item.id === "cast_maya")!;
    const sheet = (done.result as { assetIds: string[] }).assetIds[0]!;
    expect(maya.references).toEqual([{ source: { type: "asset", id: sheet }, role: "identity", strength: 1, character: "Maya", characterSource: "cast:cast_maya" }]);
    // Binding twice changes nothing; nobody is left without a picture.
    expect(await bindCastSheet({ job: done, repository: s.repository })).toBe(false);
    await expect(enqueueCastSheets({ ...opts, projectId: shot.projectId })).rejects.toThrow("Every person in the cast has a picture.");
    // A picture of a shot that names Maya now carries her picture and her look line.
    const picture = (await enqueueShotPicture({ ...opts, shotId: shot.id })).payload as ImagePayload;
    expect(picture.references.map((use) => use.source.id)).toContain(sheet);
    expect(picture.prompt).toContain("Maya: 30s, short black hair, green bomber jacket.");
    s.db.close();
  }, 30_000);
});

describe("a creature's cast picture", () => {
  it("is of its own body, on no human layout, and the check looks for a person's limbs on it", async () => {
    const { s, opts, withCast } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "The Sky Whale drifts past the lighthouse" });
    await withCast(shot.projectId, [
      person("cast_whale", "Sky Whale", { description: "creature, an immense floating whale with a deep blue body, broad winglike fins and long white baleen streamers" }),
      person("cast_heron", "Heron", { description: "person, grey heron standing on two long legs, with slate-grey wings and a long amber beak" }),
      person("cast_volt", "Volt", { description: "a towering matte-black combat robot, one amber visor slit, a shoulder cannon" }),
      person("cast_grim", "Grim", { description: "an anthropomorphic dog-man, lean, grey fur, a long black coat" }),
    ]);
    const jobs = await enqueueCastSheets({ ...opts, projectId: shot.projectId });
    const sheet = (id: string) => jobs.map((job) => job.payload as ImagePayload).find((row) => row.castSheet?.castId === id)!;
    for (const id of ["cast_whale", "cast_heron"]) {
      expect(sheet(id).references, id).toEqual([]);
      expect(sheet(id).prompt, id).toMatch(/whole body seen from the side.*no human arms, legs, hands, feet, posture or clothes/);
      expect(sheet(id).prompt, id).not.toMatch(/arms at sides|The person:|person, grey heron/);
      expect(sheet(id).check, id).toMatchObject({ kind: "sheet", people: 0 });
    }
    // A robot and a dog-man stand like people, so they keep the shape every other sheet has.
    for (const id of ["cast_volt", "cast_grim"]) {
      expect(sheet(id).references.map((use) => use.source.id), id).toEqual(["builtin-layout:sheet"]);
      expect(sheet(id).prompt, id).toContain("full-body standing");
    }
    s.db.close();
  }, 30_000);
});

describe("formats: retries keep the locked cast", () => {
  it("making the missing pictures and a continue preview both send the person's cast picture and look", async () => {
    const { s, opts, runImage, withCast } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya opens the fridge" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "Maya pours a glass" });
    await withCast(first.projectId, [person("cast_maya", "Maya", { description: "green bomber jacket" })]);
    await enqueueCastSheets({ ...opts, projectId: first.projectId });
    const sheetJob = await runImage();
    await bindCastSheet({ job: sheetJob, repository: s.repository });
    const sheet = (sheetJob.result as { assetIds: string[] }).assetIds[0]!;
    const [missing] = (await enqueueMissingPictures({ ...opts, projectId: first.projectId })).map((job) => job.payload as ImagePayload);
    expect(missing!.references.map((use) => use.source.id)).toContain(sheet);
    expect(missing!.prompt).toContain("Maya: green bomber jacket.");
    await runImage();
    const preview = (await enqueueShotPreview({ ...opts, shotId: second.id })).payload as ImagePayload;
    expect(preview.references.map((use) => use.source.id)).toContain(sheet);
    expect(preview.prompt).toContain("Maya: green bomber jacket.");
    s.db.close();
  }, 30_000);
});

describe("formats: cast pictures come first", () => {
  it("Make pictures makes the person's picture first, then every shot picture from it", async () => {
    const { s, opts, runImage, media, withCast } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya holds up the phone" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "Maya laughs" });
    const phone = await media("ast_PHONE2", "image");
    await withCast(first.projectId, [person("cast_maya", "Maya", { description: "green bomber jacket" }), { ...person("cast_phone", "the phone"), kind: "product", references: [{ source: { type: "asset", id: phone }, role: "object", strength: 1 }] }]);
    for (const shot of [first, second]) { const row = (await s.repository.getShot(shot.id))!; await s.repository.updateShot(row.id, { ...row, cut: "hard", spec: { ...row.spec, subjects: [{ castId: "cast_maya", label: "Maya", action: "" }] } } as never); }
    const started = await enqueueMissingPictures({ ...opts, projectId: first.projectId });
    expect(started.map((job) => (job.payload as ImagePayload).castSheet)).toEqual([{ projectId: first.projectId, castId: "cast_maya", then: "pictures" }]);
    const sheetJob = await runImage();
    await bindCastSheet({ job: sheetJob, repository: s.repository });
    expect(await continueAfterCastSheets({ ...opts, job: sheetJob })).toBe(true);
    const sheet = (sheetJob.result as { assetIds: string[] }).assetIds[0]!;
    const queued = async () => (await s.jobQueue.list({ ownerId: "local", kind: ["image"], status: ["queued"] }, { limit: 10 })).items.map((job) => job.payload as ImagePayload);
    // Both shots are in one place: the first is pictured first, from Maya's picture.
    const lead = await queued();
    expect(lead.map((payload) => payload.shotId)).toEqual([first.id]);
    expect(lead[0]!.references.some((use) => use.source.id === sheet)).toBe(true);
    const leadJob = await runImage();
    expect(await continueAfterPlaceLeads({ ...opts, job: leadJob })).toBe(true);
    // Then the other shot, from Maya's picture and the first shot's picture of the place.
    const follow = await queued();
    expect(follow.map((payload) => payload.shotId)).toEqual([second.id]);
    expect(follow[0]!.references.some((use) => use.source.id === sheet)).toBe(true);
    expect(follow[0]!.references.some((use) => use.role === "scene" && use.source.id === (leadJob.result as { assetIds: string[] }).assetIds[0])).toBe(true);
    expect(follow[0]!.prompt).toContain(SAME_PLACE);
    s.db.close();
  }, 30_000);
});

describe("formats: a product does not hide the people anchor", () => {
  it("a shot with only the product attached still keeps the people from the nearest shot picture", async () => {
    const { s, opts, runImage, media, withCast } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "A man in a kitchen holds the phone" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "The man smiles at the phone" });
    const phone = await media("ast_PHONE3", "image");
    await withCast(first.projectId, [{ ...person("cast_phone", "the phone"), kind: "product", pin: "always", references: [{ source: { type: "asset", id: phone }, role: "object", strength: 1 }] }]);
    const row = (await s.repository.getShot(second.id))!; await s.repository.updateShot(row.id, { ...row, cut: "hard" } as never);
    await enqueueShotPicture({ ...opts, shotId: first.id });
    const firstPicture = ((await runImage()).result as { assetIds: string[] }).assetIds[0]!;
    const payload = (await enqueueShotPicture({ ...opts, shotId: second.id })).payload as ImagePayload;
    expect(payload.references.map((use) => [use.source.id, use.role])).toEqual(expect.arrayContaining([[firstPicture, "identity"], [phone, "object"]]));
    s.db.close();
  }, 30_000);
});

describe("formats: product hero shots", () => {
  it("a shot of the product with nobody in it is an edit of the product's own photo", async () => {
    const { s, opts, media, withCast } = setup();
    const hero = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "The phone on a marble counter" });
    const phone = await media("ast_PHONE4", "image");
    await withCast(hero.projectId, [{ ...person("cast_phone", "the phone"), kind: "product", references: [{ source: { type: "asset", id: phone }, role: "object", strength: 1 }] }]);
    const row = (await s.repository.getShot(hero.id))!; await s.repository.updateShot(row.id, { ...row, spec: { ...row.spec, subjects: [{ castId: "cast_phone", label: "the phone", action: "" }] } } as never);
    const payload = (await enqueueShotPicture({ ...opts, shotId: hero.id })).payload as ImagePayload;
    expect(payload.useAs).toBe("edit");
    expect(payload.references.map((use) => [use.source.id, use.role])).toEqual([[phone, "object"]]);
    expect(payload.prompt).toContain("Keep the product from the attached picture exactly as it is");
    s.db.close();
  }, 30_000);
});

describe("formats: voice track and mix", () => {
  it("each person keeps one voice, a narrator uses the narrator voice, and voices need consent", async () => {
    const { s, opts, withCast, speak } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya holds the bottle" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "The bottle on the counter" });
    await withCast(first.projectId, [person("cast_maya", "Maya", { voiceId: "Calm_Woman" })]);
    await speak(first.id, [{ who: "Maya", line: "I use it every morning." }]);
    await speak(second.id, [{ who: "Narrator", line: "Cold brew, made simple." }]);
    await setPlannerSound({ ownerId: "local", projectId: first.projectId, sound: { talking: "voice", music: null, narratorVoiceId: "Deep_Voice_Man" }, repository: s.repository });
    const project = (await s.repository.getProject(first.projectId))!;
    const shots = (await s.repository.listShots(project.id)).items;
    expect(voiceLines(shots, project.world.memory, "Deep_Voice_Man").map((line) => [line.who, line.voiceId])).toEqual([["Maya", "Calm_Woman"], ["Narrator", "Deep_Voice_Man"]]);
    const sound = { ...opts, project, consent: false };
    await expect(enqueuePlannerVoices(sound)).rejects.toThrow("Confirm the voices");
    const jobs = await enqueuePlannerVoices({ ...sound, consent: true });
    expect(jobs.map((job) => [(job.payload as EditPayload).op, (job.payload as EditPayload).text, (job.payload as EditPayload).voiceId, (job.payload as EditPayload).planner?.shotId])).toEqual([["speech", "I use it every morning.", "Calm_Woman", first.id], ["speech", "Cold brew, made simple.", "Deep_Voice_Man", second.id]]);
    // Lines already being spoken are not asked for again.
    await expect(enqueuePlannerVoices({ ...sound, consent: true })).rejects.toThrow("Every line has a voice.");
    expect((await voiceStatus({ ownerId: "local", project, shots, queue: s.jobQueue })).missing).toHaveLength(0);
    s.db.close();
  }, 30_000);

  it("the cut carries each voice a breath into its shot and the music ducked under them, trimmed to the cut", async () => {
    const { s, opts, media, withCast, speak, finish } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "The bottle" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "Maya smiles" });
    await withCast(first.projectId, [person("cast_maya", "Maya")], "ugc-ad");
    await speak(second.id, [{ who: "Maya", line: "Never going back." }]);
    const song = await media("ast_SONG", "audio", 20);
    await setPlannerSound({ ownerId: "local", projectId: first.projectId, sound: { talking: "voice", music: { assetId: song, volume: 0.9 }, narratorVoiceId: "" }, repository: s.repository });
    const project = (await s.repository.getProject(first.projectId))!;
    await enqueuePlannerVoices({ ...opts, project, consent: true });
    const voice = await media("ast_VOICE", "audio", 2);
    await finish("edit", { assetId: voice, kind: "audio", durationMs: 2000, model: "fake", op: "speech" });
    const clips: StitchFrozenClip[] = [{ shotId: first.id, assetId: await media("ast_CLIP1", "video", 5), inMs: 0, outMs: null }, { shotId: second.id, assetId: await media("ast_CLIP2", "video", 4), inMs: 0, outMs: null }];
    const tracks = await plannerTracks({ ownerId: "local", project, clips, queue: s.jobQueue, repository: s.repository });
    expect(tracks.map((row) => [row.id, row.role, row.startMs, row.duck ?? false, row.trimOutMs])).toEqual([[`voice-${second.id}-0`, "voice", 5000 - SPLIT_LEAD_MS, false, null], ["music", "music", 0, true, 9000]]);
    // A bed sits under the voices; it is never louder than 0.6.
    expect(tracks[1]!.volume).toBe(0.6);
    s.db.close();
  }, 30_000);

  it("Join the cut sends the voice track with the joined clips", async () => {
    const { s, opts, media, withCast, speak, finish } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya holds the bottle" });
    await withCast(shot.projectId, [person("cast_maya", "Maya")]);
    await speak(shot.id, [{ who: "Maya", line: "Never going back." }]);
    let project = (await s.repository.getProject(shot.projectId))!;
    await enqueuePlannerVoices({ ...opts, project, consent: true });
    // A voice whose length could not be read still goes on the cut, filling its shot.
    await finish("edit", { assetId: await media("ast_VOICE2", "audio", null), kind: "audio", durationMs: null, model: "fake", op: "speech" });
    const clip = await media("ast_CLIPJ", "video", 4);
    await s.repository.saveGeneration({ id: "gen_j", ownerId: "local", kind: "video", prompt: "x", model: "fake", params: { quality: "draft" }, references: [], jobId: null, outputAssetId: clip, seed: null, createdAt: NOW });
    await s.repository.updateShot(shot.id, { latestGenerationId: "gen_j" } as never);
    project = (await s.repository.getProject(shot.projectId))!;
    const cut = await enqueueStitchJob({ ownerId: "local", projectId: project.id, groupId: "formats", queue: s.jobQueue, repository: s.repository, hash: nodeSha256 });
    expect(cut.payload.music?.map((row) => [row.role, row.startMs, row.sourceDurationMs])).toEqual([["voice", 0, 4000]]);
    s.db.close();
  }, 30_000);

  it("captions follow each voice line in short pieces and the end card closes the last clip, as text never drawn by a model", async () => {
    const { s, opts, media, withCast, speak, finish } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "The bottle" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "Maya smiles" });
    await withCast(first.projectId, [person("cast_maya", "Maya")], "ugc-ad");
    await speak(second.id, [{ who: "Maya", line: "I use it every single morning and I love it." }]);
    await setPlannerSound({ ownerId: "local", projectId: first.projectId, sound: { talking: "voice", music: null, narratorVoiceId: "", captions: true, endCard: "Get yours today" }, repository: s.repository });
    const project = (await s.repository.getProject(first.projectId))!;
    await enqueuePlannerVoices({ ...opts, project, consent: true });
    await finish("edit", { assetId: await media("ast_VC", "audio", 3), kind: "audio", durationMs: 3000, model: "fake", op: "speech" });
    const clips: StitchFrozenClip[] = [{ shotId: first.id, assetId: await media("ast_C1", "video", 5), inMs: 0, outMs: null }, { shotId: second.id, assetId: await media("ast_C2", "video", 4), inMs: 0, outMs: null }];
    const tracks = await plannerTracks({ ownerId: "local", project, clips, queue: s.jobQueue, repository: s.repository });
    const texted = await withPlannerText({ project, clips, tracks, repository: s.repository });
    expect(texted[0]!.texts).toBeUndefined();
    expect(texted[1]!.texts!.map((row) => [row.text, row.startMs, row.endMs])).toEqual([["I use it every single morning", 0, 1500 - SPLIT_LEAD_MS], ["and I love it.", 1500 - SPLIT_LEAD_MS, 3000 - SPLIT_LEAD_MS], ["Get yours today", 3000 - SPLIT_LEAD_MS, 4000]]);
    // One text at a time: the card waits for the captions, and takes its least when little is left.
    expect(endCardStart(8000, 3000)).toBe(5500);
    expect(endCardStart(8000, 6000)).toBe(6000);
    expect(endCardStart(4000, 3350)).toBe(4000 - END_CARD_MIN_MS);
    expect(endCardStart(1000, 0)).toBe(0);
    // Captions off: only the end card.
    await setPlannerSound({ ownerId: "local", projectId: first.projectId, sound: { talking: "voice", music: null, narratorVoiceId: "", captions: false, endCard: "Get yours today" }, repository: s.repository });
    const quiet = await withPlannerText({ project: (await s.repository.getProject(first.projectId))!, clips, tracks, repository: s.repository });
    expect(quiet[1]!.texts!.map((row) => row.id)).toEqual(["end-card"]);
    s.db.close();
  }, 30_000);

  it("one person's lines in a row are one voice take, so a talking shot with one speaker can be lip synced", async () => {
    const { s, withCast, speak } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya talks to camera" });
    await withCast(shot.projectId, [person("cast_maya", "Maya")]);
    await speak(shot.id, [{ who: "Maya", line: "Hi." }, { who: "Maya", line: "This changed my mornings." }]);
    const project = (await s.repository.getProject(shot.projectId))!;
    const lines = voiceLines((await s.repository.listShots(project.id)).items, project.world.memory, "");
    expect(lines.map((row) => [row.who, row.text])).toEqual([["Maya", "Hi. This changed my mornings."]]);
    s.db.close();
  }, 30_000);

  it("a music video's track plays as it is, not ducked", async () => {
    const { s, media, withCast } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "A dancer on a roof" });
    await withCast(shot.projectId, [], "music-video");
    const song = await media("ast_TRACK", "audio", 3);
    await setPlannerSound({ ownerId: "local", projectId: shot.projectId, sound: { talking: "voice", music: { assetId: song, volume: 1 }, narratorVoiceId: "" }, repository: s.repository });
    const project = (await s.repository.getProject(shot.projectId))!;
    const tracks = await plannerTracks({ ownerId: "local", project, clips: [{ shotId: shot.id, assetId: await media("ast_C", "video", 4), inMs: 0, outMs: null }], queue: s.jobQueue, repository: s.repository });
    expect(tracks).toEqual([expect.objectContaining({ id: "music", duck: false, volume: 1, trimOutMs: null })]);
    s.db.close();
  }, 30_000);

  it("lip sync comes before HD: it syncs the draft, the draft cut uses it, and HD syncs its new clip again", async () => {
    const { s, opts, media, withCast, speak, finish } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya talks to camera" });
    await withCast(shot.projectId, [person("cast_maya", "Maya")]);
    await speak(shot.id, [{ who: "Maya", line: "Hello there." }]);
    let project = (await s.repository.getProject(shot.projectId))!;
    // No clip yet: nothing to sync.
    await expect(enqueuePlannerLipSync({ ...opts, project, consent: true })).rejects.toThrow("No talking shot needs lip sync.");
    await enqueuePlannerVoices({ ...opts, project, consent: true });
    const voice = await media("ast_V", "audio", 1);
    await finish("edit", { assetId: voice, kind: "audio", durationMs: 1000, model: "fake", op: "speech" });
    // The draft: a finished draft video whose generation is the shot's current one.
    const draft = await media("ast_DRAFT", "video", 4);
    await s.repository.saveGeneration({ id: "gen_d", ownerId: "local", kind: "video", prompt: "x", model: "fake", params: { quality: "draft" }, references: [], jobId: null, outputAssetId: draft, seed: null, createdAt: NOW });
    await s.repository.updateShot(shot.id, { latestGenerationId: "gen_d" } as never);
    const drafted = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "formats", payload: { projectId: shot.projectId, shotId: shot.id, quality: "draft" } as never, idempotencyKey: "draft-test", timeoutMs: 1000, maxAttempts: 1 });
    await finish("video", { assetId: draft, generationId: "gen_d" });
    const shots = [(await s.repository.getShot(shot.id))!];
    expect((await lipSyncStatus({ ownerId: "local", project, shots, queue: s.jobQueue })).missing.map((row) => [row.clipAssetId, row.hd])).toEqual([[draft, false]]);
    const first = await enqueuePlannerLipSync({ ...opts, project, consent: true });
    // The voice is synced where the line starts in the shot: a breath in, inside a sound as long as the clip.
    expect(first.map((job) => [(job.payload as EditPayload).assetId, (job.payload as EditPayload).secondAssetId, (job.payload as EditPayload).audioStartMs])).toEqual([[draft, voice, LINE_BREATH_MS]]);
    const syncedDraft = await media("ast_SYNC_D", "video", 4);
    await finish("edit", { assetId: syncedDraft, kind: "video", durationMs: 4000, model: "fake", op: "lipsync", audioStartMs: LINE_BREATH_MS });
    // The draft cut uses the synced draft with its own sound off, and plays the voice from the voice track at the same
    // place: every voice then reaches the mix one way (the voice chain, the ducking, the captions).
    const cut = await enqueueStitchJob({ ownerId: "local", projectId: project.id, groupId: "formats", queue: s.jobQueue, repository: s.repository, hash: nodeSha256 });
    expect(cut.payload.clips!.map((clip) => clip.assetId)).toEqual([syncedDraft]);
    expect(cut.payload.clips![0]!.volume).toBe(0);
    expect((cut.payload.music ?? []).map((row) => [row.role, row.assetId, row.startMs])).toEqual([["voice", voice, LINE_BREATH_MS]]);
    // HD of that cut is made from the draft behind the synced clip.
    const jobs = (await s.jobQueue.list({ ownerId: "local" }, { limit: 50 })).items.map((job) => (job.id === cut.id ? { ...job, status: "succeeded" } : job));
    expect(planHd([{ id: shot.id, latestGenerationId: "gen_d" }], jobs)).toMatchObject({ run: [{ shotId: shot.id, draftJobId: drafted.id }] });
    // HD makes a new clip: it is the one due now, and a lip sync of it that failed is not started again on its own.
    const hd = await media("ast_HD", "video", 4);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "formats", payload: { projectId: shot.projectId, shotId: shot.id, quality: "final" } as never, idempotencyKey: "hd-test", timeoutMs: 1000, maxAttempts: 1 });
    await finish("video", { assetId: hd });
    project = (await s.repository.getProject(shot.projectId))!;
    expect(await lipSyncChosen(s.jobQueue, "local", project.id)).toBe(true);
    const again = await enqueuePlannerLipSync({ ...opts, project, consent: true, auto: true });
    expect(again.map((job) => (job.payload as EditPayload).assetId)).toEqual([hd]);
    const failed = (await s.jobQueue.claim({ kinds: ["edit"] }))!;
    await s.jobQueue.fail(failed.id, failed.claimToken, { code: "provider_error", message: "x", hint: "" } as never, { retry: false });
    await expect(enqueuePlannerLipSync({ ...opts, project, consent: true, auto: true })).rejects.toThrow("No talking shot needs lip sync.");
    // The person can still start it again.
    const retried = await enqueuePlannerLipSync({ ...opts, project, consent: true });
    expect(retried.map((job) => (job.payload as EditPayload).assetId)).toEqual([hd]);
    const syncedHd = await media("ast_SYNC_HD", "video", 4);
    await finish("edit", { assetId: syncedHd, kind: "video", durationMs: 4000, model: "fake", op: "lipsync", audioStartMs: LINE_BREATH_MS });
    const swapped = await lipSyncedClips({ ownerId: "local", projectId: shot.projectId, queue: s.jobQueue, clips: [{ shotId: shot.id, assetId: hd, inMs: 0, outMs: null }] });
    expect(swapped.clips[0]!.assetId).toBe(syncedHd);
    expect((await plannerTracks({ ownerId: "local", project, clips: swapped.clips, queue: s.jobQueue, repository: s.repository, synced: swapped.synced, placed: swapped.placed })).map((row) => [row.role, row.startMs])).toEqual([["voice", LINE_BREATH_MS]]);
    expect((await lipSyncStatus({ ownerId: "local", project, shots, queue: s.jobQueue })).missing).toEqual([]);
    // When a lip sync finishes, the cut its clip belongs to is joined again: the draft cut for a draft, the HD cut for HD.
    const draftSync = (await s.jobQueue.get(first[0]!.id))!;
    const hdSync = (await s.jobQueue.get(retried[0]!.id))!;
    expect(((await rejoinAfterLipSync({ job: draftSync, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 }))!.payload as { quality: string }).quality).toBe("draft");
    const finalCut = (await rejoinAfterLipSync({ job: hdSync, queue: s.jobQueue, repository: s.repository, hash: nodeSha256 }))!;
    expect(finalCut.payload as { quality: string; clips: StitchFrozenClip[] }).toMatchObject({ quality: "final", clips: [{ assetId: syncedHd }] });
    // While Riff syncs new HD clips, the final cut waits for them.
    expect(await enqueueFinalStitch({ ownerId: "local", groupId: "formats", projectId: project.id, queue: s.jobQueue, repository: s.repository, hash: nodeSha256, resync: async () => true })).toBeNull();
    s.db.close();
  }, 30_000);

  it("upkeep never starts lip sync: an HD clip that needs syncing again waits for the person, and the final cut waits with it", async () => {
    const { s, opts, media, withCast, speak, finish } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya talks to camera" });
    await withCast(shot.projectId, [person("cast_maya", "Maya")]);
    await speak(shot.id, [{ who: "Maya", line: "Hello there." }]);
    let project = (await s.repository.getProject(shot.projectId))!;
    await enqueuePlannerVoices({ ...opts, project, consent: true });
    await finish("edit", { assetId: await media("ast_V", "audio", 1), kind: "audio", durationMs: 1000, model: "fake", op: "speech" });
    const draft = await media("ast_DRAFT", "video", 4);
    await s.repository.saveGeneration({ id: "gen_d", ownerId: "local", kind: "video", prompt: "x", model: "fake", params: { quality: "draft" }, references: [], jobId: null, outputAssetId: draft, seed: null, createdAt: NOW });
    await s.repository.updateShot(shot.id, { latestGenerationId: "gen_d" } as never);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "formats", payload: { projectId: shot.projectId, shotId: shot.id, quality: "draft" } as never, idempotencyKey: "draft-test", timeoutMs: 1000, maxAttempts: 1 });
    await finish("video", { assetId: draft, generationId: "gen_d" });
    // Nothing chosen yet: upkeep has nothing to hold back.
    expect(await lipSyncWouldRun({ ownerId: "local", projectId: project.id, queue: s.jobQueue, repository: s.repository })).toBe(false);
    await enqueuePlannerLipSync({ ...opts, project, consent: true });
    await finish("edit", { assetId: await media("ast_SYNC_D", "video", 4), kind: "video", durationMs: 4000, model: "fake", op: "lipsync", audioStartMs: LINE_BREATH_MS });
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "formats", payload: { projectId: shot.projectId, shotId: shot.id, quality: "final" } as never, idempotencyKey: "hd-test", timeoutMs: 1000, maxAttempts: 1 });
    await finish("video", { assetId: await media("ast_HD", "video", 4) });
    project = (await s.repository.getProject(shot.projectId))!;
    const edits = async () => (await s.jobQueue.list({ ownerId: "local", kind: ["edit"] }, { limit: 50 })).items.length;
    const before = await edits();
    // The new HD clip needs syncing again: upkeep sees that, starts nothing, and the final cut waits for the person.
    expect(await lipSyncWouldRun({ ownerId: "local", projectId: project.id, queue: s.jobQueue, repository: s.repository })).toBe(true);
    const upkeep = async ({ ownerId, projectId }: { ownerId: string; projectId: string }) => lipSyncWouldRun({ ownerId, projectId, queue: s.jobQueue, repository: s.repository });
    expect(await enqueueFinalStitch({ ownerId: "local", groupId: "formats", projectId: project.id, queue: s.jobQueue, repository: s.repository, hash: nodeSha256, resync: upkeep })).toBeNull();
    expect(await edits()).toBe(before);
    s.db.close();
  }, 30_000);

  it("a lip sync that came back shorter than its clip does not count: the cut keeps the whole clip and the shot is offered again", async () => {
    const { s, opts, media, withCast, speak, finish } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya talks to camera" });
    await withCast(shot.projectId, [person("cast_maya", "Maya")]);
    await speak(shot.id, [{ who: "Maya", line: "Hello there." }]);
    const project = (await s.repository.getProject(shot.projectId))!;
    await enqueuePlannerVoices({ ...opts, project, consent: true });
    const voice = await media("ast_V", "audio", 1);
    await finish("edit", { assetId: voice, kind: "audio", durationMs: 3750, model: "fake", op: "speech" });
    const draft = await media("ast_DRAFT", "video", 6);
    await s.repository.saveGeneration({ id: "gen_d", ownerId: "local", kind: "video", prompt: "x", model: "fake", params: { quality: "draft" }, references: [], jobId: null, outputAssetId: draft, seed: null, createdAt: NOW });
    await s.repository.updateShot(shot.id, { latestGenerationId: "gen_d" } as never);
    await s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "formats", payload: { projectId: shot.projectId, shotId: shot.id, quality: "draft" } as never, idempotencyKey: "draft-test", timeoutMs: 1000, maxAttempts: 1 });
    await finish("video", { assetId: draft, generationId: "gen_d" });
    await enqueuePlannerLipSync({ ...opts, project, consent: true });
    // A 6 s clip came back as long as its 3.75 s line.
    const short = await media("ast_SHORT", "video", 3.75);
    await finish("edit", { assetId: short, kind: "video", durationMs: 3750, model: "fake", op: "lipsync" });
    const shots = [(await s.repository.getShot(shot.id))!];
    const status = await lipSyncStatus({ ownerId: "local", project, shots, queue: s.jobQueue });
    expect(status.missing.map((row) => [row.clipAssetId, row.again, row.tried])).toEqual([[draft, true, true]]);
    const kept = await lipSyncedClips({ ownerId: "local", projectId: project.id, queue: s.jobQueue, clips: [{ shotId: shot.id, assetId: draft, inMs: 0, outMs: null }] });
    expect(kept.clips[0]!.assetId).toBe(draft);
    // Riff never redoes it on its own; the person's request makes it afresh.
    await expect(enqueuePlannerLipSync({ ...opts, project, consent: true, auto: true })).rejects.toThrow("No talking shot needs lip sync.");
    const redo = await enqueuePlannerLipSync({ ...opts, project, consent: true });
    expect(redo.map((job) => job.status)).toEqual(["queued"]);
    s.db.close();
  }, 30_000);

  it("music goes quiet while anyone speaks: voices drive a sidechain on the bed", () => {
    expect(duckUnderVoices(["vx1", "vx2"], ["bd3"])).toEqual([
      "[vx1][vx2]amix=inputs=2:normalize=0:duration=longest[vxall]",
      "[bd3]anull[bdall]",
      "[vxall]asplit=2[amvoice][vxkey]",
      "[bdall][vxkey]sidechaincompress=threshold=0.03:ratio=8:attack=20:release=400[ambed]",
    ]);
    expect(duckUnderVoices(["vx1"], [])).toEqual(["[vx1]anull[amvoice]"]);
    expect(duckUnderVoices([], ["bd2"])).toEqual(["[bd2]anull[ambed]"]);
  });
});

describe("ambience and effects in the Planner cut", () => {
  it("silent clips get their own sound line and one bed for their place, mixed under the voices; clips with their own sound get none", async () => {
    const { s, opts, media } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Rain on the harbour" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "Maya laughs" });
    const projectId = first.projectId;
    // Shot 1 has a sound line and is set at the harbour, which has its own sound.
    await s.repository.updateShot(first.id, { spec: { ...first.spec, setting: "Harbour at dusk", sound: { sfx: ["rain on glass"] } } } as never);
    const before = (await s.repository.getProject(projectId))!;
    const memory = before.world.memory ?? parseWorld(before.world).memory!;
    await s.repository.saveProject({ ...before, world: { ...before.world, memory: { ...memory, places: [{ name: "Harbour", dressing: "boats", time: "dusk", weather: "rain", sound: "gulls and rigging" }] } } });
    // Shot 1's clip was made silent; shot 2's with the model's own sound.
    for (const [shot, own, asset] of [[first, false, "ast_C1"], [second, true, "ast_C2"]] as const) {
      await media(asset, "video", 4);
      const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { shotId: shot.id, projectId, generateAudio: own, quality: "draft" } });
      const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
      await s.jobQueue.complete(claimed.id, claimed.claimToken, { generationId: `gen_${shot.id}`, assetId: asset });
      expect(job.id).toBe(claimed.id);
      await s.repository.updateShot(shot.id, { latestGenerationId: `gen_${shot.id}` });
    }
    const shots = [(await s.repository.getShot(first.id))!, (await s.repository.getShot(second.id))!];
    // On unless turned off: the shot's own sound line, and one bed for the place.
    const on = await effectsStatus({ ownerId: "local", project: (await s.repository.getProject(projectId))!, shots, queue: s.jobQueue });
    expect(on.missing.map((row) => [row.shotId, row.text, row.place ?? null])).toEqual([[first.id, "rain on glass", null], [first.id, "gulls and rigging", "Harbour"]]);
    // Turned off: nothing is offered, and nothing can be made.
    await setPlannerSound({ ownerId: "local", projectId, sound: { talking: "voice", music: null, narratorVoiceId: "", effects: false }, repository: s.repository });
    expect((await effectsStatus({ ownerId: "local", project: (await s.repository.getProject(projectId))!, shots, queue: s.jobQueue })).lines).toBe(0);
    await expect(enqueuePlannerEffects({ ...opts, project: (await s.repository.getProject(projectId))!, consent: true })).rejects.toThrow("Ambience and effects are off for this short.");
    await setPlannerSound({ ownerId: "local", projectId, sound: { talking: "voice", music: null, narratorVoiceId: "", effects: true }, repository: s.repository });
    const project = (await s.repository.getProject(projectId))!;
    const made = await enqueuePlannerEffects({ ...opts, project, consent: true });
    // Each is sent with its own words and its own length: the shot's 4 s, and the place's shots together.
    expect(made.map((job) => job.payload)).toMatchObject([
      { op: "sfx", assetId: "ast_C1", prompt: "rain on glass", durationSec: 4, planner: { use: "effects", shotId: first.id, line: 0 } },
      { op: "sfx", assetId: "ast_C1", prompt: "gulls and rigging", durationSec: 4, planner: { use: "effects", shotId: first.id, line: 1 } },
    ]);
    // Each job gets its own sound back, whichever the worker takes first.
    await media("ast_FX", "audio", 4); await media("ast_BED", "audio", 2);
    for (let i = 0; i < 2; i++) {
      const claimed = (await s.jobQueue.claim({ kinds: ["edit"] }))!;
      const own = (claimed.payload as EditPayload).prompt === "rain on glass";
      await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: own ? "ast_FX" : "ast_BED", kind: "audio", durationMs: own ? 4000 : 2000, model: "fake", op: "sfx" } as never);
    }
    expect((await effectsStatus({ ownerId: "local", project, shots, queue: s.jobQueue })).missing).toEqual([]);
    const clips: StitchFrozenClip[] = [{ shotId: first.id, assetId: "ast_C1", inMs: 500, outMs: 3500 }, { shotId: second.id, assetId: "ast_C2", inMs: 0, outMs: null }];
    const tracks = await plannerTracks({ ownerId: "local", project, clips, queue: s.jobQueue, repository: s.repository });
    // The place's bed runs under its shot for the whole 3 s, round again when its 2 s run out; the shot's own sound sits
    // on its kept part. The clip with its own sound gets neither.
    expect(tracks.map((row) => [row.id, row.assetId, row.startMs, row.trimInMs, row.trimOutMs, row.duck, row.volume])).toEqual([
      [`ambience-${first.id}-0`, "ast_BED", 0, 0, 2000, true, EFFECTS_VOLUME],
      [`ambience-${first.id}-1`, "ast_BED", 2000, 0, 1000, true, EFFECTS_VOLUME],
      [`effects-${first.id}`, "ast_FX", 0, 500, 3500, true, EFFECTS_VOLUME],
    ]);
    s.db.close();
  }, 30_000);
});

describe("speech follows the model's own schema", () => {
  it("a model that lists a sound field makes clips with sound and no voice track; one that lists none gets the voice track", async () => {
    // Told apart by what each schema lists, not by family. A model with no such field is covered in planner-voices.test.ts.
    for (const [video, speaks] of [["replicate:google/veo-3.1", true], ["fal:alibaba/wan-3.0/reference-to-video", true]] as const) {
      const { s, opts, speak } = setup();
      s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: video });
      const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya talks to camera" });
      await speak(shot.id, [{ who: "Maya", line: "Never going back." }]);
      await setPlannerSound({ ownerId: "local", projectId: shot.projectId, sound: { talking: "model", music: null, narratorVoiceId: "" }, repository: s.repository });
      const job = await enqueueShotOne({ ...opts, gates: s.gates, projectId: shot.projectId, storage: s.getStorage(), dataDir: s.dataDir });
      expect((job.payload as { generateAudio: boolean }).generateAudio, video).toBe(speaks);
      const project = (await s.repository.getProject(shot.projectId))!;
      expect(project.world.sound?.modelSpeech, video).toBe(speaks ? "native" : "voice-track");
      const status = await voiceStatus({ ownerId: "local", project, shots: [(await s.repository.getShot(shot.id))!], queue: s.jobQueue });
      expect(status.lines, video).toBe(speaks ? 0 : 1);
      s.db.close();
    }
  }, 60_000);
});

describe("end pictures", () => {
  it("are not made by themselves where the camera travels, and one asked for there is drawn from where it ends", async () => {
    const { s, opts, media } = setup();
    const start = await media("ast_GALLERY", "image");
    const leap = "Elena leaps from the gallery. Ends with: Elena glides camera-right, the lighthouse receding behind her.";
    const make = async (cameraPresetId: string | null, motion: string) => {
      const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: leap });
      await s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: start, cameraPresetId, spec: { ...(shot.spec ?? {}), camera: { motion } } as never });
      return (await s.repository.getShot(shot.id))!;
    };
    const travels = [await make("pan-right", "pan right over 4 seconds, following Elena"), await make("push-in", "gentle push in"), await make(null, "tilt down over 4 seconds")];
    const stays = [await make("static", "static"), await make("handheld-subtle", "subtle handheld hold"), await make(null, "")];
    expect(endPicturesDue([...travels, ...stays]).map((row) => row.id)).toEqual(stays.map((row) => row.id));
    const prompt = async (id: string) => ((await enqueueEndPicture({ ...opts, shotId: id })).payload as { prompt: string }).prompt;
    expect(await prompt(travels[0]!.id)).toMatch(/seen from where the camera has come to by then \(pan right over 4 seconds, following Elena\)/);
    expect(await prompt(travels[0]!.id)).not.toContain("the camera exactly as in the picture");
    expect(await prompt(stays[0]!.id)).toContain("the camera exactly as in the picture");
    s.db.close();
  }, 60_000);
  it("are made from the start picture for a shot that lands on a pose, and become the picture it ends on", async () => {
    const { s, opts, media, runImage } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya turns to the window. Ends with: Maya facing the window, hand on the glass." });
    expect(endStateOf(shot)).toBe("Maya facing the window, hand on the glass");
    expect(endPicturesDue([shot])).toEqual([]);
    await expect(enqueueEndPicture({ ...opts, shotId: shot.id })).rejects.toThrow("Make the shot's picture first.");
    const start = await media("ast_START", "image");
    await s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: start });
    const ready = (await s.repository.getShot(shot.id))!;
    expect(endPicturesDue([ready]).map((row) => row.id)).toEqual([shot.id]);
    const job = await enqueueEndPicture({ ...opts, shotId: shot.id });
    expect(job.payload).toMatchObject({ useAs: "edit", shotPicture: "end", references: [{ source: { type: "asset", id: start } }] });
    expect((job.payload as { prompt: string }).prompt).toContain("Maya facing the window, hand on the glass");
    await runImage();
    const after = (await s.repository.getShot(shot.id))!;
    expect(after.endImageAssetId).toBeTruthy();
    expect(after.startImageAssetId).toBe(start);
    s.db.close();
  }, 30_000);

  it("the end of a shot people come into is sent their own pictures: the start picture has nobody to copy them from", async () => {
    const { s, opts, media, withCast } = setup();
    // Shot 1: an empty hull at the start, all three on it at the end.
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Three figures drop onto the hull from an airship. Opens with: The hull at night, the airship above. Ends with: The three stand on the hull in a line, Marella facing the others." });
    const sheets = { Marella: await media("ast_MARELLA", "image"), Grim: await media("ast_GRIM", "image"), Volt: await media("ast_VOLT", "image") };
    const use = (name: keyof typeof sheets) => ({ source: { type: "asset" as const, id: sheets[name] }, role: "identity" as const, strength: 1, character: name });
    const names = ["Marella", "Grim", "Volt"] as const;
    await withCast(shot.projectId, names.map((name) => person(`cast_${name}`, name, { references: [use(name)] })));
    const start = await media("ast_EMPTYHULL", "image");
    const subjects = (enters: boolean) => names.map((name) => ({ castId: `cast_${name}`, label: name, action: "", ...(enters ? { enters: true } : {}) }));
    await s.repository.updateShot(shot.id, { startFrom: "image", startImageAssetId: start, references: names.map(use) as never, spec: { ...shot.spec, subjects: subjects(true) } as never });
    const end = (await enqueueEndPicture({ ...opts, shotId: shot.id })).payload as ImagePayload & { ruleLines?: string[] };
    // The start picture for the place, and each arriving person's own picture.
    expect(end.references.map((ref) => `${ref.role}:${ref.source.id}`).sort()).toEqual([`identity:${sheets.Grim}`, `identity:${sheets.Marella}`, `identity:${sheets.Volt}`, `scene:${start}`].sort());
    expect(end.prompt).toContain("The three stand on the hull in a line");
    expect(end.prompt).toMatch(/By the end .* have come into frame: draw each exactly as in their attached picture, once and whole\./);
    // Everyone the shot lists is there by its end, so they are counted: the rule says three and the check asks for three.
    expect((end.ruleLines ?? [])[0]).toContain("Exactly 3 people are in this picture");
    expect((end as unknown as { check: { people: number | null } }).check.people).toBe(3);
    expect(end.ruleLines ?? []).toContain(PEOPLE_APART_LINE);
    // The start picture is the frame to keep, not only the place.
    expect(end.prompt).toContain("this shot's own first frame: keep its camera position, framing and distance exactly");
    // A shot whose people are in frame from the start is made as before: from its start picture, with the picture of
    // anyone its ending names (Marella), and no word of arrivals. The two it does not name were left out, which is what
    // an arriving shot could not afford.
    await s.repository.updateShot(shot.id, { spec: { ...shot.spec, subjects: subjects(false) } as never });
    const plain = (await enqueueEndPicture({ ...opts, shotId: shot.id })).payload as ImagePayload;
    expect(plain.references.map((ref) => `${ref.role}:${ref.source.id}`).sort()).toEqual([`identity:${sheets.Marella}`, `scene:${start}`].sort());
    expect(plain.prompt).not.toContain("come into frame");
    s.db.close();
  }, 30_000);

  it("Make the missing pictures makes end pictures unless they are turned off, for a model that takes a last frame; never for a blocked shot", async () => {
    const { s, opts, media } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Sam sits. Ends with: Sam seated at the table." });
    const blocked = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: shot.projectId, prompt: "Sam stands. Ends with: Sam standing." });
    for (const row of [shot, blocked]) await s.repository.updateShot(row.id, { startFrom: "image", startImageAssetId: await media(`ast_S_${row.index}`, "image"), cut: "hard" });
    await s.repository.updateShot(blocked.id, { spec: { ...blocked.spec, blocking: "manual" } } as never);
    // Turned off where their price is shown: none is made, and the choice is saved.
    await setEndPictures({ ownerId: "local", projectId: shot.projectId, on: false, repository: s.repository });
    expect((await s.repository.getProject(shot.projectId))!.world.endPictures).toBe(false);
    await expect(enqueueMissingPictures({ ...opts, projectId: shot.projectId, endsTakeLastFrame: true })).rejects.toThrow("Every hard cut has a picture.");
    // On is the default: nothing is saved for it.
    await setEndPictures({ ownerId: "local", projectId: shot.projectId, on: true, repository: s.repository });
    expect((await s.repository.getProject(shot.projectId))!.world.endPictures).toBeUndefined();
    await expect(enqueueMissingPictures({ ...opts, projectId: shot.projectId, endsTakeLastFrame: false })).rejects.toThrow("Every hard cut has a picture.");
    const jobs = await enqueueMissingPictures({ ...opts, projectId: shot.projectId, endsTakeLastFrame: true });
    expect(jobs.map((job) => (job.payload as { shotId: string; shotPicture: string })).map((p) => [p.shotId, p.shotPicture])).toEqual([[shot.id, "end"]]);
    await expect(enqueueEndPicture({ ...opts, shotId: blocked.id })).rejects.toThrow("A blocked shot ends where its layout ends.");
    s.db.close();
  }, 30_000);
});

describe("sound across the cut", () => {
  async function cut(split: boolean, firstLineMs: number | null) {
    const { s, opts, media, withCast, speak } = setup();
    const first = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "Maya waits" });
    const second = await addPlannerShot({ ownerId: "local", repository: s.repository, projectId: first.projectId, prompt: "Maya answers" });
    await withCast(first.projectId, [person("cast_maya", "Maya"), person("cast_sam", "Sam")]);
    if (firstLineMs !== null) await speak(first.id, [{ who: "Sam", line: "Ready?" }]);
    await speak(second.id, [{ who: "Maya", line: "Never going back." }]);
    await setPlannerSound({ ownerId: "local", projectId: first.projectId, sound: { talking: "voice", music: null, narratorVoiceId: "", ...(split ? { splitEdits: true } : {}) }, repository: s.repository });
    const project = (await s.repository.getProject(first.projectId))!;
    const jobs = await enqueuePlannerVoices({ ...opts, project, consent: true });
    // Jobs are claimed in no fixed order, so each line's length is taken from the job actually claimed.
    for (let i = 0; i < jobs.length; i += 1) {
      const claimed = (await s.jobQueue.claim({ kinds: ["edit"] }))!;
      const durationMs = (claimed.payload as EditPayload).planner!.shotId === first.id ? firstLineMs! : 2000;
      await s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: await media(`ast_V_${claimed.id}`, "audio", durationMs / 1000), kind: "audio", durationMs, model: "fake", op: "speech" } as never);
    }
    const clips: StitchFrozenClip[] = [{ shotId: first.id, assetId: await media("ast_K1", "video", 5), inMs: 0, outMs: null }, { shotId: second.id, assetId: await media("ast_K2", "video", 4), inMs: 0, outMs: null }];
    const tracks = await plannerTracks({ ownerId: "local", project, clips, queue: s.jobQueue, repository: s.repository });
    s.db.close();
    return tracks.find((row) => row.id === `voice-${second.id}-0`)!.startMs;
  }

  it("always starts a shot's first line just before its cut, never over the line before it", async () => {
    // It is how a cut is made, not a choice: a project saved without the old switch gets it too.
    expect(await cut(false, null)).toBe(5000 - SPLIT_LEAD_MS);
    expect(await cut(true, null)).toBe(5000 - SPLIT_LEAD_MS);
    // The shot before speaks for 4.8 s of its 5 (centred, so until 4.9 s): the next line waits for it to finish, with a gap.
    expect(await cut(true, 4800)).toBe(5050);
  }, 60_000);
});

describe("approve the film before spending", () => {
  it("with the gate on, pictures and drafts wait for the film as it is now to be approved; a change needs a new approval", async () => {
    const { s, opts } = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: "A boat on the water" });
    const run = { ...opts, gates: s.gates, projectId: shot.projectId, storage: s.getStorage(), dataDir: s.dataDir };
    await setApproveFilm({ ownerId: "local", projectId: shot.projectId, on: true, repository: s.repository });
    await expect(enqueueShotOne(run)).rejects.toThrow("Watch the film and approve it first.");
    await expect(enqueueMissingPictures({ ...opts, projectId: shot.projectId })).rejects.toThrow("Watch the film and approve it first.");
    await approvePlannerFilm({ ownerId: "local", projectId: shot.projectId, repository: s.repository });
    await s.repository.updateShot(shot.id, { prompt: "A red boat on the water" });
    await expect(enqueueShotOne(run)).rejects.toThrow("Watch the film and approve it first.");
    await approvePlannerFilm({ ownerId: "local", projectId: shot.projectId, repository: s.repository });
    expect((await enqueueShotOne(run)).kind).toBe("video");
    // Off (the default), nothing waits.
    const other = setup();
    const free = await addPlannerShot({ ownerId: "local", repository: other.s.repository, prompt: "A boat" });
    expect((await enqueueShotOne({ ...other.opts, gates: other.s.gates, projectId: free.projectId, storage: other.s.getStorage(), dataDir: other.s.dataDir })).kind).toBe("video");
    s.db.close(); other.s.db.close();
  }, 60_000);
});
