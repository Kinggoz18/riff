import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { angleWords, LINE_BREATH_MS, modelSpeech, parseRolePick, parseWorld, picksForTier, PLATFORM_LOUDNESS_LUFS, ROOM_TONE_LEVEL, ROOM_TONE_UNDER_SOUND, voicedSeconds, type CastItem, type EditPayload, type ProviderClient, type StitchFrozenClip } from "@riff/core";
import { createFakeProvider, fakeStillBytes } from "@riff/core/testing";
import { openLocal } from "../runtime.js";
import { nodeSha256 } from "../hash.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { addPlannerShot } from "./shot-authoring.js";
import { SPLIT_LEAD_MS, enqueuePlannerMusic, MADE_MUSIC_VOLUME, musicStatus, ensureProjectVoices, enqueuePlannerLipSync, enqueuePlannerVoices, fitShotsToVoices, forgetSpeechChoices, plannerMix, plannerTracks, projectVoicePace, readSpeechChoices, voiceLines, voiceStatus, withPlannerText, talksToCamera } from "./planner-sound.js";
import { setPlannerSound } from "./plan-api.js";
import { enqueueStitchJob } from "./stitch-api.js";
import { forgetRoutes, refreshShotRoutes } from "./shot-route.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); forgetSpeechChoices(); forgetRoutes(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const NOW = "2026-11-12T00:00:00.000Z";
const person = (id: string, name: string, extra: Partial<CastItem> = {}): CastItem => ({ id, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...extra });

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-voices-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.secrets.set("fal", Buffer.from("fake-token")); s.secrets.set("replicate", Buffer.from("fake-token"));
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false);
  const opts = { ownerId: "local", groupId: "voices", queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: nodeSha256 };
  async function media(id: string, kind: "audio" | "video", durationSec: number) {
    const bytes = fakeStillBytes(); const key = `assets/local/${id.toLowerCase()}/original`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: kind === "audio" ? "audio/mpeg" : "video/mp4" });
    await s.repository.saveAsset({ id, ownerId: "local", kind, source: "upload", storageKey: key, contentType: kind === "audio" ? "audio/mpeg" : "video/mp4", bytes: bytes.length, width: kind === "audio" ? null : 64, height: kind === "audio" ? null : 64, durationSec, posterKey: null, createdAt: NOW });
    return id;
  }
  async function withCast(projectId: string, cast: CastItem[], extra: Record<string, unknown> = {}) {
    const project = (await s.repository.getProject(projectId))!;
    const memory = project.world.memory ?? parseWorld(project.world).memory!;
    await s.repository.saveProject({ ...project, world: { ...project.world, ...extra, memory: { ...memory, revision: memory.revision + 1, cast } } });
  }
  async function speak(shotId: string, dialogue: Array<{ who: string; line: string; delivery?: string }>) {
    const shot = (await s.repository.getShot(shotId))!;
    await s.repository.updateShot(shot.id, { ...shot, spec: { ...shot.spec, sound: { dialogue } } } as never);
  }
  async function finish(result: unknown) {
    const claimed = (await s.jobQueue.claim({ kinds: ["edit"] }))!;
    await s.jobQueue.complete(claimed.id, claimed.claimToken, result as never);
    return claimed;
  }
  const project = async (id: string) => (await s.repository.getProject(id))!;
  const shotsOf = async (id: string) => (await s.repository.listShots(id, { limit: 50 })).items;
  return { s, opts, media, withCast, speak, finish, project, shotsOf };
}

/** Three coworkers and a narrator, as in a pasted scene: nobody has a voice yet. */
async function office(t: ReturnType<typeof setup>) {
  const a = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "Maya at her desk" });
  const b = await addPlannerShot({ ownerId: "local", repository: t.s.repository, projectId: a.projectId, prompt: "Dan leans in" });
  const c = await addPlannerShot({ ownerId: "local", repository: t.s.repository, projectId: a.projectId, prompt: "Priya looks up" });
  const d = await addPlannerShot({ ownerId: "local", repository: t.s.repository, projectId: a.projectId, prompt: "The office, wide" });
  await t.withCast(a.projectId, [person("cast_maya", "Maya", { description: "a young woman in a yellow cardigan", voice: "quick and bright" }), person("cast_dan", "Dan", { description: "a man in his forties with a beard" }), person("cast_priya", "Priya", { description: "an older woman with grey hair" })]);
  await t.speak(a.id, [{ who: "Maya", line: "Did you move my stapler?", delivery: "sharp, quick" }]);
  await t.speak(b.id, [{ who: "Dan", line: "It was like that when I got here." }]);
  await t.speak(c.id, [{ who: "Priya", line: "Nobody touch anything." }]);
  await t.speak(d.id, [{ who: "Narrator", line: "It was not like that when he got there." }]);
  return { projectId: a.projectId, ids: [a.id, b.id, c.id, d.id] };
}

