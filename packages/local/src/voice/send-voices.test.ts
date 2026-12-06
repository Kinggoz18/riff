import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { emptyVideoPayload, parseWorld, picksForTier, type CastItem, type ImageSlot, type Json, type OpenApiSchema, type ProviderClient } from "@riff/core";
import { resolveFfmpeg } from "../ffmpeg/bin.js";
import { createEmptyPlannerProject } from "../jobs/plan-api.js";
import { saveCastVoice, syncVoiceWords } from "../jobs/cast-voice.js";
import { addPlannerShot } from "../jobs/shot-authoring.js";
import { openLocal } from "../runtime.js";
import { resetWorkerForTests } from "../worker/loop.js";
import { clearHandlers } from "../worker/registry.js";
import { sendSavedVoices } from "./send-voices.js";

const dirs: string[] = [];
afterEach(() => { resetWorkerForTests(); clearHandlers(); for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

const schema = (props: Record<string, unknown>, extra: Record<string, unknown> = {}): OpenApiSchema => ({ components: { schemas: { Input: { type: "object", properties: props }, ...extra } } } as OpenApiSchema);
const MAKER = "fal-ai/kling-video/create-voice";
const ROUTES: Record<string, OpenApiSchema> = {
  bound: schema({ prompt: { type: "string" }, generate_audio: { type: "boolean" }, elements: { anyOf: [{ type: "array", items: { $ref: "#/components/schemas/Element" } }, { type: "null" }] } },
    { Element: { type: "object", properties: { frontal_image_url: { type: "string" }, voice_id: { anyOf: [{ type: "string" }, { type: "null" }], description: `The voice ID for this element. Get voice IDs from the following endpoint: https://fal.ai/models/${MAKER}` } } } }),
  sample: schema({ prompt: { type: "string" }, generate_audio: { type: "boolean" }, reference_audio_urls: { type: "array", maxItems: 5, items: { type: "string" }, description: "Up to 5 reference audio URLs totaling at most 15 seconds." } }),
  words: schema({ prompt: { type: "string" }, generate_audio: { type: "boolean" } }),
};
const MAKER_SCHEMA = schema({ voice_url: { type: "string", description: "Duration must be 5-30 seconds with clean, single-voice audio." } });

const person = (id: string, name: string, extra: Partial<CastItem> = {}): CastItem => ({ id, name, kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], ...extra });

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), "riff-send-voice-")); dirs.push(dataDir);
  mkdirSync(join(dataDir, "files")); mkdirSync(join(dataDir, "tmp")); writeFileSync(join(dataDir, "secret.key"), randomBytes(32));
  const s = openLocal({ dataDir, start: false });
  s.settings.set("modelRoles", picksForTier("medium")); s.settings.set("autoTagNewItems", false);
  const made: Array<Record<string, unknown>> = [];
  // The one provider call a bound voice needs: the endpoint the schema names, given the sample, answers with a voice id.
  const client = {
    kind: "fal",
    getModel: async (id: string) => { expect(id).toBe(MAKER); return { id, versionId: null, schema: MAKER_SCHEMA, rates: {} }; },
    submit: async (body: { model: string; input: Record<string, unknown> }) => { made.push({ model: body.model, ...body.input }); return { id: `pred_${made.length}`, urls: null }; },
    getPrediction: async (id: string) => ({ id, status: "succeeded", output: { voice_id: `voice_of_${made.length}` }, error: null, costUsd: null, urls: { get: null, cancel: null, result: null } }),
    cancelPrediction: async () => undefined,
  } as unknown as ProviderClient;
  /** A film whose cast has the Library person under `name`, with two talking shots of theirs. */
  async function film(name: string, castId: string, fresh: boolean) {
    const projectId = fresh ? (await createEmptyPlannerProject({ ownerId: "local", repository: s.repository })).id : undefined;
    const shots = [];
    for (const said of ["It remembers how I feel.", "You need this."]) {
      const shot = await addPlannerShot({ ownerId: "local", repository: s.repository, prompt: `${name} talks to the lens`, ...(projectId ?? shots[0]?.projectId ? { projectId: projectId ?? shots[0]!.projectId } : {}) });
      await s.repository.updateShot(shot.id, { ...shot, spec: { sound: { dialogue: [{ who: name, line: said }] } } } as never);
      shots.push((await s.repository.getShot(shot.id))!);
    }
    const project = (await s.repository.getProject(shots[0]!.projectId))!;
    const memory = project.world.memory ?? parseWorld(project.world).memory!;
    await s.repository.saveProject({ ...project, world: { ...project.world, memory: { ...memory, revision: memory.revision + 1, cast: [person(castId, name, { sourceId: "ref_maya" })] } } });
    const synced = await syncVoiceWords({ ownerId: "local", repository: s.repository, voices: s.voices, project: (await s.repository.getProject(project.id))!, speakers: [name] });
    return { project: synced, shots, name };
  }
  /** What one talking take of a shot sends on a route: the request after the saved voice is put on it. */
  async function send(route: keyof typeof ROUTES, f: Awaited<ReturnType<typeof film>>, index: number) {
    const shot = f.shots[index]!;
    const words = (f.project.world.memory ?? parseWorld(f.project.world).memory!).cast[0]!.voice!;
    const job = await s.jobQueue.enqueue({ ownerId: "local", kind: "video", payload: { ...emptyVideoPayload(), prompt: "x", model: "fake", generateAudio: true, shotId: shot.id, projectId: shot.projectId } });
    const claimed = (await s.jobQueue.claim({ kinds: ["video"] }))!;
    expect(claimed.id).toBe(job.id);
    const slots: ImageSlot[] = [{ url: "https://files/maya-face.png", role: "identity", strength: 1, character: f.name, characterSource: "reference:ref_maya" }];
    const input: { [key: string]: Json } = { prompt: `${f.name} (${words}) says: "${shot.spec!.sound!.dialogue![0]!.line}"`, ...(route === "bound" ? { elements: [{ frontal_image_url: slots[0]!.url }] } : {}) };
    const sent = await sendSavedVoices({ ownerId: "local", jobId: job.id, projectId: shot.projectId, shotId: shot.id, role: "videoPreview", input, schema: ROUTES[route], slots, client, pick: { provider: "fal", id: "fake" } as never,
      repository: s.repository, storage: s.getStorage(), voices: s.voices, queue: s.jobQueue, ledger: s.ledger, settings: s.settings, usage: s.usage, log: s.log, clock: { now: () => Date.now() },
      sleep: async () => undefined, heartbeat: (update) => s.jobQueue.heartbeat(claimed.id, claimed.claimToken, update as never), startedAt: Date.now(), timeoutMs: 60_000, signal: new AbortController().signal });
    await s.jobQueue.complete(claimed.id, claimed.claimToken, {} as never);
    return { input, sent, words };
  }
  return { s, dataDir, film, send, made };
}

