import { CAMERA_PRESETS } from "../cameras/presets.js";
import { SEX_RULE } from "./person-sex.js";
import { OUTFIT_RULE } from "./outfit.js";
import { SUBJECT_RULE } from "./subject.js";
import { lengthLine } from "./film-length.js";
import { FRAMING_OPTIONS, LIGHTING_OPTIONS, MOOD_OPTIONS } from "./mood-lighting.js";
import type { ReferenceRole, ReferenceUse } from "../types.js";
import { SHOT_TYPES } from "../harness/spec.js";
import { blockOrderLine, planningHint, playbookFor } from "../harness/profiles/index.js";
import { genreLine } from "./genres.js";
import type { ProjectScene, ShotCut } from "./world.js";
import { recipeById, recipeMenu } from "../blocking/recipes/index.js";
import { directionRules, FILMABLE_FIELDS } from "./direct.js";
import { speechRules } from "./templates.js";
import { parseLayout, type PlannedLayout } from "./spatial.js";
import { PLACE_LIGHT_MAX, PLACE_SETTING_MAX, planFieldRoom, shotPromptRoom, type PlanFieldRoom } from "./room.js";
import { clipText } from "./clip.js";
import { parseProps, type PropItem } from "../harness/memory.js";

export const PLANNER_MAX_SHOTS = 20;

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
  /** Optional: a label from the Scenes list. Empty means the shot is set in none of them; absent means no choice was made. */
  scene?: string;
  /** Optional: a place named in that scene. */
  place?: string;
  /** Optional: the number of the paragraph this shot starts at, when long text is split into shots. */
  paragraph?: number;
  /** Optional: one of the six shot types (extreme-wide, wide, medium, medium-close, close, extreme-close). */
  shotType?: string;
  /** Optional: what the camera does, or "static". */
  cameraMotion?: string;
  /** Optional: where the camera looks from, such as "eye level" or "low angle". */
  viewpoint?: string;
  /** Optional: what happens, in time order, at most four short beats. */
  beats?: string[];
  /** Optional: spoken lines quoted exactly as written. */
  dialogue?: Array<{ who: string; line: string; /** How it is said, in a few words. Riff fills it; the line itself is never changed. */ delivery?: string }>;
  /** Optional: the name of one of the plan's places, when the short moves between places. */
  location?: string;
  /** Optional: what is heard besides speech (ambience and effects), for a video model that makes sound. */
  sound?: string;
  /** Optional, long text only: one or two sentences a camera can film for this shot, drawn from its paragraphs. */
  visual?: string;
  /** Optional: the shot recipe that stages it, by id. */
  recipe?: string;
  /** Optional: why the shot is in the film, in a few words. Read by the review; never sent to a model that makes pictures. */
  purpose?: string;
}

/** One location of a short that moves between places. Each shot names one, so it gets only its own setting. */
export type PlannedPlace = { name: string; setting: string; lighting: string };

export const PLANNER_LENSES = ["24mm", "35mm", "50mm", "85mm"] as const;
const FRAMING_IDS = FRAMING_OPTIONS.map((row) => row.id);

const SOURCE_TYPES = new Set(["reference", "asset", "avatar"]);
const REF_ROLES = new Set<ReferenceRole>(["identity", "style", "outfit", "object", "scene", "motion", "colour"]);
const MOOD_IDS = MOOD_OPTIONS.map((row) => row.id).join(", ");
const LIGHTING_IDS = LIGHTING_OPTIONS.map((row) => row.id).join(", ");

export function plannerCameraIds(presets: readonly { id: string }[] = CAMERA_PRESETS): string[] {
  return presets.map((row) => row.id);
}

export type PlanLimits = { min: number | null; max: number | null; /** Exact lengths the model accepts, when it lists them. */ durations?: readonly number[]; /** The video model, so the plan can play to what it is good at. */ modelId?: string; /** The most characters its prompt takes. */ promptMax?: number | null; /** How long the whole short runs, when a track sets it. */ targetSec?: number; /** The length the film is held to: what the brief states, else its format's own short length. */ film?: import("./film-length.js").FilmLength | null };

/** What each family of video model does best, so a plan gives it the shots it is good at. The hint lives in the model profile. */
function modelFit(id: string | undefined): string {
  return planningHint(id);
}

/** What shapes a plan besides the model: the format and the genre, each optional. */
export type PlanStyle = { format?: string | null; genre?: string | null; /** The pace of speech the brief asks for (`briefTone`). */ tone?: import("./templates.js").BriefTone };

/** Formats watched in a feed, where the first seconds decide whether anyone stays. */
const HOOK_FIRST = new Set(["ugc-ad", "influencer", "product-demo", "talking-head", "podcast-16-9", "creator-9-16", "lifestyle", "greenscreen"]);