describe("every speaker has a voice, and no two share one", () => {
  it("lists the voices of the speech model picked for a voiceover, not the default one's", async () => {
    const t = setup();
    const deps = { settings: t.s.settings, secrets: t.s.secrets };
    const [standing, other] = [await readSpeechChoices(deps), await readSpeechChoices({ ...deps, model: { provider: "fal", id: "fal-ai/elevenlabs/tts/turbo-v2.5" } })];
    // The other model was read (it takes a voice by name) and lists none of its own here: the default one's names are not offered for it.
    expect(other).toMatchObject({ takesVoice: true, typed: true });
    const names = new Set(standing.voices.map((row) => row.id));
    expect(names.size).toBeGreaterThan(3);
    expect(other.voices.filter((row) => names.has(row.id))).toEqual([]);
    expect(await readSpeechChoices(deps)).toEqual(standing);
    t.s.db.close();
  }, 30_000);

  it("chooses a voice for each speaker and the narrator from what the speech model offers, and keeps them on the project", async () => {
    const t = setup();
    const { projectId } = await office(t);
    const offered = await readSpeechChoices({ settings: t.s.settings, secrets: t.s.secrets });
    expect(offered.voices.length).toBeGreaterThan(3);
    const first = await ensureProjectVoices({ project: await t.project(projectId), shots: await t.shotsOf(projectId), repository: t.s.repository, settings: t.s.settings, secrets: t.s.secrets });
    expect(first).toMatchObject({ shared: [], unset: [] });
    const saved = await t.project(projectId);
    const voices = [...saved.world.memory!.cast.map((item) => item.voiceId), saved.world.sound?.narratorVoiceId];
    expect(voices.every(Boolean)).toBe(true);
    expect(new Set(voices).size).toBe(4);
    for (const id of voices) expect(offered.voices.map((row) => row.id)).toContain(id);
    expect(saved.world.memory!.cast.every((item) => item.voiceBy === "plan")).toBe(true);
    // Asked again, nothing changes.
    const again = await ensureProjectVoices({ project: saved, shots: await t.shotsOf(projectId), repository: t.s.repository, settings: t.s.settings, secrets: t.s.secrets });
    expect(again.project.world.memory!.revision).toBe(saved.world.memory!.revision);
    t.s.db.close();
  }, 30_000);

  it("never replaces a voice the person chose, and says who has none", async () => {
    const t = setup();
    const { projectId, ids } = await office(t);
    const before = await t.project(projectId);
    await t.s.repository.saveProject({ ...before, world: { ...before.world, memory: { ...before.world.memory!, cast: before.world.memory!.cast.map((item) => (item.id === "cast_dan" ? { ...item, voiceId: "My_Own_Voice" } : item)) } } });
    // Someone speaks who is not in the cast: there is nowhere to keep a voice for them, so they are named.
    await t.speak(ids[1]!, [{ who: "Dan", line: "It was like that." }, { who: "Courier", line: "Sign here." }]);
    const out = await ensureProjectVoices({ project: await t.project(projectId), shots: await t.shotsOf(projectId), repository: t.s.repository, settings: t.s.settings, secrets: t.s.secrets });
    expect(out.project.world.memory!.cast.find((item) => item.id === "cast_dan")).toMatchObject({ voiceId: "My_Own_Voice" });
    expect(out.project.world.memory!.cast.find((item) => item.id === "cast_dan")!.voiceBy).toBeUndefined();
    expect(out.unset).toEqual(["Courier"]);
    const status = await voiceStatus({ ownerId: "local", project: out.project, shots: await t.shotsOf(projectId), queue: t.s.jobQueue });
    expect(status.defaults).toBe(1);
    t.s.db.close();
  }, 30_000);

  it("making the voices sends every line with its speaker's voice, how it is said, how they sound and the line before", async () => {
    const t = setup();
    const { projectId } = await office(t);
    const jobs = await enqueuePlannerVoices({ ...t.opts, project: await t.project(projectId), consent: true });
    const sent = jobs.map((job) => job.payload as EditPayload);
    expect(sent).toHaveLength(4);
    expect(sent.every((row) => row.voiceId)).toBe(true);
    expect(new Set(sent.map((row) => row.voiceId)).size).toBe(4);
    expect(sent[0]).toMatchObject({ text: "Did you move my stapler?", delivery: "sharp, quick", voiceNote: "quick and bright" });
    expect(sent[0]!.before).toBeUndefined();
    expect(sent[1]!.before).toBe("Did you move my stapler?");
    const saved = await t.project(projectId);
    expect((await voiceStatus({ ownerId: "local", project: saved, shots: await t.shotsOf(projectId), queue: t.s.jobQueue })).defaults).toBe(0);
    t.s.db.close();
  }, 30_000);

  it("a line whose delivery changed needs a new voice; one that did not keeps the voice it has", async () => {
    const t = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "Maya talks" });
    await t.withCast(shot.projectId, [person("cast_maya", "Maya", { voiceId: "Voice_Maya" })]);
    await t.speak(shot.id, [{ who: "Maya", line: "Still cold.", delivery: "amused" }]);
    await enqueuePlannerVoices({ ...t.opts, project: await t.project(shot.projectId), consent: true });
    await t.finish({ assetId: await t.media("ast_V1", "audio", 1.2), kind: "audio", durationMs: 1200, model: "fake", op: "speech" });
    const status = async () => voiceStatus({ ownerId: "local", project: await t.project(shot.projectId), shots: await t.shotsOf(shot.projectId), queue: t.s.jobQueue });
    expect((await status()).missing).toHaveLength(0);
    await t.speak(shot.id, [{ who: "Maya", line: "Still cold.", delivery: "flat, tired" }]);
    expect((await status()).missing).toHaveLength(1);
    t.s.db.close();
  }, 30_000);
});

