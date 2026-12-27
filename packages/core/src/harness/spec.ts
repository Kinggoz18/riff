import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import { asFaces } from "../planner/faces.js";
import type { PlannedShot } from "../planner/parse.js";
import { isAspectRatio, type AspectRatio } from "../types.js";
import { parseModelOverride } from "../router/override.js";
import { parseSceneSpec, type SceneSpec } from "../blocking/spec.js";

/** The most characters kept of how somebody looks in one shot. */
export const LOOK_ROOM = 600;

export const SHOT_TYPES = ["extreme-wide", "wide", "medium", "medium-close", "close", "extreme-close"] as const;
export type ShotType = (typeof SHOT_TYPES)[number];

export type AssetRef = { assetId: string };

/**
 * One camera angle of a shot whose clip cuts between several, as a fight or somebody's own video is edited. `sec` is how long it is on screen;
 * `says` holds the lines spoken in it, word for word. `faces` names those whose face is seen in it, and is empty where nobody's is;
 * absent, the plan does not say (`planner/faces.ts`).
 */
export type ShotAngle = { sec: number; size?: ShotType; camera?: string; action: string; says?: string[]; faces?: string[] };

/** One schema for Create (one shot) and Planner (many). `userText` is the words as written and is never altered. */
export interface ShotSpec {
  /** `enters`: in the shot but not in its first frame, so not in the picture the clip starts from. */
  /** `changed`: how they look in its first frame, where that is not as in their own picture. `turns`: their looks change while it runs, and how they look by its last frame where the plan says. */
  subjects: Array<{ castId?: string; label: string; action: string; enters?: boolean; changed?: string; turns?: boolean | string }>;
  beats: string[];
  /** The angles its clip cuts between, in order. Only a kind of film that is shot this way has them (`GenreCraft`); absent, the shot is one view. */
  angles?: ShotAngle[];
  /** Which such kind it was planned as (`GenreCraft.id`), so every later step reads that record. */
  craft?: string;
  shotType?: ShotType;
  /** `open`: nobody has said how the camera moves beside the words, so the check asks nothing of it. */
  camera: { motion: string; viewpoint?: string; lens?: string; presetId?: string; open?: true };
  setting?: string;
  light?: string;
  mood?: string;
  sound?: { dialogue?: Array<{ who: string; line: string; /** How it is said. */ delivery?: string }>; music?: string; sfx?: string[] };
  frames?: { start?: AssetRef; end?: AssetRef };
  durationSec: number;
  aspect: AspectRatio;
  avoid?: string[];
  /** The 3D blocking for this shot, when there is one. Camera, stand-ins and timing live here; an edit in the blocking view writes back to it. */
  scene?: SceneSpec;
  /** Who made the blocking: the model drafted it, or the person placed it. Absent means the shot is not blocked. */
  blocking?: "model" | "manual";
  /** The shot recipe its starting scene comes from, when the planner or the person picked one. */
  recipe?: string;
  /** Why the shot is in the film, in a few words. For the person and the review; never sent to a model. */
  purpose?: string;
  /** A blocked shot's set picture (the empty place), by asset id: only this picture is sent beside its layout. */
  setPicture?: string;
  /** The model this shot's draft will be made on, decided before it is sent, and what to know about it in plain words. */
  /** The video model the person chose for this shot's drafts. Absent follows Settings, or the layout route for a blocked shot. */
  model?: { provider: import("../provider/models.js").ProviderKind; id: string };
  route?: { model: string; name: string; madeSec: number; note?: string; problem?: boolean; /** The routed model lists a field for its own sound, read from its live schema. */ speaks?: boolean; /** The model its HD will be made on. */ final?: { model: string; name: string }; /** Made inside the clip of an earlier shot (several blocked shots as one clip). */ joined?: boolean };
  /** Whether the shot's start picture holds a real face, looked at once per picture: a model that takes no real faces is not its route. */
  pictureFaces?: { assetId: string; faces: boolean };
  /**
   * How the shot joins the one before. `kept`: the person chose to carry on, so Riff leaves it. `missing`: Riff made it a cut, because
   * these people are not in the frame it would have started from and its video model takes no pictures of people.
   */
  join?: { kept?: true; missing?: string[] };
  /** The take of this shot whose last frame was looked at and does not show everyone the next shot needs, so that one is not made from it. */
  endsUnclear?: string;
  /** The shot's picture still has faults after its one remake: which picture, and what to look at, in plain words. */
  pictureNote?: { assetId: string; note: string };
  userText: string;
}