/**
 * Where the biggest moment goes. An ad or a social clip leads with it; a story builds to it; a music video follows its track.
 * One rule for every plan ("biggest moments early") flattened stories into a trailer that peaks in shot one.
 */
function shapeRule(style: PlanStyle): string {
  if (style.format === "music-video") return " Follow the track: the biggest images go on its loudest sections, and the last shot is a held final image.";
  if ((style.format && HOOK_FIRST.has(style.format)) || style.genre === "commercial") return " Hook within the first 2 seconds and put the biggest moment early.";
  if (style.format === "short-story" || style.format === "explainer") return " Open on a strong image within the first 2 seconds, then build: the biggest moment lands near the end, followed by a short release.";
  return " Open on a strong image within the first 2 seconds. An ad or social clip then puts its biggest moment early; a story builds to its biggest moment near the end.";
}

/** How shots join into a scene, in rules a planner can follow and a video model can draw. */
const EDITING = " Within one place, change the shot size or angle at every hard cut (wide, then medium or close): two shots of the same size and angle in a row read as a jump. When the short arrives somewhere new, show the place wide before going close. Give each shot one main action and at most one camera move. Keep each person's clothes, the time of day, the weather, the light direction and the background sound the same across the shots of one place. When an action carries across a cut, the next shot starts where the endState of the one before left it.";

/** Rules a video model needs from a shot list. They apply to every plan, not only the first. */
function craftRules(limits: PlanLimits | null | undefined, style: PlanStyle = {}): string {
  const listed = limits?.durations?.length ? limits.durations : null;
  const length = listed
    ? ` The video model only makes shots of ${listed.join(", ")} seconds: every durationSec is one of those. An action that needs longer than ${listed[listed.length - 1]} seconds is split into two shots.`
    : limits?.min
    ? ` The video model makes each shot ${limits.min}${limits.max ? `-${limits.max}` : "+"} seconds long: never plan a shot shorter than ${limits.min} seconds${limits.max ? ` or longer than ${limits.max}; an action that needs longer is split into two shots` : ""}.`
    : "";
  // A track sets the length. Otherwise the story does: as many shots as it needs, up to the cap, and none to fill time.
  const budget = limits?.targetSec
    ? ` The short lasts about ${Math.round(limits.targetSec)} seconds, the length of its track: plan enough shots to fill it, at most ${PLANNER_MAX_SHOTS}.`
    : limits?.film
    ? `${lengthLine(limits.film)} Never add a shot to fill time, and never pad a shot to make the short longer.`
    : ` Plan as many shots as the story needs and no more, up to ${PLANNER_MAX_SHOTS}: never add a shot to fill time, and never pad a shot to make the short longer.`;
  const words = planFieldRoom(shotPromptRoom(limits?.promptMax, limits?.modelId)).words!;
  const size = ` Keep every shot prompt under ${words} characters: the app adds the scene, cast and look after it, so spend the words on what is seen.`;
  const order = ` ${blockOrderLine(playbookFor(limits?.modelId).blockOrder)} Be concrete: name clothing, objects and actions, and turn an idea into something a camera can see. Never contradict yourself (bright sun with a dark storm). Describe each camera move simply and say how long it lasts; keep it still or very simple when someone speaks.`;
  return ` ${OUTFIT_RULE} ${SUBJECT_RULE} Plan the fewest shots that tell the story: one shot is one complete action with a start, a peak and an end, never a single instant.${length}${budget}${size}${order}${modelFit(limits?.modelId)} Every shot prompt must stand on its own: name who is in it, where they are and what they do. Keep screen direction fixed (who is frame-left and who is frame-right) in every shot. Give each spoken line to one speaker per shot: when people talk to each other, cut between them (shot and reverse shot), never two people talking in one shot; the listener may stay in frame, seen from behind at the frame edge (over the shoulder), never speaking. Use cut hard by default; use continue only when the next shot keeps the same camera and framing as the end of this one.${EDITING}${shapeRule(style)} Leave out what a video model cannot draw: readable text or signs, reflections in droplets, split screens, many people touching at once. cast lists who is in the shot and is an empty array when nobody is.${directionRules(style)}${speechRules(style.format, style.tone ?? null)} ${genreLine(style.genre)}`;
}

