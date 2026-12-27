import { rolesWithPick } from "../settings/pick-provider.js";
import { assertEditSteps } from "./edit-api.js";
import {
  musicBrief,
  onePlace,
  captionPieces,
  lineTurns,
  MAX_TEXTS,
  placeCaptions,
  spokenWords,
  voiceWordsFor,
  placeEndCard,
  endCardStart,
  firstSpeechMs,
  END_CARD_MS,
  END_CARD_MIN_MS,
  END_CARD_ID,
  PLATFORM_LOUDNESS_LUFS,
  presenterFormat,
  ROOM_TONE_LEVEL,
  ROOM_TONE_UNDER_SOUND,
  soundBeds,
  type StitchMix,
  assignVoices,
  iso,
  lineStartMs,
  LINE_BREATH_MS,
  LINE_GAP_MS,
  pauseBetween,
  shotCraft,
  voicesAt,
  systemClock,
  voiceChoices,
  voicedMs,
  voicedSeconds,
  type Clock,
  type VoiceChoice,
  shotAngles,
  facesIn,
  samePerson,
  effectiveTalking,
  voiceKey,
  DEFAULT_SOUND,
  modelSpeech as speechOfModel,
  parseRolePick,
  hashJson,
  inputProps,
  invalidInput,
  loadRoleModel,
  parseWorld,
  planTemplate,
  VOICE_CONSENT_LINE,
  type EditPayload,
  type EditResult,
  shotAsWritten,
  type HashFactory,
  type Job,
  type JobQueue,
  type OpenApiSchema,
  type Project,
  type ProjectMemory,
  type Repository,
  type Shot,
  type StitchFrozenClip,
  type StitchFrozenMusic,
  type VideoPayload,
} from "@riff/core";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";
import { enqueueEditJob } from "./edit-api.js";
import { clientForRole } from "../provider/for-role.js";

/** How far a shot's first line leads into the cut before it, at most, when sound crosses the cut. */
export const SPLIT_LEAD_MS = 400;

/** Ambience and effects sit under the voices and the music. */
export const EFFECTS_VOLUME = 0.5;

/** A narrator is heard and not seen; lines with no speaker are said by whoever is on screen. */
const NARRATOR = /^narrator$/i;

export type VoiceLine = { shotId: string; shotIndex: number; line: number; who: string; text: string; voiceId: string; /** How it is said. */ delivery: string; /** What the speaker sounds like, in one line. */ voiceNote: string; /** The words said just before in the cut, for a model that takes them. */ before: string };

/** The cast member who says a line. The same rule for names as the plan: case, spacing and a leading article do not matter, nor the character name on the person's picture. */
function speakerOf(memory: ProjectMemory | undefined, who: string) {
  return memory?.cast.find((item) => item.kind !== "product" && (samePerson(item.name, who) || item.references.some((ref) => ref.character && samePerson(ref.character, who))));
}

/**
 * One speech route for the whole film, decided from its video model: the model's own sound when it speaks, else a voice
 * track and lip sync. The answer is kept once any shot has a clip, so a film never mixes routes; before that it follows
 * the model as it is now. A film saved while the route was a choice keeps that choice. Returns the same project when
 * nothing changes.
 */
export function withFilmSpeech(project: Project, shots: readonly Shot[], settings: Pick<SettingsStore, "getModelRoles">): Project {
  const sound = project.world.sound ?? DEFAULT_SOUND;
  if (sound.talking !== "model") return project;
  if (sound.modelSpeech && shots.some((shot) => shot.latestGenerationId)) return project;
  // A talking shot's own route answers first; else any routed shot; else the draft model's family.
  const talks = (shot: Shot) => Boolean(shot.spec?.sound?.dialogue?.length);
  const routed = (shots.find((shot) => talks(shot) && shot.spec?.route?.model) ?? shots.find((shot) => shot.spec?.route?.model))?.spec?.route;
  const speech = speechOfModel(routed, parseRolePick(routed?.model || (settings.getModelRoles().videoPreview ?? ""))?.id);
  return speech === sound.modelSpeech ? project : { ...project, world: { ...project.world, sound: { ...sound, modelSpeech: speech } } };
}

/** `withFilmSpeech`, saved when it changed. Called where a plan is made, read and rendered, so every step sees one route. */
export async function decideFilmSpeech(opts: { project: Project; shots: readonly Shot[]; settings: Pick<SettingsStore, "getModelRoles">; repository: Repository; clock?: Clock }): Promise<Project> {
  if (withFilmSpeech(opts.project, opts.shots, opts.settings) === opts.project) return opts.project;
  // A look at a film works the route out for a moment, and a new plan may have landed since the film was read. The route goes on
  // the film as it is now: saved on the copy read before, it put the last plan's words and people back over the new one's.
  const now = (await opts.repository.getProject(opts.project.id)) ?? opts.project, next = withFilmSpeech(now, opts.shots, opts.settings);
  if (next === now) return now;
  const saved = { ...next, updatedAt: iso((opts.clock ?? systemClock).now()) };
  await opts.repository.saveProject(saved);
  return saved;
}

/** The film's sound, with speech settled: the route decided for the film, else a voice track until one is. */
export function projectSound(world: Project["world"]) {
  const sound = world.sound ?? DEFAULT_SOUND;
  // Ambience and room tone are on unless turned off; a format with its own track has neither by default.
  // A line that starts just before its cut, under the shot before, is how a cut is made: always, not a choice.
  return { ...sound, talking: effectiveTalking(sound), ...soundBeds(world), splitEdits: true };
}

/** Voices a speech model lists, when its schema lists them. Empty means it takes any id, or none. */
export function listedVoices(schema: OpenApiSchema | null | undefined): string[] {
  const props = inputProps(schema);
  const field = props.voice_id ?? props.voice;
  const values = (field as { enum?: unknown } | undefined)?.enum;
  return Array.isArray(values) ? values.filter((v): v is string => typeof v === "string").slice(0, 60) : [];
}

/** How long nobody speaks before the next line of one speaker is a take of its own. */
const OWN_TAKE_SEC = 1;
/** Whether a line starts after such a pause, where its shot says when each of its lines does. A shot that does not say what it was planned as keeps the takes it was given. */
function comesBack(shot: Shot, line: number): boolean {
  const { angles, craft, sound } = shot.spec ?? {};
  return Boolean(craft && angles?.length) && line > 0 && pauseBetween({ angles: angles!, dialogue: sound?.dialogue ?? [] }, line - 1, line, shotCraft(shot.spec)?.linePace) >= OWN_TAKE_SEC;
}

/** Every spoken line in the short, with the voice its speaker keeps. A person's own voice wins, else the narrator's, else the model default. */
export function voiceLines(shots: readonly Shot[], memory: ProjectMemory | undefined, narratorVoiceId: string): VoiceLine[] {
  const out: VoiceLine[] = [];
  for (const shot of shots) {
    // Lines one person says in a row are one take, so a shot with one speaker has one voice and can be lip synced. In a scene cut
    // between angles a line that comes back after a pause is a take of its own, or it would be heard before its picture.
    (shot.spec?.sound?.dialogue ?? []).forEach((row, line) => {
      const text = row.line.trim();
      if (!text) return;
      const last = out[out.length - 1];
      if (last && last.shotId === shot.id && samePerson(last.who, row.who) && !comesBack(shot, line)) { last.text = `${last.text} ${text}`; last.delivery ||= row.delivery?.trim() ?? ""; return; }
      const person = speakerOf(memory, row.who);
      out.push({ shotId: shot.id, shotIndex: shot.index, line, who: row.who, text, voiceId: person?.voiceId ?? (NARRATOR.test(row.who) ? narratorVoiceId : ""), delivery: row.delivery?.trim() ?? "", voiceNote: person?.voice ? voiceWordsFor(memory, person.name, [text]) : "", before: (last?.text ?? "").slice(-300) });
    });
  }
  return out;
}