describe("length follows the voice, for a clip made after it", () => {
  async function talking(t: ReturnType<typeof setup>, extra: Record<string, unknown> = {}) {
    const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "Maya talks to camera" });
    await t.s.repository.updateShot(shot.id, { durationSec: 6 } as never);
    await t.withCast(shot.projectId, [person("cast_maya", "Maya", { voiceId: "Voice_Maya" })], extra);
    await t.speak(shot.id, [{ who: "Maya", line: "Okay so I filled this at nine and it is still cold." }]);
    await enqueuePlannerVoices({ ...t.opts, project: await t.project(shot.projectId), consent: true });
    await t.finish({ assetId: await t.media("ast_V", "audio", 3.75), kind: "audio", durationMs: 3750, model: "fake", op: "speech" });
    return shot;
  }
  const fit = async (t: ReturnType<typeof setup>, projectId: string) => fitShotsToVoices({ ownerId: "local", project: await t.project(projectId), shots: await t.shotsOf(projectId), queue: t.s.jobQueue, repository: t.s.repository });

  it("a talking shot with its voice and no clip is as long as the voice plus a breath either side", async () => {
    const t = setup();
    const shot = await talking(t);
    const [fitted] = await fit(t, shot.projectId);
    expect(fitted!.durationSec).toBe(voicedSeconds([3750]));
    expect(fitted!.durationSec).toBe(5);
    // The clip is made at 5 s; the cut keeps the 3.75 s of speech and a breath either side, and trims the rest.
    expect(fitted!.trimOutMs).toBe(3750 + 2 * LINE_BREATH_MS);
    // Asked again, nothing changes.
    expect((await fit(t, shot.projectId))[0]).toMatchObject({ durationSec: 5, trimOutMs: 3750 + 2 * LINE_BREATH_MS });
    // The measured pace is kept for the next plan: 12 words in 3.75 s.
    expect(await projectVoicePace({ ownerId: "local", project: await t.project(shot.projectId), queue: t.s.jobQueue, repository: t.s.repository })).toBe(3.2);
    t.s.db.close();
  }, 30_000);

  it("a clip already made keeps its planned length, and is synced with the voice a breath in", async () => {
    const t = setup();
    const shot = await talking(t);
    const draft = await t.media("ast_DRAFT", "video", 6);
    await t.s.repository.saveGeneration({ id: "gen_d", ownerId: "local", kind: "video", prompt: "x", model: "fake", params: { quality: "draft" }, references: [], jobId: null, outputAssetId: draft, seed: null, createdAt: NOW });
    await t.s.repository.updateShot(shot.id, { latestGenerationId: "gen_d" } as never);
    await t.s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "voices", payload: { projectId: shot.projectId, shotId: shot.id, quality: "draft" } as never, idempotencyKey: "draft-test", timeoutMs: 1000, maxAttempts: 1 });
    const claimed = (await t.s.jobQueue.claim({ kinds: ["video"] }))!;
    await t.s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: draft, generationId: "gen_d" } as never);
    expect((await fit(t, shot.projectId))[0]!.durationSec).toBe(6);
    const [sync] = await enqueuePlannerLipSync({ ...t.opts, project: await t.project(shot.projectId), consent: true });
    expect(sync!.payload).toMatchObject({ op: "lipsync", assetId: draft, audioStartMs: LINE_BREATH_MS, durationSec: 6 });
    t.s.db.close();
  }, 30_000);

  it("a pasted script keeps its timing, and so does a format cut to its track", async () => {
    const t = setup();
    const script = await talking(t, { script: { text: "INT. KITCHEN", scriptSec: 6, notes: {} } });
    expect((await fit(t, script.projectId))[0]!.durationSec).toBe(6);
    t.s.db.close();
    const u = setup();
    const video = await talking(u, { format: "music-video" });
    expect((await fit(u, video.projectId))[0]!.durationSec).toBe(6);
    u.s.db.close();
  }, 30_000);

  it("a shot with a narrator and an on-screen line counts both voices and the gap between them", async () => {
    const t = setup();
    const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "Maya holds the bottle" });
    await t.withCast(shot.projectId, [person("cast_maya", "Maya", { voiceId: "Voice_Maya" })]);
    await t.speak(shot.id, [{ who: "Narrator", line: "She had not expected this." }, { who: "Maya", line: "Huh." }]);
    await enqueuePlannerVoices({ ...t.opts, project: await t.project(shot.projectId), consent: true });
    expect(voiceLines(await t.shotsOf(shot.projectId), (await t.project(shot.projectId)).world.memory, (await t.project(shot.projectId)).world.sound?.narratorVoiceId ?? "")).toHaveLength(2);
    await t.finish({ assetId: await t.media("ast_N", "audio", 2), kind: "audio", durationMs: 2000, model: "fake", op: "speech" });
    // One voice still missing: the shot keeps its length until both exist.
    const planned = (await t.shotsOf(shot.projectId))[0]!.durationSec;
    expect((await fit(t, shot.projectId))[0]!.durationSec).toBe(planned);
    await t.finish({ assetId: await t.media("ast_M", "audio", 0.5), kind: "audio", durationMs: 500, model: "fake", op: "speech" });
    expect((await fit(t, shot.projectId))[0]!.durationSec).toBe(voicedSeconds([2000, 500]));
    t.s.db.close();
  }, 30_000);
});

