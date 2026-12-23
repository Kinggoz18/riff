import type { Json } from "../json.js";
import { memoryToJson, parseMemory, parseScene, type ProjectMemory } from "../harness/memory.js";
import { parseReferenceUse } from "../validate.js";
import type { AspectRatio, ReferenceUse } from "../types.js";
import { planTemplate, type TalkingMode } from "./templates.js";
import { parseFilmModels, type FilmModels } from "./film-models.js";
import { isGenreId } from "./genres.js";

export type ShotCut = "continue" | "hard";

export type ProjectScene = {
  setting: string;
  lighting: string;
  props: string;
  colours: string;
  camera: string;
};

export type ProjectWorld = {
  variantOf?: string;
  variant?: { setting: "format" | "hook" | "length"; value: string };
  logline: string;
  story: string;
  scene: ProjectScene | null;
  format: string | null;
  /** The genre the person chose for the plan; absent lets the planner pick one from the brief. */
  genre?: string;
  defaults?: { references: ReferenceUse[]; stylePresetId: string | null };
  /** A pasted script, kept as written, with its length and any per-shot timing notes (by shot id). */
  script?: ProjectScript;
  /** Continue joins the person chose to keep despite a measured jump, as `shotId:takeId`. */
  keptJoins?: string[];
  /** What each attached scene picture shows, by asset id, so a re-plan does not describe it again. */
  sceneNotes?: Record<string, { summary: string; places: Array<{ name: string; what: string }> }>;
  /** Project memory; absent on old projects. */
  memory?: ProjectMemory;
  /** How the short sounds: who speaks and with what, and the music. Absent on old projects. */
  sound?: ProjectSound;
  /** The models this film is made on, where the person chose them for it. */
  models?: FilmModels;
  shots: PlannedWorldShot[];
};

/**
 * `talking`: `voice` makes a voice track (speech, then lip sync on the HD cut); `native` asks the video model for its own sound.
 * `music`: a Library sound laid under the cut; ducked under voices unless it is the format's track.
 */
/**
 * How a film speaks. `model` is every new film: the video model's own sound when it speaks, else a voice track and lip
 * sync, decided once for the whole film and kept (`modelSpeech`). `voice` and `native` are films saved while the route
 * was a choice: they keep it. A film never mixes routes: two routes give one person two voices.
 */
export type TalkingChoice = TalkingMode | "model";


export type ProjectSound = {
  talking: TalkingChoice;
  /** With "model": the route decided for this film from its video model. Kept once a clip is made, so the film never mixes routes. */
  modelSpeech?: "native" | "voice-track";
  music: { assetId: string; volume: number } | null;
  narratorVoiceId: string;
  /** Spoken lines shown on screen; null follows the format. */
  captions?: boolean | null;
  /** The written line the cut ends on; empty for none. */
  endCard?: string;
  /** Ambience and effects for clips with no sound of their own, made from each shot's sound line and its place's sound. On unless turned off (`soundBeds`). */
  effects?: boolean;
  /** A quiet room-tone bed made locally under the whole cut, so it never falls to dead silence. On unless turned off. */
  roomTone?: boolean;
  /** A shot's first line starts a moment before its cut, under the end of the shot before. */
  splitEdits?: boolean;
  /** Make a music bed with the Music model when no track is chosen. Off unless turned on; priced before it is made. */
  makeMusic?: boolean;
};

/** The sound of a film with nothing saved: it follows its video model, and has no music. */
export const DEFAULT_SOUND: ProjectSound = { talking: "model", music: null, narratorVoiceId: "" };

/**
 * How speech is made for this film. What was decided for the film wins (it is decided once); a film not decided yet
 * follows what its video model does (`speech`); with neither known it is a voice track, which any model can carry.
 */
export function effectiveTalking(sound: Pick<ProjectSound, "talking" | "modelSpeech">, speech?: "native" | "voice-track"): TalkingMode {
  if (sound.talking !== "model") return sound.talking;
  return (sound.modelSpeech ?? speech) === "native" ? "native" : "voice";
}