/** When a shot's voices start inside its clip, which may be cut before its end (`endMs`): each with its own angle where the shot is cut between them, else one after another from a breath in. */
function voiceStarts(shot: Shot | undefined, here: readonly VoiceLine[], voiceMs: readonly number[], clipMs: number, endMs = clipMs): number[] {
  const angles = shot ? shotAngles(shot) : [];
  if (angles.length) return voicesAt({ angles, dialogue: shot!.spec!.sound?.dialogue ?? [] }, here.map((row) => row.line), voiceMs, clipMs, { breathMs: LINE_BREATH_MS, gapMs: LINE_GAP_MS, endMs });
  let at = lineStartMs(clipMs, voiceMs.reduce((sum, ms) => sum + ms, 0) + LINE_GAP_MS * Math.max(0, voiceMs.length - 1));
  return voiceMs.map((ms) => { const from = at; at += ms + LINE_GAP_MS; return from; });
}

/**
 * A shot whose single line is said by someone on screen. Only these are lip synced. One whose plan shows nobody's face in it, or not
 * the face of whoever speaks, has no lips to match: matching them was paid for and changed nothing.
 */
export function talksToCamera(lines: readonly VoiceLine[], shot: Pick<Shot, "id" | "prompt" | "spec">): VoiceLine | null {
  const here = lines.filter((row) => row.shotId === shot.id), line = here[0];
  if (here.length !== 1 || !line || NARRATOR.test(line.who)) return null;
  const faces = shot.spec?.angles?.length ? facesIn(shotAngles(shot)) : null;
  return faces && !faces.some((name) => samePerson(name, line.who)) ? null : line;
}