/** The shot size each framing choice stands for. */
export const FRAMING_TO_TYPE: Record<string, ShotType> = {
  "extreme-wide": "extreme-wide", wide: "wide", establishing: "wide", full: "wide", medium: "medium",
  "medium-close": "medium-close", "close-up": "close", close: "close", "extreme-close": "extreme-close", "extreme-close-up": "extreme-close",
};

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() ? v : undefined);
const strList = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x.trim() !== "") : []);
const assetRef = (v: unknown): AssetRef | undefined => (v && typeof v === "object" && typeof (v as { assetId?: unknown }).assetId === "string" ? { assetId: (v as AssetRef).assetId } : undefined);

/** The angles a plan or a saved shot lists, each with something happening in it. Anything else in the list is left out. */
export function parseAngles(raw: unknown): ShotAngle[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((row): ShotAngle[] => {
    const rec = row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    const line = (value: unknown) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "");
    const action = line(rec?.action);
    if (!rec || !action) return [];
    const sec = Number(rec.sec), size = line(rec.size).toLowerCase().replace(/[\s_]+/g, "-"), camera = line(rec.camera);
    const says = (Array.isArray(rec.says) ? rec.says : [rec.says]).map(line).filter(Boolean), faces = asFaces(rec.faces ?? rec.face);
    const type = SHOT_TYPES.find((t) => t === size);
    // A size Riff has no name for ("overhead") still says where the camera is.
    const view = [type ? "" : line(rec.size), camera].filter(Boolean).join(", ");
    return [{ sec: Number.isFinite(sec) && sec > 0 ? sec : 1, ...(type ? { size: type } : {}), ...(view ? { camera: view } : {}), action, ...(says.length ? { says } : {}), ...(faces ? { faces } : {}) }];
  });
}

function joinOf(raw: unknown): ShotSpec["join"] | undefined {
  const rec = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const missing = strList(rec.missing).map((name) => name.slice(0, 80)).slice(0, 12);
  return rec.kept === true ? { kept: true } : missing.length ? { missing } : undefined;
}