/** `brief` is set when the shots are invented from an idea; a pasted script already holds its shots, so the shot-count rules stay out. */
export function plannerSystem(cameraIds: readonly string[], brief?: { limits: PlanLimits | null } & PlanStyle, sizes?: PlanFieldRoom): string {
  const ids = cameraIds.join(", ");
  // A pasted script's own words are not sized; the fields added to it are sized by the caller (`scriptFieldRoom`), else the smallest.
  const fields = sizes ?? planFieldRoom(brief ? shotPromptRoom(brief.limits?.promptMax, brief.limits?.modelId) : null);
  return `Return JSON only: {"story":"","scene":{"setting":"","lighting":"","props":"","colours":"","camera":""},"characters":[{"name":"","look":"","voice":""}],"places":[{"name":"","setting":"","lighting":""}],"layout":[{"place":"","people":[{"name":"","side":"left","by":""}],"props":[{"name":"","side":"right"}]}],"shots":[{"prompt":"","durationSec":4,"cameraPreset":"static","mood":"","lighting":"","cut":"hard","references":[]}]}. At most ${PLANNER_MAX_SHOTS} shots. cameraPreset must be one of: ${ids}. mood must be empty or one of: ${MOOD_IDS}. lighting must be empty or one of: ${LIGHTING_IDS}. cut is continue or hard. references is an array and may be empty. Optional per shot: framing (one of: ${FRAMING_IDS.join(", ")}), lens (one of: ${PLANNER_LENSES.join(", ")}), blocking (under ${fields.blocking} characters), motion (under ${fields.motion} characters: what moves and how, in order, from the opening pose to the end, with direction, and no seconds on what a person does; for any kind of shot, from a product turning to a fight, a walk or a conversation; use only what the shot already says or clearly implies), endState (how the shot ends, under ${fields.blocking} characters), openState (under ${fields.blocking} characters: the first frame of the shot before any of its action has happened: the place, who is in frame and where, each in their own spot (never two people at the same position: say who is nearer the camera or the frame edge), and each one's starting pose; nothing that happens later in the shot), openPeople (the names of who is in that first frame, exactly as the Cast list or characters write them; an empty array when nobody is in frame yet, as when people arrive during the shot: then openState shows no person, figure or silhouette at all, however small or far), cast (labels from the Cast list of who appears; leave references empty), scene and place (only when a Scenes list is given), shotType (one of: ${SHOT_TYPES.join(", ")}), cameraMotion (what the camera does, or static), viewpoint (for example eye level or low angle), beats (every separate action of the shot in the order it happens, one subject doing one thing per beat, up to four, each under ${fields.beat} characters; a shot where two or more things happen must list them), recipe (the staged shot that fits it, one of: ${recipeMenu()}; leave it out when none fits), purpose (under 80 characters: why the shot is in the film), sound (under ${fields.sound} characters: what is heard besides speech, such as rain on glass or a crowd murmuring) and dialogue ([{"who":"","line":"","delivery":""}] with each spoken line quoted exactly as written, and delivery, under 80 characters, saying how the whole line is said: the energy, the pace and at most one pause, never naming or quoting a word of the line). places lists each distinct location when the short moves between places (two or more): a short name, one setting phrase a camera can see, and its light; set location on each shot to one place name. Leave places empty when the whole short is in one place. characters lists every person who appears and is not in the Cast list: a short first name and one look line a camera can see (woman or man, age, hair, skin tone, build, clothes), the same for the whole short. ${SEX_RULE} Give in voice one line on how they sound (pitch, pace, texture); use those names in every shot prompt, cast and dialogue, and never describe that person differently. layout says where everyone stands, once per place (place is empty when the short has one place): each person's side of the frame (left or right) and, in by, the fixed prop they belong to; and each fixed prop's side. Every shot of that place keeps those sides. The top-level scene is the one place the whole short is set in, in one short phrase per field, repeated in every shot by the app: for a short set in one place always fill setting and lighting, and put the fixed layout in props (what stands frame-left, frame-right and behind); leave its fields empty when a Scenes list is given or the short moves between places.${brief ? craftRules(brief.limits, { format: brief.format, genre: brief.genre, tone: brief.tone }) : ` ${FILMABLE_FIELDS}`}`;
}