describe("a scene cut inside its clip keeps its time and its lines their places", () => {
  /** Ines speaks in the third view of a fourteen second scene, and a narrator before and after her. */
  const ANGLES = [{ sec: 3, action: "They carry the chair", says: ["It was his chair."] }, { sec: 1.5, action: "Her hand slips" }, { sec: 4.5, action: "Ines stops", says: ["He'd say we're doing it wrong."] }, { sec: 3, action: "Paul nods" }, { sec: 2, action: "The chair goes down", says: ["It still is."] }];
  const LINES = [{ who: "Narrator", line: "It was his chair." }, { who: "Ines", line: "He'd say we're doing it wrong." }, { who: "Narrator", line: "It still is." }];
  async function scene(t: ReturnType<typeof setup>, dialogue: Array<{ who: string; line: string }>, voiceMs: number[], angles: Array<{ sec: number; action: string; says?: string[] }> = ANGLES) {
    const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "Ines and Paul carry a chair" });
    await t.withCast(shot.projectId, [person("cast_ines", "Ines", { voiceId: "Voice_Ines" })], { sound: { talking: "voice", music: null, narratorVoiceId: "Voice_N" } });
    const now = (await t.s.repository.getShot(shot.id))!;
    // Its words hold the list of its views, as a plan writes them: the list in the words is the one it is made and heard by.
    await t.s.repository.updateShot(shot.id, { ...now, prompt: `Ines and Paul carry a chair. Motion: ${angleWords(angles, dialogue)}`, durationSec: 14, spec: { ...now.spec, craft: "drama", angles, sound: { dialogue } } } as never);
    await enqueuePlannerVoices({ ...t.opts, project: await t.project(shot.projectId), consent: true });
    for (const [i, ms] of voiceMs.entries()) await t.finish({ assetId: await t.media(`ast_V${i}`, "audio", ms / 1000), kind: "audio", durationMs: ms, model: "fake", op: "speech" });
    return shot;
  }
  const fitted = async (t: ReturnType<typeof setup>, projectId: string) => (await fitShotsToVoices({ ownerId: "local", project: await t.project(projectId), shots: await t.shotsOf(projectId), queue: t.s.jobQueue, repository: t.s.repository }))[0]!;

  it("is not cut down to its speech, and is made longer only where the speech needs it", async () => {
    const t = setup();
    const shot = await scene(t, LINES, [1200, 2000, 900]);
    expect(await fitted(t, shot.projectId)).toMatchObject({ durationSec: 14, trimOutMs: null });
    t.s.db.close();
    const u = setup();
    const long = await scene(u, LINES, [6000, 7000, 4000]);
    expect(await fitted(u, long.projectId)).toMatchObject({ durationSec: voicedSeconds([6000, 7000, 4000]), trimOutMs: null });
    u.s.db.close();
  }, 30_000);

  it("lays each voice where its own view opens, a narrator's lines too, and leads none of them into the shot before", async () => {
    const t = setup();
    const shot = await scene(t, LINES, [1200, 2000, 900]), project = await t.project(shot.projectId);
    const clip = { shotId: shot.id, assetId: await t.media("ast_SCENE", "video", 14), inMs: 0, outMs: null, sourceDurationMs: 14_000 } as unknown as StitchFrozenClip;
    const at = async (clips: StitchFrozenClip[]) => (await plannerTracks({ ownerId: "local", project, clips, queue: t.s.jobQueue, repository: t.s.repository })).filter((row) => row.role === "voice").map((row) => row.startMs);
    expect(await at([clip])).toEqual([LINE_BREATH_MS, 4500, 12_000]);
    // Two seconds taken off its start move every voice with the picture.
    expect((await at([{ ...clip, inMs: 2000 } as StitchFrozenClip])).slice(1)).toEqual([2500, 10_000]);
    // The end cut off, as Riff does with a dead tail, moves none of them.
    expect(await at([{ ...clip, outMs: 13_000 } as StitchFrozenClip])).toEqual([LINE_BREATH_MS, 4500, 12_000]);
    // A clip whose lips were matched to one voice keeps that voice on them, also once its start is cut off.
    const synced = async (inMs: number) => (await plannerTracks({ ownerId: "local", project, clips: [{ ...clip, inMs } as StitchFrozenClip], placed: new Map([[shot.id, 4500]]), queue: t.s.jobQueue, repository: t.s.repository })).filter((row) => row.role === "voice")[0]!.startMs;
    expect([await synced(0), await synced(2000), await synced(6000)]).toEqual([4500, 2500, 0]);
    // After another clip its first line starts a moment before the cut, as always; a line deep in the scene stays there.
    const before = { shotId: "none", assetId: await t.media("ast_BEFORE", "video", 5), inMs: 0, outMs: null, sourceDurationMs: 5000 } as unknown as StitchFrozenClip;
    expect(await at([before, clip])).toEqual([5000 - SPLIT_LEAD_MS, 9500, 17_000]);
    t.s.db.close();
  }, 30_000);

  it("gives a line that comes back after a pause a take of its own, and one that runs on none", async () => {
    const twice = [{ who: "Ines", line: "It was his chair." }, { who: "Ines", line: "It still is." }];
    const voices = async (angles: Array<{ sec: number; action: string; says?: string[] }>, craft?: string) => {
      const t = setup(), shot = await scene(t, twice, [], angles);
      if (!craft) { const now = (await t.s.repository.getShot(shot.id))!, { craft: _craft, ...spec } = now.spec!; await t.s.repository.updateShot(shot.id, { ...now, spec } as never); }
      const project = await t.project(shot.projectId), lines = voiceLines(await t.shotsOf(shot.projectId), project.world.memory, "").map((row) => row.text);
      t.s.db.close(); return lines;
    };
    const apart = [{ sec: 3, action: "a", says: ["It was his chair."] }, { sec: 8, action: "b" }, { sec: 3, action: "c", says: ["It still is."] }];
    expect(await voices(apart, "drama")).toEqual(["It was his chair.", "It still is."]);
    expect(await voices([{ sec: 2, action: "a", says: ["It was his chair."] }, { sec: 12, action: "b", says: ["It still is."] }], "drama")).toEqual(["It was his chair. It still is."]);
    // A shot saved before it said what it was planned as keeps the one take it has.
    expect(await voices(apart)).toEqual(["It was his chair. It still is."]);
  }, 60_000);

  it("syncs a speaker's lips from the view they speak in", async () => {
    const t = setup();
    const shot = await scene(t, [LINES[1]!], [2000], ANGLES.map(({ says: _says, ...angle }, i) => (i === 2 ? { ...angle, says: [LINES[1]!.line] } : angle)));
    const draft = await t.media("ast_DRAFT", "video", 14);
    await t.s.repository.saveGeneration({ id: "gen_d", ownerId: "local", kind: "video", prompt: "x", model: "fake", params: { quality: "draft" }, references: [], jobId: null, outputAssetId: draft, seed: null, createdAt: NOW });
    await t.s.repository.updateShot(shot.id, { latestGenerationId: "gen_d" } as never);
    await t.s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "voices", payload: { projectId: shot.projectId, shotId: shot.id, quality: "draft" } as never, idempotencyKey: "draft-test", timeoutMs: 1000, maxAttempts: 1 });
    const claimed = (await t.s.jobQueue.claim({ kinds: ["video"] }))!;
    await t.s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: draft, generationId: "gen_d" } as never);
    const [sync] = await enqueuePlannerLipSync({ ...t.opts, project: await t.project(shot.projectId), consent: true });
    expect(sync!.payload).toMatchObject({ op: "lipsync", assetId: draft, audioStartMs: 4500 });
    t.s.db.close();
  }, 30_000);
});