async function plannerEdits(queue: JobQueue, ownerId: string, projectId: string): Promise<Job<EditPayload>[]> {
  const out: Job<EditPayload>[] = [];
  let cursor: string | undefined;
  do {
    const page = await queue.list({ ownerId, kind: ["edit"] }, { limit: 200, cursor });
    out.push(...(page.items as Job<EditPayload>[]).filter((job) => job.payload.planner?.projectId === projectId));
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

/** The newest finished voice for this exact line and voice. A changed line or voice needs a new one. */
function voiceFor(jobs: readonly Job<EditPayload>[], line: VoiceLine): { assetId: string; durationMs: number | null; speech?: Array<[number, number]> } | null {
  const hit = jobs.find((job) => job.status === "succeeded" && job.payload.planner?.use === "voice" && job.payload.planner.shotId === line.shotId && job.payload.planner.line === line.line && job.payload.text === line.text && job.payload.voiceId === line.voiceId && (job.payload.delivery ?? "") === line.delivery);
  const result = hit?.result as EditResult | null | undefined;
  return result?.assetId ? { assetId: result.assetId, durationMs: result.durationMs, ...(result.speech?.length ? { speech: result.speech } : {}) } : null;
}

function waiting(jobs: readonly Job<EditPayload>[], use: "voice" | "lipsync" | "effects", shotId: string, line = 0): boolean {
  return jobs.some((job) => (job.status === "queued" || job.status === "running") && job.payload.planner?.use === use && job.payload.planner.shotId === shotId && job.payload.planner.line === line);
}

/** A shot whose clip has no sound of its own, and what should be heard under it. */
export type EffectLine = { shotId: string; shotIndex: number; clipAssetId: string; text: string; durationSec: number; /** How long the clip it is made for is, which its sound is billed for. */ clipSec: number; /** A place's bed: one sound for every silent shot set there, so the room does not change at each cut. */ place?: string; /** The shots a place's bed plays under. */ shots?: string[] };

type CurrentClip = { assetId: string; ownSound: boolean; seconds: number };
/** The current clip of each shot, how long it is, and whether it was made with its own sound. */
async function currentClips(queue: JobQueue, ownerId: string, shots: readonly Shot[]): Promise<Map<string, CurrentClip>> {
  const wanted = new Map(shots.flatMap((shot) => (shot.latestGenerationId ? [[shot.latestGenerationId, shot.id] as const] : [])));
  const out = new Map<string, CurrentClip>();
  let cursor: string | undefined;
  do {
    const page = await queue.list({ ownerId, kind: ["video"], status: ["succeeded"] }, { limit: 200, cursor });
    for (const job of page.items) {
      const result = job.result as { generationId?: string; assetId?: string; durationSec?: number } | null, payload = job.payload as VideoPayload;
      const shotId = result?.generationId ? wanted.get(result.generationId) : undefined;
      if (shotId && result?.assetId && !out.has(shotId)) out.set(shotId, { assetId: result.assetId, ownSound: payload.generateAudio === true, seconds: result.durationSec || payload.durationSec });
    }
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return out;
}

/**
 * The asset that holds a shot's speech: its clip on the film's own-sound route (when the clip was made with sound), its
 * first voice line on a voice track. Null when the shot has no speech made yet.
 */
export async function shotSpeech(opts: { ownerId: string; project: Project; shot: Shot; queue: JobQueue; own: boolean }): Promise<string | null> {
  if (opts.own) {
    const clip = (await currentClips(opts.queue, opts.ownerId, [opts.shot])).get(opts.shot.id);
    return clip?.ownSound ? clip.assetId : null;
  }
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = voiceLines([opts.shot], memory, projectSound(opts.project.world).narratorVoiceId);
  const jobs = lines.length ? await plannerEdits(opts.queue, opts.ownerId, opts.project.id) : [];
  for (const line of lines) { const voice = voiceFor(jobs, line); if (voice) return voice.assetId; }
  return null;
}

/**
 * Ambience and effects each silent clip should get: the shot's own sound line, and what is heard in the place it is set in.
 * A clip the video model made with its own sound, or a shot with nothing to hear, gets none.
 */
export function effectLines(shots: readonly Shot[], clips: ReadonlyMap<string, CurrentClip>, memory: ProjectMemory | undefined): EffectLine[] {
  const clean = (rows: readonly string[]) => rows.map((row) => row.trim().replace(/[.\s]+$/, "")).filter(Boolean).join(", ");
  shots = shots.map(shotAsWritten);
  // What happens in a shot is that shot's own sound.
  const own = shots.flatMap((shot) => {
    const clip = clips.get(shot.id);
    const text = clip && !clip.ownSound ? clean(shot.spec?.sound?.sfx ?? []) : "";
    return text ? [{ shotId: shot.id, shotIndex: shot.index, clipAssetId: clip!.assetId, text, durationSec: shot.durationSec, clipSec: clip!.seconds }] : [];
  });
  // What is heard in a place is one bed for every silent shot set there: made once, on the first of them, and laid
  // under all of them in turn. A bed made per shot sounded like a new room at each cut.
  const beds = (memory?.places ?? []).flatMap((place) => {
    if (!place.sound?.trim()) return [];
    const there = shots.filter((shot) => { const clip = clips.get(shot.id); return clip && !clip.ownSound && onePlace(memory?.places ?? [], shot.spec?.setting ?? "", "")[0]?.name === place.name; });
    const first = there[0];
    return first ? [{ shotId: first.id, shotIndex: first.index, clipAssetId: clips.get(first.id)!.assetId, text: clean([place.sound]), durationSec: there.reduce((sum, shot) => sum + shot.durationSec, 0), clipSec: clips.get(first.id)!.seconds, place: place.name, shots: there.map((shot) => shot.id) }] : [];
  });
  return [...own, ...beds];
}

/** The newest finished effects for this exact clip and sound line. A new take or a changed line needs new ones. */
function effectsFor(jobs: readonly Job<EditPayload>[], line: EffectLine): { assetId: string } | null {
  const hit = jobs.find((job) => job.status === "succeeded" && job.payload.planner?.use === "effects" && job.payload.planner.shotId === line.shotId && job.payload.assetId === line.clipAssetId && job.payload.prompt === line.text);
  const result = hit?.result as EditResult | null | undefined;
  return result?.assetId ? { assetId: result.assetId } : null;
}

/** What the ambience and effects still need, for the Dock and its estimate. Nothing while the project has them off. */
export async function effectsStatus(opts: { ownerId: string; project: Project; shots: readonly Shot[]; queue: JobQueue }) {
  if (!projectSound(opts.project.world).effects) return { lines: 0, missing: [] as EffectLine[] };
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = effectLines(opts.shots, await currentClips(opts.queue, opts.ownerId, opts.shots), memory);
  const jobs = lines.length ? await plannerEdits(opts.queue, opts.ownerId, opts.project.id) : [];
  const missing = lines.filter((line) => !effectsFor(jobs, line) && !waiting(jobs, "effects", line.shotId, line.place ? 1 : 0));
  return { lines: lines.length, missing };
}

/** One sound-effects job per silent clip still without its ambience and effects. */
export async function enqueuePlannerEffects(opts: SoundOpts): Promise<Job<EditPayload>[]> {
  if (!projectSound(opts.project.world).effects) throw invalidInput("Ambience and effects are off for this short.", "Turn them on in Plan options.");
  const status = await effectsStatus({ ownerId: opts.ownerId, project: opts.project, shots: await allShotsOf(opts.repository, opts.project.id), queue: opts.queue });
  if (!status.missing.length) throw invalidInput("Every clip without its own sound has its ambience.", "");
  await assertEditSteps({ op: "sfx", items: status.missing.map((line) => ({ label: line.place ?? `Shot ${line.shotIndex + 1}`, assetId: line.clipAssetId })), repository: opts.repository, settings: opts.settings, secrets: opts.secrets });
  const out: Job<EditPayload>[] = [];
  for (const line of status.missing) {
    out.push(await enqueueEditJob({
      ownerId: opts.ownerId, groupId: opts.groupId, batch: true,
      body: { op: "sfx", assetId: line.clipAssetId, prompt: line.text, durationSec: line.durationSec, name: line.place ? `${line.place} ambience` : `Shot ${line.shotIndex + 1} sound`, planner: { projectId: opts.project.id, shotId: line.shotId, use: "effects", line: line.place ? 1 : 0 } },
      queue: opts.queue, repository: opts.repository, settings: opts.settings, secrets: opts.secrets, hash: opts.hash,
    }));
  }
  return out;
}

/** What the voice track still needs, for the Dock and its estimate. */
export async function voiceStatus(opts: { ownerId: string; project: Project; shots: readonly Shot[]; queue: JobQueue }) {
  const sound = projectSound(opts.project.world);
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = sound.talking === "voice" ? voiceLines(opts.shots, memory, sound.narratorVoiceId) : [];
  const jobs = await plannerEdits(opts.queue, opts.ownerId, opts.project.id);
  return {
    lines: lines.length,
    missing: lines.filter((line) => !voiceFor(jobs, line) && !waiting(jobs, "voice", line.shotId, line.line)),
    working: jobs.some((job) => job.status === "queued" || job.status === "running"),
    words: lines.reduce((n, line) => n + line.text.length, 0),
    /** Lines whose speaker has no voice: the speech model would use its own default for them. */
    defaults: lines.filter((line) => !line.voiceId).length,
    /** Words a second across the voices already made, so a length guessed before a voice exists is guessed at its pace. */
    pace: voicePace(lines, jobs),
  };
}

/** How fast the short's voices speak, measured on the lines already made. Null until one is. */
export function voicePace(lines: readonly VoiceLine[], jobs: readonly Job<EditPayload>[]): number | null {
  let words = 0, ms = 0;
  for (const line of lines) {
    const voice = voiceFor(jobs, line);
    if (!voice?.durationMs) continue;
    words += spokenWords(line.text);
    ms += voice.durationMs;
  }
  return words >= 3 && ms > 0 ? Math.round((words / (ms / 1000)) * 100) / 100 : null;
}

/** The pace of a project's finished voices, for sizing its spoken shots when it is planned again. */
export async function projectVoicePace(opts: { ownerId: string; project: Project; queue: JobQueue; repository: Repository }): Promise<number | null> {
  const sound = projectSound(opts.project.world);
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  return voicePace(voiceLines(await allShotsOf(opts.repository, opts.project.id), memory, sound.narratorVoiceId), await plannerEdits(opts.queue, opts.ownerId, opts.project.id));
}

/**
 * A voice for every speaker and the narrator, chosen when the plan is made and again before voices are made: from the
 * speech model's own list, else its playbook's named set. A voice the person picked is never replaced; two speakers never
 * share one while the model offers enough. Who shares a voice, and who has none (the model's default), is returned so the
 * screen says it.
 */
export async function ensureProjectVoices(opts: { project: Project; shots: readonly Shot[]; repository: Repository; settings: SettingsStore; secrets: SecretBox; clock?: Clock }): Promise<{ project: Project; shared: string[]; unset: string[] }> {
  const sound = projectSound(opts.project.world);
  const none = { project: opts.project, shared: [] as string[], unset: [] as string[] };
  if (sound.talking !== "voice") return none;
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory!;
  const lines = voiceLines(opts.shots, memory, sound.narratorVoiceId);
  if (!lines.length) return none;
  const choices = await readSpeechChoices({ settings: opts.settings, secrets: opts.secrets });
  const offered = new Set(choices.voices.map((voice) => voice.id));
  // A voice Riff chose for another speech model is chosen again; a voice the person chose stays whatever the model lists.
  const stale = (id: string | undefined, by: "plan" | undefined) => Boolean(id) && by === "plan" && offered.size > 0 && !offered.has(id!);
  const asks = new Map<string, { key: string; name: string; about: string; narrator?: boolean; voiceId?: string }>();
  for (const line of lines) {
    const person = speakerOf(memory, line.who);
    if (person) { if (!asks.has(person.id)) asks.set(person.id, { key: person.id, name: person.name, about: `${person.name} ${person.description} ${person.voice ?? ""}`, ...(person.voiceId && !stale(person.voiceId, person.voiceBy) ? { voiceId: person.voiceId } : {}) }); }
    else if (NARRATOR.test(line.who)) { if (!asks.has("narrator")) asks.set("narrator", { key: "narrator", name: "The narrator", about: "narrator storyteller", narrator: true, ...(sound.narratorVoiceId ? { voiceId: sound.narratorVoiceId } : {}) }); }
    else if (!asks.has(`who:${line.who.toLowerCase()}`)) asks.set(`who:${line.who.toLowerCase()}`, { key: `who:${line.who.toLowerCase()}`, name: line.who || "A speaker", about: line.who, voiceId: "" });
  }
  const speakers = [...asks.values()];
  // Someone who speaks but is not in the cast has nowhere to keep a voice: they are named, not given one silently.
  const loose = speakers.filter((row) => row.key.startsWith("who:"));
  const picked = assignVoices(speakers.filter((row) => !row.key.startsWith("who:")), choices.voices);
  const nameOf = (key: string) => asks.get(key)?.name ?? key;
  const cast = memory.cast.map((item) => { const id = picked.voiceOf.get(item.id); return id && id !== item.voiceId ? { ...item, voiceId: id, voiceBy: "plan" as const } : item; });
  const narrator = picked.voiceOf.get("narrator") ?? sound.narratorVoiceId;
  const changed = cast.some((item, i) => item !== memory.cast[i]) || narrator !== sound.narratorVoiceId;
  const result = { shared: picked.shared.map(nameOf), unset: [...picked.unset, ...loose.map((row) => row.key)].map(nameOf) };
  if (!changed) return { project: opts.project, ...result };
  const world = { ...opts.project.world, memory: { ...memory, cast, revision: memory.revision + 1 }, sound: { ...(opts.project.world.sound ?? DEFAULT_SOUND), narratorVoiceId: narrator } };
  const project = { ...opts.project, world, updatedAt: iso((opts.clock ?? systemClock).now()) };
  await opts.repository.saveProject(project);
  return { project, ...result };
}

/**
 * Length follows the voice in a shot of one view: a talking shot whose voices exist and whose clip does not is set to its speech
 * plus a breath either side, in whole seconds (the route then fits that to a length the model makes), and keeps exactly that
 * much in the cut. A shot told angle by angle is a scene that somebody speaks in: it keeps the time its angles were given, and is
 * only made longer where its voices need more. A clip already made keeps its length; a pasted script keeps its timing; a
 * format cut to a track and a shot drawn from a layout keep theirs.
 */
export async function fitShotsToVoices(opts: { ownerId: string; project: Project; shots: readonly Shot[]; queue: JobQueue; repository: Repository; clock?: Clock }): Promise<Shot[]> {
  const sound = projectSound(opts.project.world);
  const shots = [...opts.shots];
  if (sound.talking !== "voice" || opts.project.world.script?.text?.trim() || planTemplate(opts.project.world.format)?.sound === "track") return shots;
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = voiceLines(shots, memory, sound.narratorVoiceId);
  if (!lines.length) return shots;
  const jobs = await plannerEdits(opts.queue, opts.ownerId, opts.project.id);
  for (const [i, shot] of shots.entries()) {
    if (shot.latestGenerationId || shot.spec?.blocking) continue;
    const here = lines.filter((row) => row.shotId === shot.id);
    const made = here.map((row) => voiceFor(jobs, row)?.durationMs ?? 0);
    if (!here.length || made.some((ms) => !(ms > 0))) continue;
    const seconds = shot.spec?.angles?.length ? Math.max(shot.durationSec, voicedSeconds(made)) : voicedSeconds(made);
    if (shot.spec?.angles?.length) {
      if (seconds !== shot.durationSec) shots[i] = await opts.repository.updateShot(shot.id, { durationSec: seconds, updatedAt: iso((opts.clock ?? systemClock).now()) });
      continue;
    }
    // The clip is made in whole seconds; the cut keeps the speech and a breath either side, so the line is never left
    // hanging in the rest. A trim the person set is theirs and stays.
    const kept = shot.trimInMs === 0 && voicedMs(made) < seconds * 1000 ? voicedMs(made) : null;
    const ownTrim = shot.trimInMs !== 0 || (shot.trimOutMs !== null && shot.trimOutMs !== kept && shot.durationSec === seconds);
    if (seconds > 0 && (seconds !== shot.durationSec || (!ownTrim && shot.trimOutMs !== kept))) shots[i] = await opts.repository.updateShot(shot.id, { durationSec: seconds, ...(ownTrim ? {} : { trimOutMs: kept }), updatedAt: iso((opts.clock ?? systemClock).now()) });
  }
  return shots;
}

type SoundOpts = { ownerId: string; project: Project; groupId: string; consent: boolean; queue: JobQueue; repository: Repository; settings: SettingsStore; secrets: SecretBox; hash: HashFactory; /** The cast's saved voices: a line is spoken in its speaker's. */ voices?: import("../voice/voice-store.js").VoiceStore };

async function allShotsOf(repository: Repository, projectId: string): Promise<Shot[]> {
  const items: Shot[] = [];
  let cursor: string | undefined;
  do {
    const page = await repository.listShots(projectId, { limit: 200, cursor });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

/** One speech job per spoken line still without a voice. Each person keeps one voice, so they sound the same in every shot. */
export async function enqueuePlannerVoices(opts: SoundOpts): Promise<Job<EditPayload>[]> {
  if (!opts.consent) throw invalidInput("Confirm the voices are listed for anyone to use, or yours.", VOICE_CONSENT_LINE);
  const sound = projectSound(opts.project.world);
  if (sound.talking !== "voice") throw invalidInput("This short uses the video model's own sound.", "Change it in Plan options to make a voice track.");
  const shots = await allShotsOf(opts.repository, opts.project.id);
  // Every speaker has their voice before a line is made, so nobody is read in a default nobody chose.
  const voiced = await ensureProjectVoices({ project: opts.project, shots, repository: opts.repository, settings: opts.settings, secrets: opts.secrets });
  const status = await voiceStatus({ ownerId: opts.ownerId, project: voiced.project, shots, queue: opts.queue });
  if (!status.lines) throw invalidInput("No shot has a spoken line.", "Write a line in quotes in a shot's prompt.");
  if (!status.missing.length) throw invalidInput("Every line has a voice.", "");
  await assertEditSteps({ op: "speech", items: status.missing.map((line) => ({ label: `Shot ${line.shotIndex + 1}`, text: line.text })), repository: opts.repository, settings: opts.settings, secrets: opts.secrets });
  const out: Job<EditPayload>[] = [];
  const castMemory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  for (const line of status.missing) {
    // The speaker's saved voice goes with the line, for a speech model that can match a sound.
    const person = speakerOf(castMemory, line.who);
    const sample = person && opts.voices ? (await opts.voices.get(opts.ownerId, voiceKey(person, opts.project.id)))?.assetId : null;
    out.push(await enqueueEditJob({
      ownerId: opts.ownerId, groupId: opts.groupId, batch: true,
      body: { op: "speech", text: line.text, voiceId: line.voiceId, ...(line.delivery ? { delivery: line.delivery } : {}), ...(line.voiceNote ? { voiceNote: line.voiceNote } : {}), ...(line.before ? { before: line.before } : {}), ...(sample ? { voiceSampleAssetId: sample } : {}), consent: true, name: `Shot ${line.shotIndex + 1} voice`, planner: { projectId: opts.project.id, shotId: line.shotId, use: "voice", line: line.line } },
      queue: opts.queue, repository: opts.repository, settings: opts.settings, secrets: opts.secrets, hash: opts.hash,
    }));
  }
  return out;
}

/** The HD clip of a shot from the newest finished HD run. */
async function hdClips(queue: JobQueue, ownerId: string, projectId: string): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  let cursor: string | undefined;
  const rows: Job[] = [];
  do {
    const page = await queue.list({ ownerId, kind: ["video"] }, { limit: 200, cursor });
    rows.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  for (const job of rows) {
    const p = job.payload as VideoPayload;
    const assetId = (job.result as { assetId?: string } | null)?.assetId;
    if (job.status !== "succeeded" || p.projectId !== projectId || p.quality !== "final" || !p.shotId || !assetId || out.has(p.shotId)) continue;
    out.set(p.shotId, assetId);
  }
  return out;
}

/** A talking shot's lip sync target: the clip the cut uses now (its HD clip once there is one, else its draft) and its voice. */
export type LipSyncTarget = { shotId: string; shotIndex: number; clipAssetId: string; voiceAssetId: string; /** The voice's length, to place it inside the clip. */ voiceMs: number | null; /** What it says. */ said: VoiceLine; hd: boolean; /** A lip sync of this clip and voice already failed, was stopped or cut the clip short: only the person starts it again. */ tried: boolean; /** The last one finished but cut the clip short, so the same request is made afresh. */ again: boolean };

/**
 * What lip sync still needs. It runs on each talking shot's current clip: the draft while the short is a draft, the HD
 * clip once HD is made. A shot is due when its current clip has a voice and no finished or running lip sync with it.
 */
export async function lipSyncStatus(opts: { ownerId: string; project: Project; shots: readonly Shot[]; queue: JobQueue }): Promise<{ talking: number; missing: LipSyncTarget[]; synced: number }> {
  const sound = projectSound(opts.project.world);
  if (sound.talking !== "voice") return { talking: 0, missing: [], synced: 0 };
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = voiceLines(opts.shots, memory, sound.narratorVoiceId);
  const jobs = await plannerEdits(opts.queue, opts.ownerId, opts.project.id);
  const hd = await hdClips(opts.queue, opts.ownerId, opts.project.id);
  const drafts = await currentClips(opts.queue, opts.ownerId, opts.shots);
  const missing: LipSyncTarget[] = [];
  let talking = 0, synced = 0;
  for (const shot of opts.shots) {
    const line = talksToCamera(lines, shot);
    if (!line) continue;
    talking++;
    const clip = hd.get(shot.id) ?? drafts.get(shot.id)?.assetId;
    const voice = voiceFor(jobs, line);
    if (!clip || !voice) continue;
    if (jobs.some((job) => wholeSync(job) && job.payload.assetId === clip && job.payload.secondAssetId === voice.assetId)) { synced++; continue; }
    const cut = jobs.some((job) => job.status === "succeeded" && job.payload.planner?.use === "lipsync" && job.payload.assetId === clip && job.payload.secondAssetId === voice.assetId);
    if (waiting(jobs, "lipsync", shot.id)) continue;
    const tried = jobs.some((job) => (job.status === "failed" || job.status === "cancelled") && job.payload.planner?.use === "lipsync" && job.payload.assetId === clip && job.payload.secondAssetId === voice.assetId);
    missing.push({ shotId: shot.id, shotIndex: shot.index, clipAssetId: clip, voiceAssetId: voice.assetId, voiceMs: voice.durationMs, said: line, hd: hd.has(shot.id), tried: tried || cut, again: cut });
  }
  return { talking, missing, synced };
}

/**
 * A finished lip sync that kept its whole clip. One that came back shorter than the clip it was made from lost the end of
 * the shot's action (a model that cuts the clip to its sound), so it does not count: the shot keeps its clip and is synced
 * again.
 */
function wholeSync(job: Job<EditPayload>): boolean {
  if (job.status !== "succeeded" || job.payload.planner?.use !== "lipsync") return false;
  const made = (job.result as EditResult | null | undefined)?.durationMs;
  const from = job.payload.durationSec;
  return !(typeof made === "number" && typeof from === "number" && from > 0 && made < from * 1000 - 250);
}

/** Whether this short has been lip synced before: its clips made since then are synced again without asking. */
export async function lipSyncChosen(queue: JobQueue, ownerId: string, projectId: string): Promise<boolean> {
  return (await plannerEdits(queue, ownerId, projectId)).some((job) => job.status === "succeeded" && job.payload.planner?.use === "lipsync" && job.payload.consent === true);
}

/** One lip sync job per talking shot whose current clip is not synced yet: one person on screen saying one line. */
/**
 * Whether Riff syncing a short's clips on its own would start any lip sync now, worked out the same way and without starting
 * it: the short was lip synced, and a talking shot has a clip that is not synced and was never tried.
 */
export async function lipSyncWouldRun(opts: { ownerId: string; projectId: string; queue: JobQueue; repository: Repository }): Promise<boolean> {
  if (!(await lipSyncChosen(opts.queue, opts.ownerId, opts.projectId))) return false;
  const project = await opts.repository.getProject(opts.projectId);
  if (!project || project.ownerId !== opts.ownerId) return false;
  const status = await lipSyncStatus({ ownerId: opts.ownerId, project, shots: await allShotsOf(opts.repository, project.id), queue: opts.queue });
  return status.missing.some((row) => !row.tried);
}

export async function enqueuePlannerLipSync(opts: SoundOpts & { /** Riff syncing a new clip on its own: never one that already failed. */ auto?: boolean }): Promise<Job<EditPayload>[]> {
  if (!opts.consent) throw invalidInput("Confirm the faces and voices are yours or used with permission.", VOICE_CONSENT_LINE);
  const shots = await allShotsOf(opts.repository, opts.project.id);
  const status = await lipSyncStatus({ ownerId: opts.ownerId, project: opts.project, shots, queue: opts.queue });
  if (opts.auto) status.missing = status.missing.filter((row) => !row.tried);
  if (!status.missing.length) throw invalidInput("No talking shot needs lip sync.", status.talking ? "Make the clips and the voices first." : "Write a line in quotes in a shot's prompt.");
  await assertEditSteps({ op: "lipsync", items: status.missing.map((row) => ({ label: `Shot ${row.shotIndex + 1}`, assetId: row.clipAssetId })), repository: opts.repository, settings: opts.settings, secrets: opts.secrets });
  const out: Job<EditPayload>[] = [];
  for (const row of status.missing) {
    // The voice starts where the line starts in the shot (a breath in, or with the angle it is said in), and is laid into a
    // sound as long as the clip, so the clip keeps its length whatever the model does with a shorter sound.
    const clipMs = Math.round(((await opts.repository.getAsset(row.clipAssetId))?.durationSec ?? 0) * 1000);
    const voiceMs = row.voiceMs ?? Math.round(((await opts.repository.getAsset(row.voiceAssetId))?.durationSec ?? 0) * 1000);
    out.push(await enqueueEditJob({
      ownerId: opts.ownerId, groupId: opts.groupId, batch: true,
      body: { op: "lipsync", assetId: row.clipAssetId, secondAssetId: row.voiceAssetId, audioStartMs: voiceStarts(shots.find((shot) => shot.id === row.shotId), [row.said], [voiceMs], clipMs)[0]!, consent: true, name: `Shot ${row.shotIndex + 1} lip sync`, planner: { projectId: opts.project.id, shotId: row.shotId, use: "lipsync", line: 0 } },
      ...(row.again ? { again: true } : {}),
      queue: opts.queue, repository: opts.repository, settings: opts.settings, secrets: opts.secrets, hash: opts.hash,
    }));
  }
  return out;
}

/** Each clip (draft or HD) that has a finished lip sync, swapped for the synced clip. */
export async function lipSyncedClips(opts: { ownerId: string; projectId: string; queue: JobQueue; clips: StitchFrozenClip[] }): Promise<{ clips: StitchFrozenClip[]; /** Shots whose synced clip carries its own voice (synced before voices were placed). */ synced: Set<string>; /** Shots whose voice was placed in the clip: where it starts. The clip is muted and the voice plays from the voice track, like every other voice. */ placed: Map<string, number> }> {
  const jobs = await plannerEdits(opts.queue, opts.ownerId, opts.projectId);
  const synced = new Set<string>();
  const placed = new Map<string, number>();
  const clips = opts.clips.map((clip) => {
    const hit = jobs.find((job) => wholeSync(job) && job.payload.planner?.shotId === clip.shotId && job.payload.assetId === clip.assetId);
    const assetId = (hit?.result as EditResult | null | undefined)?.assetId;
    if (!assetId) return clip;
    // Placed only when the worker really laid the voice out; one synced as it came carries its own voice.
    const at = (hit!.result as EditResult).audioStartMs;
    if (typeof at === "number") { placed.set(clip.shotId, at); return { ...clip, assetId, volume: 0 }; }
    synced.add(clip.shotId);
    return { ...clip, assetId };
  });
  return { clips, synced, placed };
}

/**
 * The sound laid over a Planner cut: each line's voice where it is said (one after another from its shot's start, or with the angle
 * it is said in), then the music.
 * Music is lowered under voices unless it is the format's own track. A lip-synced clip already carries its voice.
 */
export async function plannerTracks(opts: { ownerId: string; project: Project; clips: readonly StitchFrozenClip[]; queue: JobQueue; repository: Repository; synced?: ReadonlySet<string>; placed?: ReadonlyMap<string, number> }): Promise<StitchFrozenMusic[]> {
  const sound = projectSound(opts.project.world);
  const shots = await allShotsOf(opts.repository, opts.project.id);
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = sound.talking === "voice" ? voiceLines(shots, memory, sound.narratorVoiceId) : [];
  const effects = sound.effects ? effectLines(shots, await currentClips(opts.queue, opts.ownerId, shots), memory) : [];
  const jobs = lines.length || effects.length ? await plannerEdits(opts.queue, opts.ownerId, opts.project.id) : [];
  const out: StitchFrozenMusic[] = [];
  let at = 0;
  // Where the last voice ends, so a line that leads into its cut never talks over the one before.
  let voiceEnd = 0;
  // How far into each place's bed the cut has played.
  const bedAt = new Map<string, number>();
  for (const [clipIndex, clip] of opts.clips.entries()) {
    const asset = await opts.repository.getAsset(clip.assetId);
    const sourceMs = clip.sourceDurationMs ?? Math.round((asset?.durationSec ?? 0) * 1000);
    const lengthMs = Math.max(0, (clip.outMs ?? sourceMs) - clip.inMs);
    const here = lines.filter((row) => row.shotId === clip.shotId && !opts.synced?.has(clip.shotId));
    // The shot's speech starts a breath in, not on the first frame; a synced clip's voice starts where it was synced.
    const synced = opts.placed?.get(clip.shotId), fixed = synced === undefined ? undefined : Math.max(0, synced - clip.inMs), scene = shots.find((shot) => shot.id === clip.shotId), inAngles = Boolean(scene?.spec?.angles?.length);
    const lengths = here.map((row) => voiceFor(jobs, row)?.durationMs ?? 0);
    // The angles were timed over the whole clip, and the cut may have left some of its start or its end off.
    const starts = inAngles ? voiceStarts(scene, here, lengths, sourceMs, clip.outMs ?? sourceMs).map((from) => Math.max(0, from - clip.inMs)) : voiceStarts(scene, here, lengths, lengthMs);
    const lineIn = fixed ?? starts[0] ?? 0;
    let inShot = lineIn;
    for (const [n, line] of here.entries()) {
      if (inAngles && fixed === undefined) inShot = Math.max(inShot, starts[n]!);
      const voice = voiceFor(jobs, line);
      const audio = voice ? await opts.repository.getAsset(voice.assetId) : null;
      // A voice whose length could not be read still plays; it is given the rest of its shot.
      const known = voice?.durationMs ?? Math.round((audio?.durationSec ?? 0) * 1000);
      const durationMs = known > 0 ? known : Math.max(1, lengthMs - inShot);
      if (!voice || !audio) continue;
      // Sound across the cut, always: the first line of a shot starts a moment early, under the end of the shot before.
      const lead = sound.splitEdits && fixed === undefined && clipIndex > 0 && inShot === lineIn && lineIn <= LINE_BREATH_MS ? Math.min(SPLIT_LEAD_MS + lineIn, Math.max(0, at + lineIn - voiceEnd - LINE_GAP_MS)) : 0;
      const startMs = Math.round(at + inShot - lead);
      // A voice from the speech model is dry: it takes the short voice chain in the mix. Where its speech was measured rides along for the captions.
      out.push({ id: `voice-${clip.shotId}-${line.line}`, assetId: voice.assetId, storageKey: audio.storageKey, title: `${line.who || "Voice"}`, sourceDurationMs: durationMs, trimInMs: 0, trimOutMs: null, startMs, volume: 1, role: "voice", chain: true, ...(voice.speech ? { speech: voice.speech } : {}) });
      voiceEnd = startMs + durationMs;
      inShot += durationMs + LINE_GAP_MS;
    }
    // The place's bed carries on under each of its shots from where the last one left it, round again when it runs out.
    const placed = effects.find((row) => row.place && row.shots?.includes(clip.shotId));
    const placeMade = placed ? effectsFor(jobs, placed) : null;
    const room = placeMade ? await opts.repository.getAsset(placeMade.assetId) : null;
    const roomMs = Math.round((room?.durationSec ?? 0) * 1000);
    if (room && placed && roomMs > 200) {
      let left = lengthMs, pos = (bedAt.get(placed.place!) ?? 0) % roomMs, startMs = Math.round(at), piece = 0;
      while (left > 0 && piece < 6) {
        const take = Math.min(left, roomMs - pos);
        if (take >= 40) out.push({ id: `ambience-${clip.shotId}-${piece}`, assetId: room.id, storageKey: room.storageKey, title: "Ambience", sourceDurationMs: roomMs, trimInMs: pos, trimOutMs: pos + take, startMs, volume: EFFECTS_VOLUME, role: "effects", duck: true });
        left -= take; startMs += take; pos = (pos + take) % roomMs; piece++;
      }
      bedAt.set(placed.place!, (bedAt.get(placed.place!) ?? 0) + lengthMs);
    }
    // A silent clip's ambience and effects play under its kept part, lowered while anyone speaks.
    const effect = effects.find((row) => !row.place && row.shotId === clip.shotId && row.clipAssetId === clip.assetId);
    const made = effect ? effectsFor(jobs, effect) : null;
    const bed = made ? await opts.repository.getAsset(made.assetId) : null;
    const bedMs = Math.round((bed?.durationSec ?? 0) * 1000);
    if (bed && bedMs > clip.inMs) {
      out.push({ id: `effects-${clip.shotId}`, assetId: bed.id, storageKey: bed.storageKey, title: "Ambience", sourceDurationMs: bedMs, trimInMs: clip.inMs, trimOutMs: Math.min(bedMs, clip.inMs + lengthMs), startMs: Math.round(at), volume: EFFECTS_VOLUME, role: "effects", duck: true });
    }
    at += lengthMs;
  }
  // A bed made by the Music model, when it is on and no track was chosen: under the whole cut, lowered under voices,
  // round again when it is shorter than the cut.
  const madeMusic = !sound.music && sound.makeMusic ? (await musicStatus({ ownerId: opts.ownerId, project: opts.project, shots, queue: opts.queue })).made : null;
  const bedTrack = madeMusic ? await opts.repository.getAsset(madeMusic.assetId) : null;
  const bedTrackMs = Math.round((bedTrack?.durationSec ?? 0) * 1000);
  if (bedTrack && bedTrackMs > 200 && at > 0) {
    for (let startMs = 0, piece = 0; startMs < at && piece < 8; startMs += bedTrackMs, piece++) {
      const take = Math.min(bedTrackMs, Math.round(at) - startMs);
      if (take >= 40) out.push({ id: piece ? `music-${piece}` : "music", assetId: bedTrack.id, storageKey: bedTrack.storageKey, title: "Music", sourceDurationMs: bedTrackMs, trimInMs: 0, trimOutMs: take < bedTrackMs ? take : null, startMs, volume: MADE_MUSIC_VOLUME, role: "music", duck: true });
    }
  }
  if (sound.music) {
    const track = await opts.repository.getAsset(sound.music.assetId);
    const sourceMs = Math.round((track?.durationSec ?? 0) * 1000);
    if (track && track.ownerId === opts.ownerId && sourceMs > 0) {
      const ownTrack = planTemplate(opts.project.world.format)?.sound === "track";
      out.push({ id: "music", assetId: track.id, storageKey: track.storageKey, title: track.name || "Music", sourceDurationMs: sourceMs, trimInMs: 0, trimOutMs: at > 0 && at < sourceMs ? Math.round(at) : null, startMs: 0, volume: ownTrack ? 1 : Math.min(sound.music.volume, 0.6), role: "music", duck: !ownTrack });
    }
  }
  return out;
}

/** Changes whenever a voice, a synced clip or the music changes, so the cut is joined again. */
export function soundKey(tracks: readonly StitchFrozenMusic[], hash: HashFactory): string {
  return tracks.length ? hashJson(tracks.map((row) => [row.id, row.assetId, row.startMs, row.volume]) as never, hash()).slice(0, 16) : "";
}

export type SpeechChoices = { voices: VoiceChoice[]; /** A name outside the list may be typed. */ typed: boolean; /** The voice the model uses when none is sent, when its schema says. */ defaultVoice: string | null; /** The model takes a voice at all. */ takesVoice: boolean };
const voiceCache = new Map<string, { at: number; choices: SpeechChoices }>();
const NO_VOICES: SpeechChoices = { voices: [], typed: false, defaultVoice: null, takesVoice: false };

/** Tests: forget what was read. */
export function forgetSpeechChoices(): void { voiceCache.clear(); }

/**
 * The voices on offer for the speech model, cached for five minutes: its schema's own list, else its playbook's named
 * set, else none (a name is typed). Empty when the model cannot be read.
 */
export async function readSpeechChoices(opts: { settings: SettingsStore; secrets: SecretBox; /** A speech model picked for one voiceover: its own voices. */ model?: unknown }): Promise<SpeechChoices> {
  const { roles } = rolesWithPick(opts.settings, "speech", opts.model);
  const key = String(roles.speech ?? "");
  const hit = voiceCache.get(key);
  if (hit && Date.now() - hit.at < 300_000) return hit.choices;
  let choices = NO_VOICES;
  try {
    const { client, pick } = clientForRole({ roles, role: "speech", getKey: (kind) => opts.secrets.getText(kind) });
    choices = voiceChoices((await loadRoleModel(client, pick)).schema, pick.id);
  } catch { choices = NO_VOICES; }
  voiceCache.set(key, { at: Date.now(), choices });
  return choices;
}

/** The ids of those voices, for the cast's voice picker. */
export async function readSpeechVoices(opts: { settings: SettingsStore; secrets: SecretBox }): Promise<string[]> {
  return (await readSpeechChoices(opts)).voices.map((voice) => voice.id).slice(0, 60);
}

const CAPTION = { x: 0.5, y: 0.82, size: 0.05, color: "#ffffff" } as const;
/** How a caption is drawn, also for captions placed when the cut is joined. */
export const CAPTION_STYLE = CAPTION;
/** The end card sits in the band the captions use, clear of the middle of the frame where the face and the product are. */
const END_CARD = { x: 0.5, y: 0.8, size: 0.06, color: "#ffffff" } as const;
/** How long the end card is held, and the least it needs to be read. */
export { endCardStart, END_CARD_MS, END_CARD_MIN_MS };
/** One place is kept for the end card. */
export const MAX_CLIP_TEXTS = MAX_TEXTS;

/**
 * Captions and the end card as text on the clips, never drawn by a model. Each voice line is shown in short pieces while it
 * is spoken; the end card sits on the last 2.5 s of the last clip. Clips keep any text they already had.
 */
export async function withPlannerText(opts: { project: Project; clips: StitchFrozenClip[]; tracks: readonly StitchFrozenMusic[]; repository: Repository; synced?: ReadonlySet<string>; placed?: ReadonlyMap<string, number> }): Promise<StitchFrozenClip[]> {
  const sound = projectSound(opts.project.world);
  const profile = planTemplate(opts.project.world.format);
  const captions = sound.captions ?? profile?.captions ?? false;
  const endCard = (sound.endCard ?? "").trim();
  if (!captions && !endCard) return opts.clips;
  const shots = await allShotsOf(opts.repository, opts.project.id);
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = voiceLines(shots, memory, sound.narratorVoiceId);
  let at = 0;
  const out: StitchFrozenClip[] = [];
  for (const [index, clip] of opts.clips.entries()) {
    const asset = await opts.repository.getAsset(clip.assetId);
    const sourceMs = clip.sourceDurationMs ?? Math.round((asset?.durationSec ?? 0) * 1000);
    const lengthMs = Math.max(0, (clip.outMs ?? sourceMs) - clip.inMs);
    const texts = [...(clip.texts ?? [])];
    if (captions && lengthMs > 0) {
      // A lip-synced clip carries its own voice, so its lines share the clip from the start.
      const own = lines.filter((row) => row.shotId === clip.shotId);
      const placed = opts.synced?.has(clip.shotId)
        ? own.map((line, i) => ({ line, startMs: at + Math.round((lengthMs * i) / own.length), sourceDurationMs: Math.round(lengthMs / own.length) }))
        : opts.tracks.filter((row) => row.role === "voice" && row.id.startsWith(`voice-${clip.shotId}-`)).flatMap((track) => { const line = own.find((row) => track.id === `voice-${row.shotId}-${row.line}`); return line ? [{ line, startMs: track.startMs, sourceDurationMs: track.sourceDurationMs, speech: track.speech }] : []; });
      for (const { line, ...track } of placed) {
        const pieces = captionPieces(line.text);
        // A line that starts before its cut is already being said when its clip begins: its captions keep the voice's
        // time, and the part said under the shot before is not shown late.
        const start = track.startMs - at;
        const span = Math.max(1, Math.min(track.sourceDurationMs, lengthMs - start));
        // Captions sit on the speech measured in the voice, so a pause in the voice is a pause on screen; a voice that
        // was never measured shares its span evenly, as before.
        const times = placeCaptions(pieces, (track as { speech?: Array<[number, number]> }).speech ?? [], span);
        pieces.forEach((text, i) => {
          const from = Math.max(0, Math.round(start + times[i]![0]));
          const to = Math.min(lengthMs, Math.round(start + times[i]![1]));
          if (to > from && texts.length < MAX_CLIP_TEXTS - 1) texts.push({ id: `caption-${line.line}-${i}`, text, startMs: from, endMs: to, ...CAPTION });
        });
      }
    }
    if (endCard && index === opts.clips.length - 1 && lengthMs > 0) {
      // The card goes on, then is timed against the captions in the one place that does it.
      const placed = placeEndCard([...texts, { id: END_CARD_ID, text: endCard, startMs: 0, endMs: lengthMs, ...END_CARD }], lengthMs);
      texts.length = 0;
      texts.push(...placed);
    }
    out.push(texts.length ? { ...clip, texts } : clip);
    at += lengthMs;
  }
  return out;
}

/** A made bed sits well under the voices. */
export const MADE_MUSIC_VOLUME = 0.35;

/**
 * The music bed the Music model makes for a short: on only when the person turned it on, no track is chosen and the
 * format does not bring its own track. One piece for the whole cut, asked for from the format, the genre and the shots'
 * mood. A piece already made for those words is reused: a longer or shorter cut trims or repeats it, and is not paid
 * for again.
 */
export async function musicStatus(opts: { ownerId: string; project: Project; shots: readonly Shot[]; queue: JobQueue }): Promise<{ on: boolean; due: boolean; made: { assetId: string } | null; working: boolean; seconds: number; brief: string }> {
  const sound = projectSound(opts.project.world);
  const profile = planTemplate(opts.project.world.format);
  const seconds = Math.ceil(opts.shots.reduce((sum, shot) => sum + shot.durationSec, 0));
  const moods = opts.shots.map((shot) => shot.mood).filter(Boolean);
  const mood = moods.sort((a, b) => moods.filter((m) => m === b).length - moods.filter((m) => m === a).length)[0] ?? null;
  const brief = musicBrief({ format: profile?.label ?? null, genre: opts.project.world.genre ?? null, mood });
  const on = sound.makeMusic === true && !sound.music && profile?.sound !== "track" && seconds > 0;
  if (!on) return { on: false, due: false, made: null, working: false, seconds, brief };
  const jobs = (await plannerEdits(opts.queue, opts.ownerId, opts.project.id)).filter((job) => job.payload.planner?.use === "music");
  const hit = jobs.find((job) => job.status === "succeeded" && job.payload.prompt === brief);
  const assetId = (hit?.result as EditResult | null | undefined)?.assetId;
  const working = jobs.some((job) => job.status === "queued" || job.status === "running");
  return { on: true, due: !assetId && !working, made: assetId ? { assetId } : null, working, seconds, brief };
}

/** One music job for the short's bed. */
export async function enqueuePlannerMusic(opts: SoundOpts): Promise<Job<EditPayload>> {
  const shots = await allShotsOf(opts.repository, opts.project.id);
  const status = await musicStatus({ ownerId: opts.ownerId, project: opts.project, shots, queue: opts.queue });
  if (!status.on) throw invalidInput("Making music is off for this short.", "Turn it on in Plan options, or choose a track.");
  if (status.made) throw invalidInput("This short has its music.", "");
  if (status.working) throw invalidInput("The music is being made.", "");
  return enqueueEditJob({
    ownerId: opts.ownerId, groupId: opts.groupId, batch: true,
    body: { op: "music", prompt: status.brief, durationSec: status.seconds, name: "Music", planner: { projectId: opts.project.id, shotId: shots[0]!.id, use: "music", line: 0 } },
    queue: opts.queue, repository: opts.repository, settings: opts.settings, secrets: opts.secrets, hash: opts.hash,
  });
}

/** Formats watched in a feed, where the voice is heard at once. */
const HOOK_FORMATS = new Set(["product-demo"]);

/**
 * A Planner cut's mix and what its sound is held to: the room tone under it (lower when clips bring their own sound,
 * none for a format with its own track or when the person turned it off), the loudness it leaves at, the lines of clips
 * that speak for themselves (captions are placed on their speech when the cut is joined), and the checks: every line
 * has a voice, every voiced mouth is synced, the first words come early in a hook format.
 */
export async function plannerMix(opts: { ownerId: string; project: Project; clips: readonly StitchFrozenClip[]; tracks: readonly StitchFrozenMusic[]; queue: JobQueue; repository: Repository; synced?: ReadonlySet<string>; placed?: ReadonlyMap<string, number> }): Promise<StitchMix> {
  const sound = projectSound(opts.project.world);
  const profile = planTemplate(opts.project.world.format);
  const shots = await allShotsOf(opts.repository, opts.project.id);
  const inCut = new Set(opts.clips.map((clip) => clip.shotId));
  const memory = opts.project.world.memory ?? parseWorld(opts.project.world).memory;
  const lines = voiceLines(shots, memory, sound.narratorVoiceId).filter((row) => inCut.has(row.shotId));
  const current = await currentClips(opts.queue, opts.ownerId, shots);
  const ownSound = (shotId: string) => current.get(shotId)?.ownSound === true;
  const voiced = (line: VoiceLine) => opts.tracks.some((row) => row.id === `voice-${line.shotId}-${line.line}`) || opts.synced?.has(line.shotId) === true;
  const voiceMode = sound.talking === "voice";
  const unvoiced = voiceMode ? lines.filter((line) => !voiced(line)).length : lines.filter((line) => !ownSound(line.shotId)).length;
  // One performance, one source: a voice laid over a mouth that was neither made with it nor synced to it.
  const unsynced = voiceMode ? shots.filter((shot) => inCut.has(shot.id) && talksToCamera(lines, shot) && voiced(talksToCamera(lines, shot)!) && !opts.synced?.has(shot.id) && !opts.placed?.has(shot.id)).length : 0;
  const captions = sound.captions ?? profile?.captions ?? false;
  // A clip that speaks for itself is measured at the join: for its captions when they are on, and always for when the
  // first word of the cut is heard.
  const spoken = !voiceMode ? (await Promise.all(opts.clips.map(async (clip, index) => {
    if (!ownSound(clip.shotId)) return [];
    const shot = shots.find((row) => row.id === clip.shotId), angles = shot ? shotAngles(shot) : [], dialogue = (shot?.spec?.sound?.dialogue ?? []).filter((row) => row.line.trim());
    // One view says nothing of when: its lines are heard for, as those of any other clip are.
    if (angles.length > 1 && dialogue.length) {
      // Cut between angles, the plan says when each of its lines comes. The angles were timed over the whole clip, and the cut may have left some of it off.
      const sourceMs = clip.sourceDurationMs ?? Math.round(((await opts.repository.getAsset(clip.assetId))?.durationSec ?? 0) * 1000), endMs = (clip.outMs ?? sourceMs) - clip.inMs;
      const kept = sourceMs > 0 ? lineTurns({ angles, dialogue }, sourceMs).flatMap(([from, to], i) => { const turn: [number, number] = [Math.max(0, from - clip.inMs), Math.min(endMs, to - clip.inMs)]; return turn[1] - turn[0] >= 200 ? [{ line: dialogue[i]!.line.trim(), turn }] : []; }) : [];
      if (kept.length) return [{ clip: index, lines: kept.map((row) => row.line), turns: kept.map((row) => row.turn), ...(captions ? {} : { caption: false }) }];
    }
    const said = lines.filter((row) => row.shotId === clip.shotId).map((row) => row.text);
    return said.length ? [{ clip: index, lines: said, ...(captions ? {} : { caption: false }) }] : [];
  }))).flat() : [];
  // The first word, not the first sound: a voice starts where its measured speech starts, else where it is laid.
  const voices = opts.tracks.filter((row) => row.role === "voice");
  const heard = firstSpeechMs(voices.map((row) => ({ startMs: row.startMs, speech: (row as { speech?: Array<[number, number]> }).speech ?? [] })));
  const voiceStarts = [...voices.filter((row) => !(row as { speech?: unknown[] }).speech?.length).map((row) => row.startMs), ...(heard === null ? [] : [heard])];
  const anyOwn = opts.clips.some((clip) => ownSound(clip.shotId));
  return {
    ...(sound.roomTone ? { roomTone: anyOwn ? ROOM_TONE_UNDER_SOUND : ROOM_TONE_LEVEL } : {}),
    loudness: PLATFORM_LOUDNESS_LUFS,
    check: { target: PLATFORM_LOUDNESS_LUFS, hook: presenterFormat(opts.project.world.format) || HOOK_FORMATS.has(opts.project.world.format ?? ""), firstVoiceMs: voiceStarts.length ? Math.min(...voiceStarts) : null, unvoiced, unsynced, silentByChoice: !sound.roomTone },
    ...(spoken.length ? { spoken } : {}),
  };
}