/** `room` is the model-sized room a shot was planned with (`shotPromptRoom`), or the field sizes themselves; without it the fields keep their smallest sizes. */
export function parsePlan(
  text: string,
  cameraIds: readonly string[] = plannerCameraIds(),
  room?: number | null | PlanFieldRoom,
): { shots: PlannedShot[]; story: string; truncated: boolean; scene?: ProjectScene; characters?: PlannedCharacter[]; places?: PlannedPlace[]; layout?: PlannedLayout[]; /** Named things a script's scenes share, each with one look. */ things?: PropItem[] } | { error: "unreadable" } {
  const body = stripOneFence(text);
  let parsed: unknown;
  try {
    parsed = JSON.parse(body) as unknown;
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
  for (const row of shotsRaw.slice(0, PLANNER_MAX_SHOTS)) {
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
  return { shots, story, truncated: shotsRaw.length > PLANNER_MAX_SHOTS, ...(things.length ? { things } : {}), ...(scene ? { scene } : {}), ...(characters.length ? { characters } : {}), ...(places.length ? { places } : {}), ...(layout.length ? { layout } : {}) };
}

/** At most eight, each named once, each with a setting. */
function asPlaces(raw: unknown): PlannedPlace[] {
  if (!Array.isArray(raw)) return [];
  const out: PlannedPlace[] = [];
  for (const row of raw) {
    const rec = row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    const text = (key: string, max: number) => (typeof rec?.[key] === "string" ? clipText((rec[key] as string).replace(/\s+/g, " "), max) : "");
    const place = { name: text("name", 40), setting: text("setting", PLACE_SETTING_MAX), lighting: text("lighting", PLACE_LIGHT_MAX) };
    if (!place.name || !place.setting || out.some((p) => p.name.toLowerCase() === place.name.toLowerCase())) continue;
    out.push(place);
    if (out.length === 8) break;
  }
  return out;
}

/** A person the planner invented: a name and one look line, kept the same for the whole short. */
export type PlannedCharacter = { name: string; look: string; /** How they sound, in one line. */ voice?: string };

/** At most eight, each named once. A narrator is a voice, not a person on screen, so it is never a character. */
function asCharacters(raw: unknown): PlannedCharacter[] {
  if (!Array.isArray(raw)) return [];
  const out: PlannedCharacter[] = [];
  for (const row of raw) {
    const rec = row && typeof row === "object" && !Array.isArray(row) ? (row as Record<string, unknown>) : null;
    const name = typeof rec?.name === "string" ? rec.name.trim().slice(0, 40) : "";
    const look = typeof rec?.look === "string" ? clipText(rec.look.replace(/\s+/g, " "), 200) : "";
    if (!name || /^narrator$/i.test(name) || out.some((c) => c.name.toLowerCase() === name.toLowerCase())) continue;
    const voice = typeof rec?.voice === "string" ? clipText(rec.voice.replace(/\s+/g, " "), 120) : "";
    out.push({ name, look, ...(voice ? { voice } : {}) });
    if (out.length === 8) break;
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
  if (!prompt) return null;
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

/** Optional keys. An id the app does not know is dropped; a plan without them parses as before. */
function asExtras(rec: Record<string, unknown>, fields: PlanFieldRoom): Pick<PlannedShot, "framing" | "lens" | "blocking" | "motion" | "endState" | "openState" | "openPeople" | "cast" | "scene" | "place" | "paragraph" | "shotType" | "cameraMotion" | "viewpoint" | "beats" | "dialogue" | "location" | "sound" | "visual" | "recipe" | "purpose"> {
  const out: ReturnType<typeof asExtras> = {};
  const paragraph = typeof rec.paragraph === "number" ? rec.paragraph : typeof rec.paragraph === "string" ? Number(rec.paragraph) : NaN;
  if (Number.isInteger(paragraph) && paragraph >= 1) out.paragraph = paragraph;
  if (typeof rec.scene === "string") out.scene = rec.scene.trim().slice(0, 80);
  if (typeof rec.place === "string" && rec.place.trim()) out.place = rec.place.trim().slice(0, 80);
  const cast = Array.isArray(rec.cast) ? rec.cast.filter((row): row is string => typeof row === "string" && !!row.trim()).map((row) => row.trim().slice(0, 80)).slice(0, 14) : [];
  // An empty list is kept: it says nobody is in the shot.
  if (cast.length || Array.isArray(rec.cast)) out.cast = cast;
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
  const cameraMotion = typeof rec.cameraMotion === "string" ? rec.cameraMotion.trim().slice(0, 80) : "";
  if (cameraMotion) out.cameraMotion = cameraMotion;
  const viewpoint = typeof rec.viewpoint === "string" ? rec.viewpoint.trim().slice(0, 60) : "";
  if (viewpoint) out.viewpoint = viewpoint;
  const beats = Array.isArray(rec.beats) ? rec.beats.filter((b): b is string => typeof b === "string" && !!b.trim()).map((b) => clipText(b, fields.beat)).slice(0, 4) : [];
  if (beats.length) out.beats = beats;
  const dialogue = Array.isArray(rec.dialogue)
    ? rec.dialogue.flatMap((d) => { const r = d as { who?: unknown; line?: unknown; delivery?: unknown } | null; const delivery = typeof r?.delivery === "string" ? clipText(r.delivery.replace(/\s+/g, " "), 120) : ""; return r && typeof r.who === "string" && typeof r.line === "string" && r.line.trim() ? [{ who: r.who.trim().slice(0, 60), line: r.line.trim().slice(0, 300), ...(delivery ? { delivery } : {}) }] : []; }).slice(0, 4)
    : [];
  if (dialogue.length) out.dialogue = dialogue;
  const location = typeof rec.location === "string" ? rec.location.trim().slice(0, 40) : "";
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
  if (Array.isArray(rec.openPeople)) out.openPeople = rec.openPeople.filter((row): row is string => typeof row === "string" && !!row.trim()).map((row) => row.trim().slice(0, 80)).slice(0, 14);
  return out;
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