describe("one answer to whether the model speaks", () => {
  it("the route saves what the routed model's schema lists, and that is the answer the screen and the run read", async () => {
    const t = setup();
    const clients = { fal: createFakeProvider({ kind: "fal" }), replicate: createFakeProvider({ kind: "replicate" }) } as Record<string, ProviderClient>;
    for (const video of ["replicate:google/veo-3.1", "fal:alibaba/wan-3.0/reference-to-video", "fal:fal-ai/kling-video/o3/standard/reference-to-video"]) {
      forgetRoutes();
      t.s.settings.set("modelRoles", { ...picksForTier("medium"), videoPreview: video });
      const shot = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "A kettle on a hob" });
      const routed = await refreshShotRoutes({ settings: t.s.settings, secrets: t.s.secrets, repository: t.s.repository, storage: t.s.getStorage(), dataDir: t.s.dataDir, ownerId: "local", projectId: shot.projectId });
      const route = routed.shots.find((row) => row.id === shot.id)!.spec!.route!;
      const pick = parseRolePick(route.model)!;
      const listed = (await clients[pick.provider]!.getModel(pick.id)).caps.nativeAudio === true;
      expect(route.speaks, video).toBe(listed);
      expect(modelSpeech(route, pick.id), video).toBe(listed ? "native" : "voice-track");
    }
    t.s.db.close();
  }, 60_000);
});