/** A sound where someone "speaks" (a tone in the voice band) for `sec` seconds. */
function speech(dir: string, sec: number): string {
  const out = join(dir, `speech-${sec}.wav`);
  const made = spawnSync(resolveFfmpeg(), ["-y", "-f", "lavfi", "-i", `sine=frequency=420:sample_rate=44100:duration=${sec},adelay=300:all=1,apad=pad_dur=0.3`, "-c:a", "pcm_s16le", out], { encoding: "utf8", timeout: 30_000 });
  expect(made.status, made.stderr?.slice(-300)).toBe(0);
  return out;
}

async function saveVoice(t: ReturnType<typeof setup>, sec: number) {
  const bytes = readFileSync(speech(t.dataDir, sec));
  await t.s.getStorage().put("assets/local/ast_src/original.wav", (async function* () { yield bytes; })(), { contentType: "audio/wav" });
  await t.s.repository.saveAsset({ id: "ast_SRC", ownerId: "local", kind: "audio", source: "upload", storageKey: "assets/local/ast_src/original.wav", contentType: "audio/wav", bytes: bytes.length, width: null, height: null, durationSec: sec, posterKey: null, createdAt: "2026-11-12T00:00:00.000Z" });
  return (await saveCastVoice({ ownerId: "local", repository: t.s.repository, storage: t.s.getStorage(), voices: t.s.voices, key: "ref_maya", name: "Maya", assetId: "ast_SRC", words: "", by: "approved" }))!;
}

