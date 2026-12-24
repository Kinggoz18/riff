import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  invalidInput, iso, newId, notFound, parseWorld, systemClock, voiceKey, voiceWordsFor, VOICE_SAMPLE_ENOUGH_MS,
  type CastItem, type Clock, type JobQueue, type Project, type ProjectMemory, type Repository, type SavedVoice, type Shot, type SpeakerVoice, type Storage,
} from "@riff/core";
import { readFileChunks, writeObjectFile } from "../ffmpeg/files.js";
import { cutVoiceSample } from "../ffmpeg/voice-sample.js";
import type { VoiceStore } from "../voice/voice-store.js";
import { projectSound, shotSpeech } from "./planner-sound.js";

/**
 * The saved voice of a cast member. The first line the person approves is cut out as a short sample and kept with
 * their Library person, so it travels into every plan and project; every later talking shot of that person sends it.
 */
export type CastVoiceDeps = { ownerId: string; repository: Repository; storage: Storage; voices: VoiceStore; clock?: Clock };

const memoryOf = (project: Project): ProjectMemory => project.world.memory ?? parseWorld(project.world).memory!;
const people = (project: Project): CastItem[] => memoryOf(project).cast.filter((item) => item.kind !== "product");

/**
 * Saves a clip's or a sound's spoken part as someone's voice: cut to the measured speech, stored as a sound in Assets,
 * recorded under `key`. With `append`, the line is joined to the sample already saved. Null when no speech is found.
 */
export async function saveCastVoice(opts: CastVoiceDeps & { key: string; name: string; assetId: string; words: string; by: SavedVoice["by"]; append?: boolean; signal?: AbortSignal }): Promise<SavedVoice | null> {
  const source = await opts.repository.getAsset(opts.assetId);
  if (!source || source.ownerId !== opts.ownerId || (source.kind !== "audio" && source.kind !== "video")) throw notFound("The sound");
  const before = await opts.voices.get(opts.ownerId, opts.key);
  const earlier = opts.append && before?.assetId ? await opts.repository.getAsset(before.assetId) : null;
  const dir = await mkdtemp(join(tmpdir(), "riff-voice-"));
  const clock = opts.clock ?? systemClock;
  try {
    const input = join(dir, `in${/\.[a-z0-9]+$/i.exec(source.storageKey)?.[0] ?? ".bin"}`);
    await writeObjectFile(opts.storage, source.storageKey, input);
    let after: string | undefined;
    if (earlier) { after = join(dir, "before.wav"); await writeObjectFile(opts.storage, earlier.storageKey, after); }
    const out = join(dir, "sample.wav");
    const cut = await cutVoiceSample({ inputPath: input, outPath: out, after, signal: opts.signal });
    if (!cut) return null;
    const id = newId("asset", clock);
    const storageKey = `assets/${opts.ownerId.toLowerCase()}/${id.toLowerCase()}/original.wav`;
    const info = await opts.storage.put(storageKey, readFileChunks(out), { contentType: "audio/wav", contentLength: (await stat(out)).size });
    await opts.repository.saveAsset({
      id, ownerId: opts.ownerId, kind: "audio", source: "generated", storageKey: info.key, contentType: info.contentType, bytes: info.bytes,
      width: null, height: null, durationSec: cut.durationMs / 1000, posterKey: null, name: `Voice of ${opts.name}`.slice(0, 80), createdAt: iso(clock.now()),
    });
    // A new sample is a new voice to a provider: ids made from the old one are dropped.
    return await opts.voices.save({ key: opts.key, ownerId: opts.ownerId, assetId: id, durationMs: cut.durationMs, words: opts.words || before?.words || "", by: opts.by });
  } finally {
    await rm(dir, { recursive: true, force: true }).catch(() => undefined);
  }
}

/** The voice a cast member has saved, or null. */
export async function castVoice(voices: VoiceStore, ownerId: string, project: Project, item: CastItem): Promise<SavedVoice | null> {
  return voices.get(ownerId, voiceKey(item, project.id));
}

/** Every person in the cast with their saved voice, for the cast panel. */
export async function castVoices(voices: VoiceStore, ownerId: string, project: Project): Promise<Array<{ castId: string; key: string; assetId: string | null; durationMs: number; words: string; by: SavedVoice["by"] | null }>> {
  return Promise.all(people(project).map(async (item) => {
    const saved = await castVoice(voices, ownerId, project, item);
    return { castId: item.id, key: voiceKey(item, project.id), assetId: saved?.assetId ?? null, durationMs: saved?.durationMs ?? 0, words: saved?.words || item.voice || "", by: saved?.by ?? null };
  }));
}

/**
 * One description of each speaker's voice, the same in every plan and project: the words saved with the Library person
 * win; a person with words here and none saved has them saved; a speaker with neither gets the pick for their name,
 * saved. Returns the project with every speaker's words on the cast (saved when it changed).
 */
export async function syncVoiceWords(opts: Omit<CastVoiceDeps, "storage"> & { project: Project; speakers: readonly string[] }): Promise<Project> {
  const memory = memoryOf(opts.project);
  let changed = false;
  const cast: typeof memory.cast = [];
  for (const item of memory.cast) {
    if (item.kind === "product") { cast.push(item); continue; }
    const key = voiceKey(item, opts.project.id);
    const saved = await opts.voices.get(opts.ownerId, key);
    const speaks = opts.speakers.some((who) => sameSpeaker(item, who));
    const words = saved?.words || item.voice?.trim() || (speaks ? voiceWordsFor(memory, item.name) : "");
    if (!words) { cast.push(item); continue; }
    if (!saved?.words) await opts.voices.save({ key, ownerId: opts.ownerId, assetId: saved?.assetId ?? null, durationMs: saved?.durationMs ?? 0, words, by: saved?.by ?? "approved", ...(saved?.made ? { made: saved.made } : {}) });
    if (item.voice === words) { cast.push(item); continue; }
    changed = true;
    cast.push({ ...item, voice: words });
  }
  if (!changed) return opts.project;
  const project = { ...opts.project, world: { ...opts.project.world, memory: { ...memory, cast, revision: memory.revision + 1 } }, updatedAt: iso((opts.clock ?? systemClock).now()) };
  await opts.repository.saveProject(project);
  return project;
}