describe("the Planner cut's mix: a bed, the platform's loudness, captions on the words, and the checks", () => {
  /** Two shots: a silent one, then Maya speaking. Clips made with or without their own sound. */
  async function cut(t: ReturnType<typeof setup>, opts: { format?: string; ownSound?: boolean; talking?: "voice" | "native" } = {}) {
    const first = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "The bottle on a counter" });
    const second = await addPlannerShot({ ownerId: "local", repository: t.s.repository, projectId: first.projectId, prompt: "Maya talks to camera" });
    // These tests are about captions, which no format shows unless asked: this cut asks.
    await t.withCast(first.projectId, [person("cast_maya", "Maya", { voiceId: "Voice_Maya" })], { format: opts.format ?? "ugc-ad", sound: { captions: true } });
    await t.speak(second.id, [{ who: "Maya", line: "Okay so it is still cold at four pm." }]);
    if (opts.talking) await setPlannerSound({ ownerId: "local", projectId: first.projectId, sound: { talking: opts.talking, music: null, narratorVoiceId: "", captions: true }, repository: t.s.repository });
    const clips: StitchFrozenClip[] = [];
    for (const [shot, asset] of [[first, "ast_C1"], [second, "ast_C2"]] as const) {
      await t.media(asset, "video", 4);
      await t.s.repository.saveGeneration({ id: `gen_${asset}`, ownerId: "local", kind: "video", prompt: "x", model: "fake", params: { quality: "draft" }, references: [], jobId: null, outputAssetId: asset, seed: null, createdAt: NOW });
      await t.s.repository.updateShot(shot.id, { latestGenerationId: `gen_${asset}` } as never);
      await t.s.jobQueue.enqueue({ ownerId: "local", kind: "video", groupId: "voices", payload: { projectId: first.projectId, shotId: shot.id, quality: "draft", generateAudio: opts.ownSound === true } as never, idempotencyKey: `draft-${asset}`, timeoutMs: 1000, maxAttempts: 1 });
      const claimed = (await t.s.jobQueue.claim({ kinds: ["video"] }))!;
      await t.s.jobQueue.complete(claimed.id, claimed.claimToken, { assetId: asset, generationId: `gen_${asset}` } as never);
      clips.push({ shotId: shot.id, assetId: asset, inMs: 0, outMs: null });
    }
    const mix = async (tracks: Awaited<ReturnType<typeof plannerTracks>> = []) => plannerMix({ ownerId: "local", project: await t.project(first.projectId), clips, tracks, queue: t.s.jobQueue, repository: t.s.repository });
    return { projectId: first.projectId, first, second, clips, mix };
  }

  it("every cut gets its room tone and its loudness; a line with no voice yet is named", async () => {
    const t = setup();
    const { mix } = await cut(t);
    expect(await mix()).toEqual({ roomTone: ROOM_TONE_LEVEL, loudness: PLATFORM_LOUDNESS_LUFS, check: { target: PLATFORM_LOUDNESS_LUFS, hook: true, firstVoiceMs: null, unvoiced: 1, unsynced: 0, silentByChoice: false } });
    t.s.db.close();
  }, 30_000);

  it("a voice over a mouth that was not synced to it is named; the voice takes the chain and its captions follow its speech", async () => {
    const t = setup();
    const { projectId, second, clips, mix } = await cut(t);
    await enqueuePlannerVoices({ ...t.opts, project: await t.project(projectId), consent: true });
    // The voice was listened to when it was made: it pauses between 1.0 and 1.6 s.
    await t.finish({ assetId: await t.media("ast_V", "audio", 2.6), kind: "audio", durationMs: 2600, model: "fake", op: "speech", speech: [[0, 1000], [1600, 2600]] });
    const project = await t.project(projectId);
    const tracks = await plannerTracks({ ownerId: "local", project, clips, queue: t.s.jobQueue, repository: t.s.repository });
    expect(tracks).toMatchObject([{ id: `voice-${second.id}-0`, role: "voice", chain: true, startMs: 4000 - SPLIT_LEAD_MS, speech: [[0, 1000], [1600, 2600]] }]);
    const mixed = await mix(tracks);
    expect(mixed.check).toMatchObject({ unvoiced: 0, unsynced: 1, firstVoiceMs: 4000 - SPLIT_LEAD_MS, hook: true });
    // Captions sit on the two stretches of speech: nothing is shown through the pause.
    const texted = await withPlannerText({ project, clips, tracks, repository: t.s.repository });
    const shown = texted[1]!.texts!.filter((row) => row.id.startsWith("caption-")).map((row) => [row.startMs + SPLIT_LEAD_MS, row.endMs + SPLIT_LEAD_MS] as [number, number]);
    expect(shown.length).toBe(2);
    // The line starts under the shot before: what is said before the cut is not shown late on this clip.
    expect(shown[0]![0]).toBe(SPLIT_LEAD_MS);
    expect(shown[shown.length - 1]![1]).toBe(2600);
    for (const [from, to] of shown) expect(from >= 1600 || to <= 1000 || (from < 1000 && to > 1600)).toBe(true);
    // The join carries the mix, so the worker makes the room tone, levels the cut and checks it.
    const job = await enqueueStitchJob({ ownerId: "local", projectId, groupId: "voices", queue: t.s.jobQueue, repository: t.s.repository, hash: nodeSha256 });
    expect(job.payload.mix).toMatchObject({ roomTone: ROOM_TONE_LEVEL, loudness: PLATFORM_LOUDNESS_LUFS, check: { unsynced: 1 } });
    t.s.db.close();
  }, 30_000);

  it("clips that speak for themselves get a lower room tone and their captions from their own speech, and no voice chain", async () => {
    const t = setup();
    const { clips, mix } = await cut(t, { ownSound: true, talking: "native" });
    const mixed = await mix();
    expect(mixed.roomTone).toBe(ROOM_TONE_UNDER_SOUND);
    expect(mixed.spoken).toEqual([{ clip: 1, lines: ["Okay so it is still cold at four pm."] }]);
    expect(mixed.check).toMatchObject({ unvoiced: 0, unsynced: 0 });
    expect(await plannerTracks({ ownerId: "local", project: await t.project(clips[0]!.shotId ? (await t.s.repository.getShot(clips[0]!.shotId))!.projectId : ""), clips, queue: t.s.jobQueue, repository: t.s.repository })).toEqual([]);
    t.s.db.close();
  }, 30_000);

  it("room tone is always under a cut, whatever was saved before; a format with its own track has none and is not held to it", async () => {
    const t = setup();
    const quiet = await cut(t);
    await setPlannerSound({ ownerId: "local", projectId: quiet.projectId, sound: { talking: "voice", music: null, narratorVoiceId: "", roomTone: false }, repository: t.s.repository });
    // "Room tone off" saved before the option was removed no longer leaves a cut dead silent.
    const chosen = await quiet.mix();
    expect(chosen.roomTone).toBeGreaterThan(0);
    expect(chosen.check!.silentByChoice).toBe(false);
    t.s.db.close();
    const u = setup();
    const video = await cut(u, { format: "music-video" });
    const own = await video.mix();
    expect(own.roomTone).toBeUndefined();
    expect(own.check).toMatchObject({ silentByChoice: true, hook: false });
    u.s.db.close();
  }, 30_000);
});

