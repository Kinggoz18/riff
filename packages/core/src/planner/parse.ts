import { CAMERA_PRESETS } from "../cameras/presets.js";
import { FRAMING_OPTIONS } from "./mood-lighting.js";
import type { ReferenceRole, ReferenceUse } from "../types.js";
import { parseAngles, SHOT_TYPES, type ShotAngle } from "../harness/spec.js";
import type { ProjectScene, ShotCut } from "./world.js";
import { recipeById } from "../blocking/recipes/index.js";
import { parseLayout, type PlannedLayout } from "./spatial.js";
import { PLACE_LIGHT_MAX, PLACE_SETTING_MAX, planFieldRoom, shotPromptRoom, type PlanFieldRoom } from "./room.js";
import { CAMERA_WORDS_MAX, clipText, NAME_MAX } from "./clip.js";
import { parseProps, type PropItem } from "../harness/memory.js";
import { PLANNER_LENSES, storyboardSystem } from "./storyboard.js";
import { inPlainMarks } from "./words.js";

export { PLANNER_LENSES } from "./storyboard.js";

export interface PlannedShot {
  prompt: string;
  durationSec: number;
  cameraPreset: string | null;
  mood: string;
  lighting: string;
  cut: ShotCut;
  references: ReferenceUse[];
  /** Optional: one of FRAMING_OPTIONS. */
  framing?: string;
  /** Optional: one of PLANNER_LENSES. */
  lens?: string;
  /** Optional: where the subject and camera sit and move, sized by `planFieldRoom`. */
  blocking?: string;
  /** Optional: what moves and how, in order, from the opening pose to the end, sized by `planFieldRoom`. Any genre. */
  motion?: string;
  /** Optional: how the shot ends, so the next one can begin from it. */
  endState?: string;
  /** Optional: how the shot opens: the first frame, before any of its action. Its start picture is drawn from this. */
  openState?: string;
  /** Optional: who of the cast is in that first frame. An empty list says nobody is in frame yet; without it the opening line's names are read (`openingCast`). */
  openPeople?: string[];
  /** Optional: labels from the attached cast list of who appears in this shot. */
  cast?: string[];
  /** Optional: who does not look as their own picture has them in the first frame, and how they look then (`Changed`). */
  changed?: Array<{ name: string; look: string }>;
  /** Optional: whose looks change like that while the shot runs. */
  turns?: Array<{ name: string; look: string }>;
  /** Optional: a label from the Scenes list. Empty means the shot is set in none of them; absent means no choice was made. */
  scene?: string;
  /** Optional: a place named in that scene. */
  place?: string;
  /** Optional: the number of the part this shot starts at, when long text is split into shots. */
  paragraph?: number;
  /** Optional: the scene of a pasted script this shot belongs to, and which of its numbered parts the shot shows. */
  from?: { scene: number; parts: number[] };
  /** Optional: one of the six shot types (extreme-wide, wide, medium, medium-close, close, extreme-close). */
  shotType?: string;
  /** Optional: what the camera does, or "static". */
  cameraMotion?: string;
  /** Optional: where the camera looks from, such as "eye level" or "low angle". */
  viewpoint?: string;
  /** Optional: what happens, in time order, one action in each. */
  beats?: string[];
  /**
   * Optional: the camera angles its clip cuts between, in order. A shot that has them has no single size, camera move or last
   * view, and `beats` holds what happens in each, one for one.
   */
  angles?: ShotAngle[];
  /** Optional: spoken lines quoted exactly as written. */
  dialogue?: Array<{ who: string; line: string; /** How it is said, in a few words. Riff fills it; the line itself is never changed. */ delivery?: string }>;
  /** Optional: the name of one of the plan's places, when the short moves between places. */
  location?: string;
  /** Optional: what is heard besides speech (ambience and effects), for a video model that makes sound. */
  sound?: string;
  /** Optional, a script or long text: a sentence or two a camera can film for this shot, drawn from the parts it shows. */
  visual?: string;
  /** Optional: the shot recipe that stages it, by id. */
  recipe?: string;
  /** Optional: why the shot is in the film, in a few words. Read by the review; never sent to a model that makes pictures. */
  purpose?: string;
}

