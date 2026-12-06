import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyVideoPayload, parseWorld, picksForTier, voiceKey, VOICE_SAMPLE_ENOUGH_MS, type CastItem } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { openLocal } from "../runtime.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { castVoice, castVoices, keepApprovedVoices, saveCastVoice, setCastVoice, syncVoiceWords } from "./cast-voice.js";
import { addPlannerShot } from "./shot-authoring.js";
import { createEmptyPlannerProject, setPlannerSound } from "./plan-api.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const person = (id: string, name: string, extra: Partial<CastItem> = {}): CastItem => ({ id, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...extra });

/** A clip or a sound where someone "speaks" (a tone in the voice band) from `fromSec` for `speechSec`, silent before and after. */
function spoken(dir: string, name: string, opts: { fromSec: number; speechSec: number; tailSec: number; video: boolean }): string {
  const out = join(dir, name);
  const total = opts.fromSec + opts.speechSec + opts.tailSec;
  const sound = `sine=frequency=420:sample_rate=44100:duration=${opts.speechSec},adelay=${Math.round(opts.fromSec * 1000)}:all=1,apad=whole_dur=${total}`;
  const args = opts.video
    ? ["-y", "-f", "lavfi", "-i", `testsrc=duration=${total}:size=64x64:rate=25`, "-f", "lavfi", "-i", sound, "-shortest", "-pix_fmt", "yuv420p", "-c:a", "aac", out]
    : ["-y", "-f", "lavfi", "-i", sound, "-c:a", "pcm_s16le", out];
  const made = spawnSync(resolveFfmpeg(), args, { encoding: "utf8", timeout: 30_000 });
  expect(made.status, made.stderr?.slice(-300)).toBe(0);
  return out;
}

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-cast-voice-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false);
  const deps = { ownerId: "local", repository: s.repository, storage: s.getStorage(), voices: s.voices };
  async function media(id: string, path: string, kind: "audio" | "video") {
    const bytes = readFileSync(path); const key = `assets/local/${id.toLowerCase()}/original.${kind === "audio" ? "wav" : "mp4"}`;
    await s.getStorage().put(key, (async function* () { yield bytes; })(), { contentType: kind === "audio" ? "audio/wav" : "video/mp4" });
    await s.repository.saveAsset({ id, ownerId: "local", kind, source: "generated", storageKey: key, contentType: kind === "audio" ? "audio/wav" : "video/mp4", bytes: bytes.length, width: kind === "audio" ? null : 64, height: kind === "audio" ? null : 64, durationSec: 4, posterKey: null, createdAt: "2026-11-12T00:00:00.000Z" });
    return id;
  }
  /** A film with one talking shot of `who`, its clip made with the model's own sound. */
  async function film(cast: CastItem[], who: string, clip: string, tag: string) {
    const fresh = tag === "a" ? undefined : (await createEmptyPlannerProject({ ownerId: "local", repository: s.repository })).id;
    const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: `${who} talks to the lens`, ...(fresh ? { projectId: fresh } : {}) });
    const project = (await s.repository.getProject(shot.projectId))!;
    const memory = project.world.memory ?? parseWorld(project.world).memory!;
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...memory, revision: memory.revision + 1, cast } } });
    await setPlannerSound({ ownerId: "local", projectId: shot.projectId, sound: { talking: "native", music: null, narratorVoiceId: "" }, repository: s.repository });
    const assetId = await media(`ast_CLIP_${tag}`, clip, "video");
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "x", model: "fake", generateAudio: true, shotId: shot.id, projectId: shot.projectId } });
    const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    expect(claimed.id).toBe(job.id);
    await s.jobQueue.complete(claimed.id, claimed.claimToken, { generationId: `gen_${tag}`, assetId } as never);
    await s.repository.updateShot(shot.id, { ...(await s.repository.getShot(shot.id))!, latestGenerationId: `gen_${tag}`, spec: { sound: { dialogue: [{ who, line: "It remembers how I feel." }] } } } as never);
    return { project: (await s.repository.getProject(shot.projectId))!, shot: (await s.repository.getShot(shot.id))! };
  }
  return { s, dataDir, deps, media, film };
}