describe("a music bed made for the short, when it is turned on", () => {
  async function short(t: ReturnType<typeof setup>, sound: Record<string, unknown> = {}, format = "ugc-ad") {
    const first = await addPlannerShot({ ownerId: "local", repository: t.s.repository, prompt: "The bottle on a counter" });
    const second = await addPlannerShot({ ownerId: "local", repository: t.s.repository, projectId: first.projectId, prompt: "Maya talks to camera" });
    await t.withCast(first.projectId, [person("cast_maya", "Maya", { voiceId: "Voice_Maya" })], { format });
    await t.s.repository.updateShot(first.id, { durationSec: 4, mood: "energetic" } as never);
    await t.s.repository.updateShot(second.id, { durationSec: 5, mood: "energetic" } as never);
    await setPlannerSound({ ownerId: "local", projectId: first.projectId, sound: { talking: "voice", music: null, narratorVoiceId: "", ...sound }, repository: t.s.repository });
    const status = async () => musicStatus({ ownerId: "local", project: await t.project(first.projectId), shots: await t.shotsOf(first.projectId), queue: t.s.jobQueue });
    const clips: StitchFrozenClip[] = [{ shotId: first.id, assetId: await t.media("ast_C1", "video", 4), inMs: 0, outMs: null }, { shotId: second.id, assetId: await t.media("ast_C2", "video", 5), inMs: 0, outMs: null }];
    return { projectId: first.projectId, status, clips };
  }

  it("is off unless turned on: nothing is offered, and nothing can be made", async () => {
    const t = setup();
    const { projectId, status } = await short(t);
    expect(await status()).toMatchObject({ on: false, due: false, made: null });
    await expect(enqueuePlannerMusic({ ...t.opts, project: await t.project(projectId), consent: true })).rejects.toThrow("Making music is off for this short.");
    t.s.db.close();
  }, 30_000);

  it("turned on, one piece is asked for the whole cut, in words from the format and the mood, and is not asked for twice", async () => {
    const t = setup();
    const { projectId, status } = await short(t, { makeMusic: true });
    expect(await status()).toMatchObject({ on: true, due: true, seconds: 9 });
    const job = await enqueuePlannerMusic({ ...t.opts, project: await t.project(projectId), consent: true });
    expect(job.payload).toMatchObject({ op: "music", durationSec: 9, planner: { use: "music" } });
    expect(job.payload.prompt).toMatch(/^Instrumental background music for a ugc ad, energetic\..*no vocals/);
    // The Music role's own model, not the speech or effects model.
    expect(job.payload.modelId).toBe(parseRolePick(t.s.settings.getModelRoles().music)!.id);
    expect(await status()).toMatchObject({ due: false, working: true });
    await expect(enqueuePlannerMusic({ ...t.opts, project: await t.project(projectId), consent: true })).rejects.toThrow("The music is being made.");
    t.s.db.close();
  }, 30_000);

  it("the made bed lies under the whole cut, low and ducked under voices, and repeats when the cut outlasts it", async () => {
    const t = setup();
    const { projectId, status, clips } = await short(t, { makeMusic: true });
    await enqueuePlannerMusic({ ...t.opts, project: await t.project(projectId), consent: true });
    await t.finish({ assetId: await t.media("ast_BED", "audio", 6), kind: "audio", durationMs: 6000, model: "fake", op: "music" });
    expect(await status()).toMatchObject({ due: false, working: false, made: { assetId: "ast_BED" } });
    const tracks = await plannerTracks({ ownerId: "local", project: await t.project(projectId), clips, queue: t.s.jobQueue, repository: t.s.repository });
    expect(tracks.filter((row) => row.role === "music").map((row) => [row.id, row.assetId, row.startMs, row.trimOutMs, row.duck, row.volume])).toEqual([
      ["music", "ast_BED", 0, null, true, MADE_MUSIC_VOLUME],
      ["music-1", "ast_BED", 6000, 3000, true, MADE_MUSIC_VOLUME],
    ]);
    // A cut that changes length keeps the piece it has: it is trimmed or repeated, not bought again.
    await t.s.repository.updateShot(clips[1]!.shotId, { durationSec: 8 } as never);
    expect(await status()).toMatchObject({ due: false, made: { assetId: "ast_BED" }, seconds: 12 });
    t.s.db.close();
  }, 30_000);

  it("a track the person chose wins, and a format that brings its own track makes none", async () => {
    const t = setup();
    const song = await t.media("ast_SONG", "audio", 20);
    const chosen = await short(t, { makeMusic: true, music: { assetId: song, volume: 0.8 } });
    expect(await chosen.status()).toMatchObject({ on: false, due: false });
    const tracks = await plannerTracks({ ownerId: "local", project: await t.project(chosen.projectId), clips: chosen.clips, queue: t.s.jobQueue, repository: t.s.repository });
    expect(tracks.filter((row) => row.role === "music").map((row) => row.assetId)).toEqual([song]);
    t.s.db.close();
    const u = setup();
    const video = await short(u, { makeMusic: true }, "music-video");
    expect(await video.status()).toMatchObject({ on: false, due: false });
    u.s.db.close();
  }, 30_000);
});