/** One location of a short that moves between places. Each shot names one, so it gets only its own setting. */
export type PlannedPlace = { name: string; setting: string; lighting: string };

const FRAMING_IDS = FRAMING_OPTIONS.map((row) => row.id);

const SOURCE_TYPES = new Set(["reference", "asset", "avatar"]);
const REF_ROLES = new Set<ReferenceRole>(["identity", "style", "outfit", "object", "scene", "motion", "colour"]);

export function plannerCameraIds(presets: readonly { id: string }[] = CAMERA_PRESETS): string[] {
  return presets.map((row) => row.id);
}

export type PlanLimits = { min: number | null; max: number | null; /** Exact lengths the model accepts, when it lists them. */ durations?: readonly number[]; /** The video model, so the plan can play to what it is good at. */ modelId?: string; /** The most characters its prompt takes. */ promptMax?: number | null; /** How long the whole short runs, when a track sets it. */ targetSec?: number; /** The length the film is held to: what the brief states, else its format's own short length. */ film?: import("./film-length.js").FilmLength | null };

/** What shapes a plan besides the model: the format, the genre and the style pack, each optional. */
export type PlanStyle = { format?: string | null; genre?: string | null; /** Somebody in it talks to whoever is watching (`talksToUs`). */ toUs?: boolean; stylePackId?: string | null; /** The pace of speech the brief asks for (`briefTone`). */ tone?: import("./templates.js").BriefTone; /** The person asked to read the story too, so it is told in full before its shots. */ tell?: boolean; /** Riff makes the voices itself (`effectiveTalking`), so a shot has one person whose lips can be matched to one. */ ownVoices?: boolean };

/**
 * What the planner is told (`storyboard.ts`). `brief` is set when the shots are invented from an idea; without it the shots come
 * from a pasted script, whose words stay the writer's.
 */
export function plannerSystem(cameraIds: readonly string[], brief?: { limits: PlanLimits | null } & PlanStyle, sizes?: PlanFieldRoom): string {
  // A pasted script's own words are not sized; the fields added to it are sized by the caller (`scriptFieldRoom`), else the smallest.
  const fields = sizes ?? planFieldRoom(brief ? shotPromptRoom(brief.limits?.promptMax, brief.limits?.modelId) : null);
  return storyboardSystem({ ...brief, source: brief ? "idea" : "script", cameras: cameraIds, fields, limits: brief?.limits ?? null });
}