/** Reads any stored spec. Missing or malformed fields fall back to safe values so old payloads parse unchanged. */
export function parseShotSpec(raw: unknown, fallback: { durationSec?: number; aspect?: AspectRatio } = {}): ShotSpec {
  const rec = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const cam = rec.camera && typeof rec.camera === "object" && !Array.isArray(rec.camera) ? (rec.camera as Record<string, unknown>) : {};
  const sound = rec.sound && typeof rec.sound === "object" && !Array.isArray(rec.sound) ? (rec.sound as Record<string, unknown>) : null;
  const frames = rec.frames && typeof rec.frames === "object" && !Array.isArray(rec.frames) ? (rec.frames as Record<string, unknown>) : null;
  const dur = typeof rec.durationSec === "number" && rec.durationSec > 0 ? rec.durationSec : fallback.durationSec ?? 4;
  const shotType = SHOT_TYPES.find((t) => t === rec.shotType);
  const dialogue = sound && Array.isArray(sound.dialogue)
    ? (sound.dialogue as unknown[]).flatMap((d) => {
        const row = d as Record<string, unknown> | null;
        return row && typeof row.who === "string" && typeof row.line === "string" && row.line.trim() ? [{ who: row.who, line: row.line, ...(typeof row.delivery === "string" && row.delivery.trim() ? { delivery: row.delivery.trim() } : {}) }] : [];
      })
    : [];
  const sfx = sound ? strList(sound.sfx) : [];
  const music = sound ? str(sound.music) : undefined;
  const start = frames ? assetRef(frames.start) : undefined;
  const end = frames ? assetRef(frames.end) : undefined;
  const avoid = strList(rec.avoid);
  const angles = parseAngles(rec.angles);
  const parsedScene = rec.scene === undefined ? null : parseSceneSpec(rec.scene);
  return {
    subjects: Array.isArray(rec.subjects)
      ? (rec.subjects as unknown[]).flatMap((s) => {
          const row = s as Record<string, unknown> | null;
          if (!row || typeof row.label !== "string" || !row.label.trim()) return [];
          return [{ ...(typeof row.castId === "string" ? { castId: row.castId } : {}), label: row.label, action: typeof row.action === "string" ? row.action : "", ...(row.enters === true ? { enters: true } : {}), ...(typeof row.changed === "string" && row.changed.trim() ? { changed: row.changed.trim().slice(0, LOOK_ROOM) } : {}), ...(row.turns === true ? { turns: true } : typeof row.turns === "string" && row.turns.trim() ? { turns: row.turns.trim().slice(0, LOOK_ROOM) } : {}) }];
        })
      : [],
    beats: strList(rec.beats),
    ...(angles.length ? { angles } : {}),
    ...(typeof rec.craft === "string" && /^[a-z][a-z-]{1,40}$/.test(rec.craft) ? { craft: rec.craft } : {}),
    ...(shotType ? { shotType } : {}),
    camera: {
      motion: str(cam.motion) ?? "static",
      ...(str(cam.viewpoint) ? { viewpoint: str(cam.viewpoint)! } : {}),
      ...(str(cam.lens) ? { lens: str(cam.lens)! } : {}),
      ...(str(cam.presetId) ? { presetId: str(cam.presetId)! } : {}),
      ...(cam.open === true ? { open: true as const } : {}),
    },
    ...(str(rec.setting) ? { setting: str(rec.setting)! } : {}),
    ...(str(rec.light) ? { light: str(rec.light)! } : {}),
    ...(str(rec.mood) ? { mood: str(rec.mood)! } : {}),
    ...(dialogue.length || music || sfx.length ? { sound: { ...(dialogue.length ? { dialogue } : {}), ...(music ? { music } : {}), ...(sfx.length ? { sfx } : {}) } } : {}),
    ...(start || end ? { frames: { ...(start ? { start } : {}), ...(end ? { end } : {}) } } : {}),
    durationSec: dur,
    aspect: isAspectRatio(rec.aspect) ? rec.aspect : fallback.aspect ?? "16:9",
    ...(avoid.length ? { avoid } : {}),
    ...(parsedScene?.ok ? { scene: parsedScene.spec } : {}),
    ...(rec.blocking === "model" || rec.blocking === "manual" ? { blocking: rec.blocking as "model" | "manual" } : {}),
    ...(typeof rec.recipe === "string" && /^[a-z][a-z-]{1,40}$/.test(rec.recipe) ? { recipe: rec.recipe } : {}),
    ...(typeof rec.setPicture === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(rec.setPicture) ? { setPicture: rec.setPicture } : {}),
    ...(parseModelOverride(rec.model) ? { model: { provider: parseModelOverride(rec.model)!.provider, id: parseModelOverride(rec.model)!.id } } : {}),
    ...(rec.route && typeof rec.route === "object" && typeof (rec.route as { model?: unknown }).model === "string" ? { route: { model: ((rec.route as { model: string }).model).slice(0, 200), name: String((rec.route as { name?: unknown }).name ?? "").slice(0, 80), madeSec: Number((rec.route as { madeSec?: unknown }).madeSec) || 0, ...(typeof (rec.route as { note?: unknown }).note === "string" ? { note: ((rec.route as { note: string }).note).slice(0, 400) } : {}), ...((rec.route as { problem?: unknown }).problem === true ? { problem: true } : {}), ...(typeof (rec.route as { speaks?: unknown }).speaks === "boolean" ? { speaks: (rec.route as { speaks: boolean }).speaks } : {}), ...((rec.route as { joined?: unknown }).joined === true ? { joined: true } : {}), ...(typeof (rec.route as { final?: { model?: unknown } }).final?.model === "string" ? { final: { model: String((rec.route as { final: { model: string } }).final.model).slice(0, 200), name: String((rec.route as { final: { name?: unknown } }).final.name ?? "").slice(0, 80) } } : {}) } } : {}),
    ...(rec.pictureFaces && typeof rec.pictureFaces === "object" && typeof (rec.pictureFaces as { assetId?: unknown }).assetId === "string" ? { pictureFaces: { assetId: (rec.pictureFaces as { assetId: string }).assetId.slice(0, 80), faces: (rec.pictureFaces as { faces?: unknown }).faces === true } } : {}),
    ...(rec.pictureNote && typeof rec.pictureNote === "object" && typeof (rec.pictureNote as { assetId?: unknown }).assetId === "string" && typeof (rec.pictureNote as { note?: unknown }).note === "string" ? { pictureNote: { assetId: (rec.pictureNote as { assetId: string }).assetId.slice(0, 80), note: (rec.pictureNote as { note: string }).note.slice(0, 400) } } : {}),
    ...(joinOf(rec.join) ? { join: joinOf(rec.join)! } : {}),
    ...(typeof rec.endsUnclear === "string" && /^[A-Za-z0-9_-]{1,80}$/.test(rec.endsUnclear) ? { endsUnclear: rec.endsUnclear } : {}),
    ...(typeof rec.purpose === "string" && rec.purpose.trim() ? { purpose: rec.purpose.trim().slice(0, 120) } : {}),
    userText: typeof rec.userText === "string" ? rec.userText : "",
  };
}

/** Plain JSON for storage. Parse(serialise(x)) equals x. */
export function serialiseShotSpec(spec: ShotSpec): Json {
  return JSON.parse(JSON.stringify(spec)) as Json;
}