describe("whose lips are matched to a voice", () => {
  const angles = (faces: Array<string[] | undefined>) => faces.map((row, i) => ({ sec: 3, size: "medium", action: `Vera turns the glass ${i + 1}`, ...(row ? { faces: row } : {}) }));
  const shot = (faces: Array<string[] | undefined>, who = "Vera") => { const rows = angles(faces); return { id: "s", index: 0, prompt: `Vera waits. Motion: ${rows.map((row, i) => `[${i * 3}-${i * 3 + 3}s] Medium shot${row.faces?.length === 0 ? ", no face seen" : ""}: ${row.action}.`).join(" ")} ${who.toUpperCase()}: "Is that seat taken?"`, spec: { angles: rows, subjects: [{ label: "Vera", action: "" }, { label: "Emil", action: "" }], sound: { dialogue: [{ who, line: "Is that seat taken?" }] } } } as never; };
  const line = (who = "Vera") => [{ shotId: "s", shotIndex: 0, line: 0, who, text: "Is that seat taken?", voiceId: "", delivery: "", voiceNote: "", before: "" }] as never;
  it("is nobody's where no face is seen, or only somebody else's: there are no lips to match, and nothing to pay for", () => {
    expect(talksToCamera(line(), shot([["Vera"], []]))).toMatchObject({ who: "Vera" });
    expect(talksToCamera(line(), shot([[], []]))).toBeNull(); expect(talksToCamera(line(), shot([["Emil"], []]))).toBeNull();
    // A plan that does not say, as every one before did not, is matched as it was.
    expect(talksToCamera(line(), shot([undefined, undefined]))).toMatchObject({ who: "Vera" }); expect(talksToCamera(line("Narrator"), shot([["Vera"]], "Narrator"))).toBeNull();
  });
});