/** `room` is the model-sized room a shot was planned with (`shotPromptRoom`), or the field sizes themselves; without it the fields keep their smallest sizes. */
export function parsePlan(
  text: string,
  cameraIds: readonly string[] = plannerCameraIds(),
  room?: number | null | PlanFieldRoom,
): { shots: PlannedShot[]; story: string; scene?: ProjectScene; characters?: PlannedCharacter[]; places?: PlannedPlace[]; layout?: PlannedLayout[]; /** Named things a script's scenes share, each with one look. */ things?: PropItem[] } | { error: "unreadable" } {
  const body = stripOneFence(text);
  let parsed: unknown;
  try {
    parsed = inPlainMarks(JSON.parse(body) as unknown);
  } catch {
    return { error: "unreadable" };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { error: "unreadable" };
  const rec = parsed as { shots?: unknown; story?: unknown };
  const shotsRaw = rec.shots;
  if (!Array.isArray(shotsRaw)) return { error: "unreadable" };
  const cameras = new Set(cameraIds);
  const fields = room && typeof room === "object" ? room : planFieldRoom(room);
  const shots: PlannedShot[] = [];
  // Every shot the planner wrote is read: how many a film may have is its time's to say (`fitToLength`), never this reader's.
  for (const row of shotsRaw) {
    const shot = asShot(row, cameras, fields);
    if (shot) shots.push(shot);
  }
  if (shots.length === 0) return { error: "unreadable" };
  const story = typeof rec.story === "string" ? rec.story.trim() : "";
  const scene = asPlanScene((rec as { scene?: unknown }).scene);
  const characters = asCharacters((rec as { characters?: unknown }).characters);
  const places = asPlaces((rec as { places?: unknown }).places);
  const layout = parseLayout((rec as { layout?: unknown }).layout);
  const things = parseProps((rec as { things?: unknown }).things);
  return { shots, story, ...(things.length ? { things } : {}), ...(scene ? { scene } : {}), ...(characters.length ? { characters } : {}), ...(places.length ? { places } : {}), ...(layout.length ? { layout } : {}) };
}

/** Each named once, each with a setting. */
function asPlaces(raw: unknown): PlannedPlace[] {
  if (!Array.isArray(raw)) return [];
  const out: PlannedPlace[] = [];
  for (const row of raw) {
    const rec = row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    const text = (key: string, max: number) => (typeof rec?.[key] === "string" ? clipText((rec[key] as string).replace(/\s+/g, " "), max) : "");
    const place = { name: text("name", NAME_MAX), setting: text("setting", PLACE_SETTING_MAX), lighting: text("lighting", PLACE_LIGHT_MAX) };
    if (!place.name || !place.setting || out.some((p) => p.name.toLowerCase() === place.name.toLowerCase())) continue;
    out.push(place);
  }
  return out;
}

/** A person the planner invented: a name and one look line, kept the same for the whole short. */
export type PlannedCharacter = { name: string; look: string; /** How they sound, in one line. */ voice?: string };

/** How much of somebody a moment shows, which is no part of how they look. */
const FOR_A_MOMENT = /\b(?:initially|at first)\b|\b(?:only|barely|partly|hardly) (?:[\p{L}-]+ ){0,5}?(?:visible|seen|showing|in (?:frame|view|sight))\b/iu;
/**
 * A look without what is true of one moment alone. It is told in every shot somebody is in: a girl met as "only one small hand
 * initially visible" was a small hand all through the film.
 */
export function lastingLook(look: string): string {
  if (!FOR_A_MOMENT.test(look)) return look;
  const kept = look.trim().split(/(?<=[,;.])\s+/).filter((part) => !FOR_A_MOMENT.test(part));
  return kept.length ? `${kept.join(" ").replace(/[,;.\s]+$/, "")}${/\.\s*$/.test(look) ? "." : ""}` : look;
}

/** Each named once. A narrator is a voice, not a person on screen, so it is never a character. */
function asCharacters(raw: unknown): PlannedCharacter[] {
  if (!Array.isArray(raw)) return [];
  const out: PlannedCharacter[] = [];
  for (const row of raw) {
    const rec = row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    const name = asLabel(rec?.name, NAME_MAX);
    const look = typeof rec?.look === "string" ? clipText(lastingLook(rec.look.replace(/\s+/g, " ")), 200) : "";
    if (!name || /^narrator$/i.test(name) || out.some((c) => c.name.toLowerCase() === name.toLowerCase())) continue;
    const voice = typeof rec?.voice === "string" ? clipText(rec.voice.replace(/\s+/g, " "), 120) : "";
    out.push({ name, look, ...(voice ? { voice } : {}) });
  }
  return out;
}

/** The place the whole short is set in. Nothing is kept unless its setting is written. */
function asPlanScene(raw: unknown): ProjectScene | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const text = (key: string) => (typeof rec[key] === "string" ? clipText(rec[key] as string, 160) : "");
  const scene = { setting: text("setting"), lighting: text("lighting"), props: text("props"), colours: text("colours"), camera: text("camera") };
  return scene.setting ? scene : null;
}