/**
 * What the critic checks a planned shot against, kept on the saved shot: its size (the planner's shot type, else its framing)
 * and its beats in time order, ending on how the shot ends. Without these the shot-size and ending checks never run.
 */
export function plannedChecks(shot: Pick<PlannedShot, "shotType" | "framing" | "beats" | "endState" | "recipe" | "angles">): { shotType?: ShotType; beats: string[]; angles?: ShotAngle[]; recipe?: string } {
  // A shot cut between angles has no one size and no last view to be checked against: its angles say what it shows.
  if (shot.angles?.length) return { beats: shot.angles.map((angle) => angle.action), angles: shot.angles };
  const type = (SHOT_TYPES as readonly string[]).includes(shot.shotType ?? "") ? (shot.shotType as ShotType) : shot.framing ? FRAMING_TO_TYPE[shot.framing] : undefined;
  const beats = (shot.beats ?? []).map((beat) => beat.trim()).filter(Boolean).slice(0, 4);
  const end = shot.endState?.trim().replace(/[.\s]+$/, "") ?? "";
  if (end && beats.at(-1)?.replace(/[.\s]+$/, "").toLowerCase() !== end.toLowerCase()) beats.push(end);
  return { ...(type ? { shotType: type } : {}), beats, ...(shot.recipe ? { recipe: shot.recipe } : {}) };
}

/**
 * What a plan says about a shot, without what was settled for it afterwards: a picture's note, a layout, the model it goes to.
 * An alternative made from a plan carries this, so its shots still say their lines and do what the plan has them do.
 */
export function plannedParts(spec: Partial<ShotSpec> | undefined): Partial<ShotSpec> | undefined {
  if (!spec) return undefined;
  const { shotType, beats, angles, craft, subjects, camera, setting, light, sound, recipe, purpose } = spec;
  return Object.fromEntries(Object.entries({ shotType, beats, angles, craft, subjects, camera, setting, light, sound, recipe, purpose }).filter(([, value]) => value !== undefined)) as Partial<ShotSpec>;
}

/** A planner shot becomes a spec. Its prompt is the user's words; framing, lens, blocking and end state map to spec fields. */
export function specFromPlannedShot(shot: PlannedShot, aspect: AspectRatio, castIds: Record<string, string> = {}): ShotSpec {
  const beats = shot.beats?.length ? [...shot.beats] : [shot.blocking, shot.motion, shot.endState].filter((x): x is string => !!x && x.trim() !== "");
  const type = (SHOT_TYPES as readonly string[]).includes(shot.shotType ?? "") ? (shot.shotType as ShotType) : shot.framing ? FRAMING_TO_TYPE[shot.framing] : undefined;
  return {
    subjects: (shot.cast ?? []).map((label) => ({ ...(castIds[label] ? { castId: castIds[label]! } : {}), label, action: "" })),
    beats,
    ...(shot.angles?.length ? { angles: shot.angles } : {}),
    ...(type ? { shotType: type } : {}),
    camera: { motion: shot.cameraMotion ?? (shot.cameraPreset ? shot.cameraPreset : "static"), ...(shot.viewpoint ? { viewpoint: shot.viewpoint } : {}), ...(shot.lens ? { lens: shot.lens } : {}), ...(shot.cameraPreset ? { presetId: shot.cameraPreset } : {}) },
    ...(shot.dialogue?.length ? { sound: { dialogue: shot.dialogue } } : {}),
    ...(shot.place ? { setting: shot.place } : {}),
    ...(shot.lighting ? { light: shot.lighting } : {}),
    ...(shot.mood ? { mood: shot.mood } : {}),
    durationSec: shot.durationSec,
    aspect,
    userText: shot.prompt,
  };
}

/** The Create form maps to a one-shot spec. Only the prompt and settings the person set are carried. */
export function specFromForm(form: { prompt: string; durationSec?: number; aspect?: AspectRatio; cameraPresetId?: string | null; mood?: string; lighting?: string; avoid?: string[] }): ShotSpec {
  return {
    subjects: [],
    beats: [],
    camera: { motion: form.cameraPresetId ?? "static", ...(form.cameraPresetId ? { presetId: form.cameraPresetId } : {}) },
    ...(form.lighting ? { light: form.lighting } : {}),
    ...(form.mood ? { mood: form.mood } : {}),
    durationSec: form.durationSec && form.durationSec > 0 ? form.durationSec : 4,
    aspect: form.aspect ?? "16:9",
    ...(form.avoid?.length ? { avoid: form.avoid } : {}),
    userText: form.prompt,
  };
}

export function specHash(spec: ShotSpec, hash: IncrementalHash): string {
  return hashJson(serialiseShotSpec(spec), hash);
}