describe("the same Library person sends the same saved voice in every plan and project, on every route", () => {
  it("two plans in two projects: every talking shot sends one sample, one bound voice, one set of words", async () => {
    const t = setup();
    const a = await t.film("Maya", "cast_1", false);
    const b = await t.film("The presenter", "cast_9", true);
    expect(b.project.id).not.toBe(a.project.id);
    const voice = await saveVoice(t, 8);
    const takes = [[a, 0], [a, 1], [b, 0], [b, 1]] as const;

    // A model that takes reference sounds: the same sample on all four takes, and no described voice left on the line.
    const samples = [];
    for (const [f, i] of takes) samples.push(await t.send("sample", f, i));
    expect(new Set(samples.map((row) => JSON.stringify(row.input.reference_audio_urls))).size).toBe(1);
    expect((samples[0]!.input.reference_audio_urls as string[])).toHaveLength(1);
    for (const row of samples) { expect(row.sent.map((r) => r.how)).toEqual(["sample"]); expect(String(row.input.prompt)).not.toMatch(/\([^)]*voice[^)]*\) says/); }

    // A model that binds a voice to a character: one voice id, made once from the sample, on her element in all four.
    const bound = [];
    for (const [f, i] of takes) bound.push(await t.send("bound", f, i));
    expect(t.made).toHaveLength(1);
    expect(t.made[0]).toMatchObject({ model: MAKER });
    expect(String(t.made[0]!.voice_url)).toBeTruthy();
    const ids = bound.map((row) => (row.input.elements as Array<{ voice_id?: string }>)[0]!.voice_id);
    expect(new Set(ids)).toEqual(new Set(["voice_of_1"]));
    expect((await t.s.voices.get("local", "ref_maya"))!.made).toEqual({ [MAKER]: "voice_of_1" });
    for (const row of bound) expect(row.sent.map((r) => r.how)).toEqual(["bound"]);

    // A model that takes no voice: the same words, word for word, in both projects, under either name she goes by.
    const worded = [];
    for (const [f, i] of takes) worded.push(await t.send("words", f, i));
    expect(new Set(worded.map((row) => row.words)).size).toBe(1);
    for (const [n, row] of worded.entries()) { expect(row.sent.map((r) => r.how)).toEqual(["words"]); expect(String(row.input.prompt)).toContain(`${takes[n]![0].name} (${voice.words || row.words}) says`); }
    expect(worded[0]!.words).toBe((await t.s.voices.get("local", "ref_maya"))!.words);
    t.s.db.close();
  }, 120_000);

  it("a sample too short to bind falls back to the words and says why; one too long is cut to the model's limit", async () => {
    const t = setup();
    const a = await t.film("Maya", "cast_1", false);
    await saveVoice(t, 2);
    const short = await t.send("bound", a, 0);
    expect(short.sent).toMatchObject([{ how: "words" }]);
    expect(short.sent[0]!.note).toMatch(/needs 5 s to bind a voice/);
    expect(t.made).toHaveLength(0);
    expect(String(short.input.prompt)).toContain(`Maya (${short.words}) says`);
    // 20 s of speech on a model that takes 15 s in all: a cut copy goes, not the whole sample.
    const long = await saveVoice(t, 20);
    expect(long.durationMs).toBeGreaterThan(19_000);
    const cut = await t.send("sample", a, 0);
    expect(cut.sent.map((row) => row.how)).toEqual(["sample"]);
    expect(cut.input.reference_audio_urls).toHaveLength(1);
    t.s.db.close();
  }, 120_000);

  it("a take with no speaker from the cast, or no project, sends nothing", async () => {
    const t = setup();
    const a = await t.film("Maya", "cast_1", false);
    await t.s.repository.updateShot(a.shots[0]!.id, { ...a.shots[0]!, spec: { sound: { dialogue: [{ who: "Narrator", line: "It began here." }] } } } as never);
    const none = await t.send("sample", { ...a, shots: [(await t.s.repository.getShot(a.shots[0]!.id))!, a.shots[1]!] }, 0);
    expect(none.sent).toEqual([]);
    expect(none.input.reference_audio_urls).toBeUndefined();
    t.s.db.close();
  }, 60_000);
});