describe("a cast member keeps one voice", () => {
  it("the first approved line is cut to its speech, saved as a sound, and kept with the Library person", async () => {
    const t = setup();
    const maya = person("cast_maya", "Maya", { sourceId: "ref_maya" });
    const a = await t.film([maya], "Maya", spoken(t.dataDir, "a.mp4", { fromSec: 2.5, speechSec: 2, tailSec: 1.5, video: true }), "a");
    const saved = await keepApprovedVoices({ ...t.deps, project: a.project, shots: [a.shot], queue: t.s.jobQueue });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ key: "ref_maya", by: "approved" });
    // Only the speech is kept: about 2 s of a 6 s clip.
    expect(saved[0]!.durationMs).toBeGreaterThan(1900);
    expect(saved[0]!.durationMs).toBeLessThan(2600);
    const asset = (await t.s.repository.getAsset(saved[0]!.assetId!))!;
    expect(asset).toMatchObject({ kind: "audio", contentType: "audio/wav", name: "Voice of Maya" });
    expect(saved[0]!.words).toMatch(/voice, adult, General American accent, \w+ pace$/);
    expect(await castVoices(t.s.voices, "local", a.project)).toMatchObject([{ castId: "cast_maya", key: "ref_maya", assetId: saved[0]!.assetId, by: "approved" }]);
    t.s.db.close();
  }, 60_000);

  it("travels: a second project with the same Library person has the same voice and the same words", async () => {
    const t = setup();
    const a = await t.film([person("cast_1", "Maya", { sourceId: "ref_maya" })], "Maya", spoken(t.dataDir, "a.mp4", { fromSec: 0.5, speechSec: 3, tailSec: 0.5, video: true }), "a");
    const [first] = await keepApprovedVoices({ ...t.deps, project: a.project, shots: [a.shot], queue: t.s.jobQueue });
    // Another project, another cast id, another name for her on screen: the Library person is the same.
    const b = await t.film([person("cast_9", "The presenter", { sourceId: "ref_maya" })], "The presenter", spoken(t.dataDir, "b.mp4", { fromSec: 0.2, speechSec: 1, tailSec: 0.2, video: true }), "b");
    expect(b.project.id).not.toBe(a.project.id);
    const there = await castVoice(t.s.voices, "local", b.project, (b.project.world.memory ?? parseWorld(b.project.world).memory!).cast[0]!);
    expect(there).toMatchObject({ key: "ref_maya", assetId: first!.assetId, words: first!.words });
    const synced = await syncVoiceWords({ ...t.deps, project: b.project, speakers: ["The presenter"] });
    expect((synced.world.memory ?? parseWorld(synced.world).memory!).cast[0]!.voice).toBe(first!.words);
    // Someone with no Library person keeps their voice inside their own project.
    expect(voiceKey(person("cast_x", "Tomi"), "prj_1")).toBe("cast:prj_1:cast_x");
    t.s.db.close();
  }, 60_000);

  it("a short sample grows with later approved lines until it is enough, and a voice the person chose is never replaced", async () => {
    const t = setup();
    const maya = person("cast_maya", "Maya", { sourceId: "ref_maya" });
    const a = await t.film([maya], "Maya", spoken(t.dataDir, "a.mp4", { fromSec: 0.5, speechSec: 3, tailSec: 0.5, video: true }), "a");
    const [first] = await keepApprovedVoices({ ...t.deps, project: a.project, shots: [a.shot], queue: t.s.jobQueue });
    const [second] = await keepApprovedVoices({ ...t.deps, project: a.project, shots: [a.shot], queue: t.s.jobQueue });
    expect(second!.durationMs).toBeGreaterThan(first!.durationMs + 2500);
    let grown = second!;
    for (let i = 0; i < 4 && grown.durationMs < VOICE_SAMPLE_ENOUGH_MS; i += 1) grown = (await keepApprovedVoices({ ...t.deps, project: a.project, shots: [a.shot], queue: t.s.jobQueue }))[0]!;
    expect(grown.durationMs).toBeGreaterThanOrEqual(VOICE_SAMPLE_ENOUGH_MS);
    expect(await keepApprovedVoices({ ...t.deps, project: a.project, shots: [a.shot], queue: t.s.jobQueue })).toEqual([]);
    // Replace: the person picks a sound from Assets.
    const pick = await t.media("ast_PICK", spoken(t.dataDir, "pick.wav", { fromSec: 0.3, speechSec: 1.5, tailSec: 0.3, video: false }), "audio");
    const chosen = await setCastVoice({ ...t.deps, project: a.project, castId: "cast_maya", assetId: pick });
    expect(chosen).toMatchObject({ by: "person" });
    expect(chosen!.durationMs).toBeLessThan(2200);
    expect(await keepApprovedVoices({ ...t.deps, project: a.project, shots: [a.shot], queue: t.s.jobQueue })).toEqual([]);
    // Words the person writes are the words sent; removing the sample keeps them.
    await setCastVoice({ ...t.deps, project: (await t.s.repository.getProject(a.project.id))!, castId: "cast_maya", words: "a low, dry Lagos accent, late thirties, slow" });
    const removed = await setCastVoice({ ...t.deps, project: (await t.s.repository.getProject(a.project.id))!, castId: "cast_maya", assetId: null });
    expect(removed).toMatchObject({ assetId: null, words: "a low, dry Lagos accent, late thirties, slow" });
    expect(((await t.s.repository.getProject(a.project.id))!.world.memory!).cast[0]!.voice).toBe("a low, dry Lagos accent, late thirties, slow");
    t.s.db.close();
  }, 120_000);

  it("a sound with no speech, a shot with two speakers and a silent clip save nothing", async () => {
    const t = setup();
    const a = await t.film([person("cast_maya", "Maya", { sourceId: "ref_maya" }), person("cast_tomi", "Tomi")], "Maya", spoken(t.dataDir, "a.mp4", { fromSec: 0.5, speechSec: 2, tailSec: 0.5, video: true }), "a");
    await t.s.repository.updateShot(a.shot.id, { ...a.shot, spec: { sound: { dialogue: [{ who: "Maya", line: "One." }, { who: "Tomi", line: "Two." }] } } } as never);
    expect(await keepApprovedVoices({ ...t.deps, project: a.project, shots: [(await t.s.repository.getShot(a.shot.id))!], queue: t.s.jobQueue })).toEqual([]);
    const quiet = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", "anullsrc=r=44100:cl=mono", "-t", "2", "-c:a", "pcm_s16le", join(t.dataDir, "quiet.wav")], { encoding: "utf8" });
    expect(quiet.status).toBe(0);
    const silent = await t.media("ast_QUIET", join(t.dataDir, "quiet.wav"), "audio");
    expect(await saveCastVoice({ ...t.deps, key: "ref_maya", name: "Maya", assetId: silent, words: "", by: "person" })).toBeNull();
    expect(await t.s.voices.get("local", "ref_maya")).toBeNull();
    t.s.db.close();
  }, 60_000);
});