/**
 * What sits under a cut's voices: ambience for silent clips, and the room tone. Room tone is always on: it is free and
 * a cut should never drop to dead silence, so it is not a choice. Ambience is paid and on unless the person turned it
 * off where its price is shown. A format that plays its own track has no room tone, and no ambience unless asked for.
 */
export function soundBeds(world: { format?: string | null; sound?: ProjectSound | null }): { effects: boolean; roomTone: boolean } {
  const ownTrack = planTemplate(world.format)?.sound === "track";
  return { effects: world.sound?.effects ?? !ownTrack, roomTone: !ownTrack };
}

export function parseSound(raw: unknown): ProjectSound | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const music = rec.music && typeof rec.music === "object" && !Array.isArray(rec.music) ? (rec.music as Record<string, unknown>) : null;
  const volume = typeof music?.volume === "number" && Number.isFinite(music.volume) ? Math.min(2, Math.max(0, music.volume)) : 0.8;
  return {
    talking: rec.talking === "native" ? "native" : rec.talking === "voice" ? "voice" : "model",
    ...(rec.modelSpeech === "native" || rec.modelSpeech === "voice-track" ? { modelSpeech: rec.modelSpeech } : {}),
    music: music && typeof music.assetId === "string" && music.assetId ? { assetId: music.assetId, volume } : null,
    narratorVoiceId: typeof rec.narratorVoiceId === "string" ? rec.narratorVoiceId.slice(0, 80) : "",
    captions: typeof rec.captions === "boolean" ? rec.captions : null,
    endCard: typeof rec.endCard === "string" ? rec.endCard.replace(/\s+/g, " ").trim().slice(0, 80) : "",
    ...(typeof rec.effects === "boolean" ? { effects: rec.effects } : {}),
    ...(rec.roomTone === false ? { roomTone: false } : {}),
    ...(rec.splitEdits === true ? { splitEdits: true } : {}),
    ...(rec.makeMusic === true ? { makeMusic: true } : {}),
  };
}

export type ProjectScript = {
  text: string; scriptSec: number | null; notes: Record<string, string>;
  /** Which scene or paragraph of the text each shot was made from, by shot id, counted from 0. Absent on a plan with one shot for each, in order. */
  madeFrom?: Record<string, number>;
};

export type PlannedWorldShot = {
  prompt: string;
  durationSec: number;
  cameraPreset: string | null;
  mood: string;
  lighting: string;
  cut: ShotCut;
  references: ReferenceUse[];
};

/** What a copied project keeps and what it starts without, in the words the project menu shows. */
export const COPY_SAYS = "A copy keeps the brief, the cast, the look, the plan and its pictures, and the end card. It starts with no clips and no joined cut, and with the paid sound extras (ambience and effects, a made music bed) turned off.";

export function emptyWorld(): ProjectWorld {
  return parseWorld({ logline: "", story: "", scene: null, format: null, shots: [] });
}