function sameSpeaker(item: CastItem, who: string): boolean {
  const key = (text: string) => text.trim().toLowerCase().replace(/^the\s+/, "");
  return key(item.name) === key(who) || item.references.some((ref) => Boolean(ref.character) && key(ref.character!) === key(who));
}

/**
 * After the person approves takes (keeps or uses one, or joins the cut): each approved shot where one cast member speaks
 * gives that person their voice, unless they already have one that is long enough or that they chose themselves. On the
 * film's own-sound route the sample comes from the clip; on a voice track, from the line's voice.
 */
export async function keepApprovedVoices(opts: CastVoiceDeps & { project: Project; shots: readonly Shot[]; queue: JobQueue }): Promise<SavedVoice[]> {
  const out: SavedVoice[] = [];
  const memory = memoryOf(opts.project);
  const own = projectSound(opts.project.world).talking === "native";
  for (const shot of opts.shots) {
    const speakers = [...new Set((shot.spec?.sound?.dialogue ?? []).filter((row) => row.line.trim()).map((row) => row.who.trim().toLowerCase()))];
    if (speakers.length !== 1) continue;
    const item = memory.cast.find((row) => row.kind !== "product" && sameSpeaker(row, speakers[0]!));
    if (!item) continue;
    const key = voiceKey(item, opts.project.id);
    const saved = await opts.voices.get(opts.ownerId, key);
    if (saved?.assetId && (saved.by === "person" || saved.durationMs >= VOICE_SAMPLE_ENOUGH_MS)) continue;
    const speech = await shotSpeech({ ownerId: opts.ownerId, project: opts.project, shot, queue: opts.queue, own });
    if (!speech) continue;
    try {
      const voice = await saveCastVoice({ ...opts, key, name: item.name, assetId: speech, words: saved?.words || item.voice || voiceWordsFor(memory, item.name, (shot.spec?.sound?.dialogue ?? []).map((row) => row.line)), by: "approved", append: Boolean(saved?.assetId) });
      if (voice) out.push(voice);
    } catch { /* a sample that cannot be cut leaves the person as they were */ }
  }
  return out;
}

/** The person replaces someone's voice with a sound or clip from Assets, changes its words, or removes it. */
export async function setCastVoice(opts: CastVoiceDeps & { project: Project; castId: string; assetId?: string | null; words?: string }): Promise<SavedVoice | null> {
  const memory = memoryOf(opts.project);
  const item = memory.cast.find((row) => row.id === opts.castId && row.kind !== "product");
  if (!item) throw notFound("The cast member");
  const key = voiceKey(item, opts.project.id);
  const saved = await opts.voices.get(opts.ownerId, key);
  const words = typeof opts.words === "string" ? opts.words.replace(/\s+/g, " ").trim().slice(0, 240) : saved?.words || item.voice || voiceWordsFor(memory, item.name);
  let next: SavedVoice | null;
  if (opts.assetId === null) {
    // The sample goes; the words stay, so the person still sounds described the same way.
    next = words ? await opts.voices.save({ key, ownerId: opts.ownerId, assetId: null, durationMs: 0, words, by: "person" }) : (await opts.voices.delete(opts.ownerId, key), null);
  } else if (opts.assetId) {
    next = await saveCastVoice({ ...opts, key, name: item.name, assetId: opts.assetId, words, by: "person" });
    if (!next) throw invalidInput("No speech was found in that sound.", "Choose a sound or clip where this person speaks.");
  } else {
    next = await opts.voices.save({ key, ownerId: opts.ownerId, assetId: saved?.assetId ?? null, durationMs: saved?.durationMs ?? 0, words, by: saved?.by ?? "person", ...(saved?.made ? { made: saved.made } : {}) });
  }
  if ((next?.words ?? "") !== (item.voice ?? "")) {
    const { voice: _was, ...rest } = item;
    const cast = memory.cast.map((row) => (row.id === item.id ? { ...rest, ...(next?.words ? { voice: next.words } : {}) } : row));
    await opts.repository.saveProject({ ...opts.project, world: { ...opts.project.world, memory: { ...memory, cast, revision: memory.revision + 1 } }, updatedAt: iso((opts.clock ?? systemClock).now()) });
  }
  return next;
}

/**
 * The saved voice of everyone who speaks in a shot, as its take carries it. The same Library person gives the same
 * entry in every plan and project: that is what keeps one voice. A narrator and a speaker outside the cast have none.
 */
export async function speakerVoices(opts: { ownerId: string; project: Project; shot: Pick<Shot, "spec">; voices: VoiceStore }): Promise<SpeakerVoice[]> {
  const memory = memoryOf(opts.project);
  const out: SpeakerVoice[] = [];
  for (const who of new Set((opts.shot.spec?.sound?.dialogue ?? []).filter((row) => row.line.trim()).map((row) => row.who.trim()))) {
    const item = memory.cast.find((row) => row.kind !== "product" && sameSpeaker(row, who));
    if (!item) continue;
    const key = voiceKey(item, opts.project.id);
    const saved = await opts.voices.get(opts.ownerId, key);
    out.push({ who, key, assetId: saved?.assetId ?? null, durationMs: saved?.durationMs ?? 0, words: saved?.words || item.voice || voiceWordsFor(memory, who) });
  }
  return out;
}