function stripOneFence(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*\r?\n?([\s\S]*?)\r?\n?```$/i);
  const body = (fenced ? fenced[1]! : trimmed).trim();
  try {
    JSON.parse(body);
    return body;
  } catch {
    /* embedded object */
  }
  const obj = body.indexOf("{");
  if (obj >= 0) {
    const end = body.lastIndexOf("}");
    if (end > obj) return body.slice(obj, end + 1);
  }
  return body;
}

function asShot(row: unknown, cameras: Set<string>, fields: PlanFieldRoom): PlannedShot | null {
  if (!row || typeof row !== "object" || Array.isArray(row)) return null;
  const rec = row as Record<string, unknown>;
  const prompt = typeof rec.prompt === "string" ? rec.prompt.trim() : "";
  // A shot of the writer's own text names the parts it shows and copies none of them.
  if (!prompt && asSource(rec.from) === null && asCount(rec.start ?? rec.paragraph) === null) return null;
  const durationSec = asDuration(rec.durationSec);
  if (durationSec === null) return null;
  return {
    prompt,
    durationSec,
    cameraPreset: asCamera(rec.cameraPreset, cameras),
    mood: typeof rec.mood === "string" ? rec.mood.trim() : "",
    lighting: typeof rec.lighting === "string" ? rec.lighting.trim() : "",
    // A join is a hard cut unless the planner says it continues: a continue shot is made from the last frame of the one before it.
    cut: rec.cut === "continue" ? "continue" : "hard",
    references: asReferences(rec.references),
    ...asExtras(rec, fields),
  };
}

/** How long a changed look may be: a form is told whole each time, since nothing else carries it from shot to shot. */
const CHANGED_LOOK_MAX = 400;

/** Optional keys. An id the app does not know is dropped; a plan without them parses as before. */
/** A short line as it is written, cut at a word when it runs on. */
const asLabel = (value: unknown, max: number): string => (typeof value === "string" ? clipText(value.replace(/\s+/g, " "), max) : "");
/** Every name in a list, however many people the shot has. */
const asNames = (value: unknown): string[] => (Array.isArray(value) ? value.map((row) => asLabel(row, NAME_MAX)).filter(Boolean) : []);

function asExtras(rec: Record<string, unknown>, fields: PlanFieldRoom): Pick<PlannedShot, "framing" | "changed" | "turns" | "lens" | "blocking" | "motion" | "endState" | "openState" | "openPeople" | "cast" | "scene" | "place" | "paragraph" | "from" | "shotType" | "cameraMotion" | "viewpoint" | "beats" | "angles" | "dialogue" | "location" | "sound" | "visual" | "recipe" | "purpose"> {
  const out: ReturnType<typeof asExtras> = {};
  const start = asCount(rec.start ?? rec.paragraph);
  if (start !== null) out.paragraph = start;
  const from = asSource(rec.from);
  if (from) out.from = from;
  if (typeof rec.scene === "string") out.scene = asLabel(rec.scene, NAME_MAX);
  if (asLabel(rec.place, NAME_MAX)) out.place = asLabel(rec.place, NAME_MAX);
  const cast = asNames(rec.cast);
  // An empty list is kept: it says nobody is in the shot.
  if (cast.length || Array.isArray(rec.cast)) out.cast = cast;
  // A turn may come as a name alone: that somebody changes is known then, and not into what.
  const looks = (value: unknown) => (Array.isArray(value) ? value : []).flatMap((row) => { const r = (typeof row === "string" ? { name: row } : row) as { name?: unknown; look?: unknown } | null, name = asLabel(r?.name, NAME_MAX); return name ? [{ name, look: asLabel(r?.look, CHANGED_LOOK_MAX) }] : []; });
  const changed = looks(rec.changed).filter((row) => row.look), turns = looks(rec.turns);
  if (changed.length) out.changed = changed;
  if (turns.length) out.turns = turns;
  const framing = typeof rec.framing === "string" ? rec.framing.trim() : "";
  if (FRAMING_IDS.includes(framing)) out.framing = framing;
  const lens = typeof rec.lens === "string" ? rec.lens.trim().toLowerCase() : "";
  if ((PLANNER_LENSES as readonly string[]).includes(lens)) out.lens = lens;
  const blocking = typeof rec.blocking === "string" ? clipText(rec.blocking, fields.blocking) : "";
  if (blocking) out.blocking = blocking;
  const motion = typeof rec.motion === "string" ? clipText(rec.motion, fields.motion) : "";
  if (motion) out.motion = motion;
  const shotType = typeof rec.shotType === "string" ? rec.shotType.trim().toLowerCase().replace(/[\s_]+/g, "-") : "";
  if ((SHOT_TYPES as readonly string[]).includes(shotType)) out.shotType = shotType;
  const cameraMotion = asLabel(rec.cameraMotion, CAMERA_WORDS_MAX);
  if (cameraMotion) out.cameraMotion = cameraMotion;
  const viewpoint = asLabel(rec.viewpoint, CAMERA_WORDS_MAX);
  if (viewpoint) out.viewpoint = viewpoint;
  const beats = Array.isArray(rec.beats) ? rec.beats.filter((b): b is string => typeof b === "string" && !!b.trim()).map((b) => clipText(b, fields.beat)) : [];
  if (beats.length) out.beats = beats;
  // What happens in each angle is what happens in the shot: every check that reads a shot's actions reads them there.
  const angles = parseAngles(rec.angles);
  if (angles.length) { out.angles = angles; out.beats = angles.map((angle) => angle.action); }
  const dialogue = Array.isArray(rec.dialogue)
    ? rec.dialogue.flatMap((d) => { const r = d as { who?: unknown; line?: unknown; delivery?: unknown } | null; const delivery = typeof r?.delivery === "string" ? clipText(r.delivery.replace(/\s+/g, " "), fields.delivery) : ""; return r && typeof r.who === "string" && typeof r.line === "string" && r.line.trim() ? [{ who: asLabel(r.who, NAME_MAX), line: r.line.trim(), ...(delivery ? { delivery } : {}) }] : []; })
    : [];
  if (dialogue.length) out.dialogue = dialogue;
  const location = asLabel(rec.location, NAME_MAX);
  if (location) out.location = location;
  const visual = typeof rec.visual === "string" ? clipText(rec.visual.replace(/\s+/g, " "), fields.visual) : "";
  if (visual) out.visual = visual;
  const sound = typeof rec.sound === "string" ? clipText(rec.sound.replace(/\s+/g, " "), fields.sound) : "";
  if (sound) out.sound = sound;
  const recipe = typeof rec.recipe === "string" ? rec.recipe.trim().toLowerCase() : "";
  if (recipeById(recipe)) out.recipe = recipe;
  const purpose = typeof rec.purpose === "string" ? clipText(rec.purpose.replace(/\s+/g, " "), 120) : "";
  if (purpose) out.purpose = purpose;
  const endState = typeof rec.endState === "string" ? clipText(rec.endState, fields.blocking) : "";
  if (endState) out.endState = endState;
  const openState = typeof rec.openState === "string" ? clipText(rec.openState, Math.max(fields.blocking, 200)) : "";
  if (openState) out.openState = openState;
  // An empty list is kept: it says nobody is in the first frame.
  if (Array.isArray(rec.openPeople)) out.openPeople = asNames(rec.openPeople);
  return out;
}

/** A counting number, or null. */
function asCount(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/** Which scene of a script a shot belongs to, and the parts of it the shot shows. No parts listed reads as the whole scene. */
function asSource(value: unknown): { scene: number; parts: number[] } | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rec = value as { scene?: unknown; parts?: unknown };
  const scene = asCount(rec.scene);
  if (scene === null) return null;
  const parts = (Array.isArray(rec.parts) ? rec.parts : [rec.parts]).flatMap((row) => asCount(row) ?? []);
  return { scene, parts: [...new Set(parts)].sort((a, b) => a - b) };
}

function asDuration(value: unknown): number | null {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return null;
  const rounded = Math.round(n);
  return rounded >= 1 ? rounded : null;
}

function asCamera(value: unknown, cameras: Set<string>): string | null {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return cameras.has(id) ? id : null;
}

function asReferences(value: unknown): ReferenceUse[] {
  if (!Array.isArray(value)) return [];
  const out: ReferenceUse[] = [];
  for (const item of value) {
    const use = asReferenceUse(item);
    if (use) out.push(use);
  }
  return out;
}

function asReferenceUse(value: unknown): ReferenceUse | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const rec = value as Record<string, unknown>;
  const sourceRaw = rec.source;
  if (!sourceRaw || typeof sourceRaw !== "object" || Array.isArray(sourceRaw)) return null;
  const source = sourceRaw as Record<string, unknown>;
  if (typeof source.type !== "string" || !SOURCE_TYPES.has(source.type)) return null;
  if (typeof source.id !== "string" || !source.id.trim()) return null;
  if (typeof rec.role !== "string" || !REF_ROLES.has(rec.role as ReferenceRole)) return null;
  if (typeof rec.strength !== "number" || !Number.isFinite(rec.strength) || rec.strength < 0 || rec.strength > 1) return null;
  return {
    source: { type: source.type as ReferenceUse["source"]["type"], id: source.id.trim() },
    role: rec.role as ReferenceRole,
    strength: rec.strength,
  };
}