export function parseWorld(raw: unknown): ProjectWorld {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return emptyWorld();
  const rec = raw as Record<string, unknown>;
  const format = typeof rec.format === "string" && rec.format.trim() ? rec.format.trim() : null;
  const shots = Array.isArray(rec.shots) ? rec.shots : [];
  const defaults = asDefaults(rec.defaults);
  const memory = parseMemory(rec.memory);
  {
    for (const use of defaults?.references ?? []) {
      if (use.role === "scene") {
        if (!memory.sceneReferences.some(row => row.source.id === use.source.id)) memory.sceneReferences.push(use);
        continue;
      }
      const key = use.characterSource ?? `${use.source.type}:${use.source.id}`;
      const existing = memory.cast.find(c => c.id === `cast_${key}` || c.references.some(r => (r.characterSource ?? `${r.source.type}:${r.source.id}`) === key));
      if (existing) {
        if (!existing.references.some(r => JSON.stringify(r) === JSON.stringify(use))) existing.references.push(use);
        continue;
      }
      memory.cast.push({ id: `cast_${key}`, name: use.character || `Character ${String.fromCharCode(65 + memory.cast.length)}`, kind: use.role === "object" ? "product" : "person", sourceId: use.source.id, references: [use], sheetAssetId: use.source.type === "asset" ? use.source.id : null, viewAssetIds: [], description: "", pin: "named", identityAssets: [] });
    }
  }
  if (!memory.look.stylePackId && defaults?.stylePresetId) memory.look.stylePackId = defaults.stylePresetId;
  if (!memory.scene) memory.scene = asScene(rec.scene);
  if (!Object.keys(memory.sceneNotes).length && rec.sceneNotes) memory.sceneNotes = parseMemory({ sceneNotes: rec.sceneNotes }).sceneNotes;
  return {
    ...(typeof rec.variantOf === "string" ? { variantOf: rec.variantOf } : {}),
    ...(rec.variant && typeof rec.variant === "object" ? { variant: rec.variant as ProjectWorld["variant"] } : {}),
    logline: typeof rec.logline === "string" ? rec.logline : "",
    story: typeof rec.story === "string" ? rec.story : "",
    scene: memory.scene,
    format,
    ...(isGenreId(rec.genre) ? { genre: rec.genre } : {}),
    defaults: { references: [...memory.cast.flatMap(c => c.references), ...memory.sceneReferences], stylePresetId: memory.look.stylePackId },
    ...(asScript(rec.script) ? { script: asScript(rec.script)! } : {}),
    ...(Object.keys(memory.sceneNotes).length ? { sceneNotes: memory.sceneNotes } : {}),
    ...(parseSound(rec.sound) ? { sound: parseSound(rec.sound)! } : {}),
    ...(rec.multiShotClips === true ? { multiShotClips: true } : {}),
    ...(typeof rec.stoppedAt === "string" && Number.isFinite(Date.parse(rec.stoppedAt)) ? { stoppedAt: rec.stoppedAt } : {}),
    ...(rec.endPictures === false ? { endPictures: false } : {}),
    ...(parseFilmModels(rec.models) ? { models: parseFilmModels(rec.models)! } : {}),
    ...(rec.approveFilm === true ? { approveFilm: true } : {}),
    ...(typeof rec.filmApproved === "string" && rec.filmApproved.length <= 80 ? { filmApproved: rec.filmApproved } : {}),
    ...(Array.isArray(rec.keptJoins) ? { keptJoins: rec.keptJoins.filter((row): row is string => typeof row === "string").slice(-200) } : {}),
    memory,
    shots: shots.filter((row) => row && typeof row === "object") as PlannedWorldShot[],
  };
}

const asScene = parseScene;

export function worldToJson(world: {
  logline: string;
  story: string;
  scene: ProjectScene | null;
  format: string | null;
  genre?: string;
  shots: unknown[];
  variantOf?: string;
  variant?: ProjectWorld["variant"];
  defaults?: ProjectWorld["defaults"];
  script?: ProjectScript;
  keptJoins?: string[];
  sceneNotes?: ProjectWorld["sceneNotes"];
  memory?: ProjectMemory;
  sound?: ProjectSound;
  multiShotClips?: boolean;
  stoppedAt?: string;
  endPictures?: boolean;
  models?: FilmModels;
  approveFilm?: boolean;
  filmApproved?: string;
}): Json {
  return {
    ...(world.memory ? { memory: memoryToJson(world.memory) } : {}),
    ...((world.defaults || world.memory) ? { defaults: { references: world.memory ? [...world.memory.cast.flatMap(c => c.references), ...world.memory.sceneReferences] : world.defaults!.references, stylePresetId: world.memory ? world.memory.look.stylePackId : world.defaults!.stylePresetId } as unknown as Json } : {}),
    ...(world.script ? { script: world.script as unknown as Json } : {}),
    ...(world.keptJoins?.length ? { keptJoins: world.keptJoins } : {}),
    ...(world.sound ? { sound: world.sound as unknown as Json } : {}),
    ...(world.multiShotClips ? { multiShotClips: true } : {}),
    ...(world.stoppedAt ? { stoppedAt: world.stoppedAt } : {}),
    ...(world.endPictures === false ? { endPictures: false } : {}),
    ...(world.models ? { models: world.models as unknown as Json } : {}),
    ...(world.approveFilm ? { approveFilm: true } : {}),
    ...(world.filmApproved ? { filmApproved: world.filmApproved } : {}),
    ...((world.memory?.sceneNotes ?? world.sceneNotes) && Object.keys(world.memory?.sceneNotes ?? world.sceneNotes ?? {}).length ? { sceneNotes: (world.memory?.sceneNotes ?? world.sceneNotes) as unknown as Json } : {}),
    ...(world.variantOf ? { variantOf: world.variantOf } : {}),
    ...(world.variant ? { variant: world.variant } : {}),
    logline: world.logline,
    story: world.story,
    scene: world.memory ? world.memory.scene : world.scene,
    format: world.format,
    ...(world.genre ? { genre: world.genre } : {}),
    shots: world.shots as Json,
  };
}

export type AdFormatId = "talking-head" | "podcast-16-9" | "creator-9-16" | "lifestyle" | "greenscreen";

export const AD_FORMATS: readonly {
  id: AdFormatId;
  label: string;
  aspect: AspectRatio;
  hook: string;
}[] = [
  { id: "talking-head", label: "Talking head", aspect: "9:16", hook: "Talk to camera, one person, product in hand." },
  { id: "podcast-16-9", label: "Podcast 16:9", aspect: "16:9", hook: "Two people at a table, conversation, wide then close." },
  { id: "creator-9-16", label: "Creator 9:16", aspect: "9:16", hook: "Handheld creator walks and talks, jump cuts." },
  { id: "lifestyle", label: "Lifestyle", aspect: "16:9", hook: "Day-in-the-life, product in use, natural light." },
  { id: "greenscreen", label: "Greenscreen", aspect: "16:9", hook: "Presenter on a clean green screen, punch-in on the product." },
];

/** An ad style or one of the six formats, by id. Old ad-style ids keep working for variants and older projects. */
export function adFormat(id: string | null | undefined): { id: string; label: string; aspect: AspectRatio; hook: string } | null {
  if (!id) return null;
  const ad = AD_FORMATS.find((row) => row.id === id);
  if (ad) return ad;
  const profile = planTemplate(id);
  return profile ? { id: profile.id, label: profile.label, aspect: profile.aspect, hook: profile.idea } : null;
}

function asDefaults(raw: unknown): ProjectWorld["defaults"] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const references = Array.isArray(rec.references) ? rec.references.flatMap(row => { const use = parseReferenceUse(row && typeof row === "object" && "role" in row && row.role === "character" ? { ...row, role: "identity" } : row); return use ? [use] : []; }) : [];
  return { references, stylePresetId: typeof rec.stylePresetId === "string" && rec.stylePresetId ? rec.stylePresetId : null };
}

function asScript(raw: unknown): ProjectScript | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.text !== "string" || !rec.text) return null;
  const notes = rec.notes && typeof rec.notes === "object" && !Array.isArray(rec.notes)
    ? Object.fromEntries(Object.entries(rec.notes as Record<string, unknown>).filter((row): row is [string, string] => typeof row[1] === "string"))
    : {};
  const madeFrom = rec.madeFrom && typeof rec.madeFrom === "object" && !Array.isArray(rec.madeFrom)
    ? Object.fromEntries(Object.entries(rec.madeFrom as Record<string, unknown>).filter((row): row is [string, number] => Number.isInteger(row[1]) && (row[1] as number) >= 0))
    : {};
  return { text: rec.text, scriptSec: typeof rec.scriptSec === "number" && Number.isFinite(rec.scriptSec) ? rec.scriptSec : null, notes, ...(Object.keys(madeFrom).length ? { madeFrom } : {}) };
}

/** The Planner project a job belongs to: its own project, or the one its cast picture or voice line was made for. */
export function plannerProjectOf(payload: unknown): string | null {
  const p = payload && typeof payload === "object" ? (payload as { projectId?: unknown; castSheet?: { projectId?: unknown }; planner?: { projectId?: unknown }; take?: { projectId?: unknown } }) : {};
  const id = p.projectId ?? p.castSheet?.projectId ?? p.planner?.projectId ?? p.take?.projectId;
  return typeof id === "string" && id ? id : null;
}
