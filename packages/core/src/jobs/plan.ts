import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import { invalidInput } from "../errors.js";
import type { PredictionUrls } from "../provider/models.js";
import { assignSchemaScalar, collectEnum, inputProps, type JsonSchema, type OpenApiSchema } from "../provider/schema.js";
import { isAspectRatio, type Project, type ReferenceUse, type Shot } from "../types.js";
import { parseReferenceUses } from "../validate.js";
import { isGenreId } from "../planner/genres.js";
import type { FilmModels } from "../planner/film-models.js";
import { parseWorld } from "../planner/world.js";

// A 20-shot plan is a long reply from a slow model, and the paid window is counted from the start of the job, so scene looks share it.
export const PLAN_JOB_TIMEOUT_MS = 360_000;
/** A layout draft: a draft and a repair, each up to the paid call limit, plus the optional look-and-revise. */
export const SCENE_JOB_TIMEOUT_MS = 900_000;
export const PLAN_PAID_TIMEOUT_MS = 300_000;
export const PLAN_MAX_ATTEMPTS = 2;
/** The least room asked for an answer, on a model that takes a number for it. */
export const PLAN_OUTPUT_TOKENS = 8192;
/** About what one fully written shot takes, what a plan holds besides its shots, and room to think on top, in tokens. */
const SHOT_TOKENS = 600, PLAN_TOKENS = 2500, THINKING_TOKENS = 16_000;

/**
 * The room asked for an answer: enough for as many shots as the film may have, and for the thinking, where asked for. A fixed
 * figure held about eighteen full shots, and a longer film came back cut off and unreadable.
 */
export function planOutputTokens(shots = 0, thinks = false): number {
  return Math.max(PLAN_OUTPUT_TOKENS, PLAN_TOKENS + Math.max(0, Math.ceil(shots)) * SHOT_TOKENS) + (thinks ? THINKING_TOKENS : 0);
}

/**
 * What a film that has a plan becomes along with one made from another idea. It travels with that plan, and nothing of the film
 * changes before the plan is ready: one that cannot start, fails or is stopped leaves the film as it was. `models` is null where
 * the film goes back to following Settings.
 */
export type NewIdea = Partial<Pick<Project, "title" | "aspectRatio" | "aspectSource">> & Partial<Pick<Project["world"], "defaults" | "memory" | "scene" | "sound">> & { models?: FilmModels | null };

export type PlanPayload = {
  /** Reviewed scene positions; all other authored shots and takes stay untouched. */
  replanIndices?: number[];
  /** The plan an alternative is made from. `framing` and `spec` hold what each shot says and does (`plannedParts`). */
  baseShots?: Array<Pick<Shot, "prompt" | "durationSec" | "cameraPresetId" | "stylePresetId" | "mood" | "lighting" | "cut" | "references"> & Partial<Pick<Shot, "framing" | "spec">>>;
  projectId: string;
  short: string;
  storyHelp: boolean;
  format: string | null;
  /** A genre id the person chose; absent lets the planner pick the one that fits the brief. */
  genre?: string | null;
  replace: boolean;
  /** Set where the plan takes the place of one made from another idea: all of that one goes, finished shots too, once this one is ready. */
  newIdea?: NewIdea;
  variant: { setting: "format" | "hook" | "length"; value: string } | null;
  references: ReferenceUse[];
  /**
   * Pictures the person brought for the plan's shots to start from as they are, in order, where its kind starts from a
   * picture (`FormatMedia.pictures`). The first shots that take a picture start from them, and no picture is made for them.
   */
  starts?: ReferenceUse[];
  /** What the script calls the places among the attached pictures, by the picture's id. A picture with a name of its own in the Library needs none. */
  placeNames?: Record<string, string>;
  /** Improve rewrites one prompt with the model profile's rules and writes no shots. The person must Accept the result. */
  mode?: "improve" | "scene" | "tailor";
  /** `tailor` shortens a Recast direction to the room Riff's lines leave, taking out what they already say. Nothing is applied: the person accepts it. */
  tailor?: { riffWords: string; maxChars: number; castNames: string[] };
  /** `scene` drafts a 3D layout scene for a blocked shot from `short`. Nothing is applied: the person reviews it in the blocking view. */
  improve?: { modelId: string | null; imageToVideo: boolean; castNames: string[]; /** A picture prompt, not a clip's. */ media?: "video" | "image"; /** Who and what is in it, kept true. */ context?: string; /** The model's prompt limit. */ maxChars?: number | null; /** A Planner shot: its labelled lines are kept as written. */ planner?: boolean;
    /** A Planner shot: which one, what its film is held to and what the storyboard already says about it. Its new words are written to them. */
    shot?: { id: string; film: string[]; facts: string[] } };
  /** `scene` only: after the draft, look at a few drawn frames and fix what is wrong (up to two vision calls). Off by default. */
  revise?: boolean;
  /** `scene` only: the saved shot this layout is for. The worker saves the drafted scene onto it, so leaving the screen keeps it. */
  sceneShotId?: string;
};

export type PlanResult = {
  shotCount: number;
  story: string;
  artifactSha256: string | null;
  costMicroUsd: number;
  costSource: "reported" | "not_reported";
  providerJobId: string;
  /** The passes this plan was made in, when it was planned in steps. */
  passes?: Array<"treatment" | "beats" | "shots" | "review" | "lines">;
  /** What the review found and changed. */
  review?: { lints: number; edits: number };
  /** What the free direction checks corrected after planning, by kind (feeling, pace, sign and so on). */
  directed?: Record<string, number>;
  /** Why the plan was made in one step though steps or the review were asked for. */
  passNote?: string;
};

export type PlanCheckpoint = {
  predictionId?: string;
  callId?: string | null;
  urls?: PredictionUrls | null;
  requestId?: string | null;
  charged?: boolean;
};

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput(`${label} is not valid.`, "Send a JSON object.");
  return raw as Record<string, unknown>;
}

function asString(raw: unknown, fallback: string): string {
  return typeof raw === "string" ? raw : fallback;
}

function asNullableString(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export function emptyPlanPayload(): PlanPayload {
  return {
    projectId: "",
    short: "",
    storyHelp: false,
    format: null,
    replace: false,
    variant: null,
    references: [],
  };
}

export function assertPlanPayload(raw: unknown): PlanPayload {
  const row = asRecord(raw, "The job payload");
  const short = asString(row.short, "").trim();
  if (!short) throw invalidInput("Describe the short and plan the shots.", "");
  const projectId = asString(row.projectId, "").trim();
  if (!projectId) throw invalidInput("The project was not found.", "Reload the page.");
  const variantRaw = row.variant;
  let variant: PlanPayload["variant"] = null;
  if (variantRaw && typeof variantRaw === "object" && !Array.isArray(variantRaw)) {
    const rec = variantRaw as Record<string, unknown>;
    const setting = rec.setting;
    if (setting === "format" || setting === "hook" || setting === "length") {
      variant = { setting, value: asString(rec.value, "").trim() };
    }
  }
  return {
    projectId,
    short,
    storyHelp: row.storyHelp === true,
    format: asNullableString(row.format),
    ...(isGenreId(row.genre) ? { genre: row.genre } : {}),
    replace: row.replace === true,
    ...(row.newIdea && typeof row.newIdea === "object" && !Array.isArray(row.newIdea) ? { newIdea: parseNewIdea(row.newIdea as Record<string, unknown>) } : {}),
    variant,
    references: parseReferenceUses(row.references),
    ...(() => { const starts = parseReferenceUses(row.starts); return starts.length ? { starts } : {}; })(),
    ...(() => { const named = Object.entries(row.placeNames && typeof row.placeNames === "object" ? row.placeNames as Record<string, unknown> : {}).flatMap(([id, name]) => (typeof name === "string" && name.trim() ? [[id, name.trim().slice(0, 60)] as const] : [])); return named.length ? { placeNames: Object.fromEntries(named) } : {}; })(),
    ...(Array.isArray(row.replanIndices) ? { replanIndices: [...new Set(row.replanIndices.filter((n): n is number => Number.isInteger(n) && n >= 0))] } : {}),
    ...(row.mode === "tailor" ? { mode: "tailor" as const, tailor: parseTailorOpts(row.tailor) } : row.mode === "improve" ? { mode: "improve" as const, improve: parseImproveOpts(row.improve) } : row.mode === "scene" ? { mode: "scene" as const, ...(row.revise === true ? { revise: true } : {}), ...(typeof row.sceneShotId === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(row.sceneShotId) ? { sceneShotId: row.sceneShotId } : {}) } : {}),
    ...(Array.isArray(row.baseShots) ? { baseShots: row.baseShots as PlanPayload["baseShots"] } : {}),
  };
}

function parseNewIdea(raw: Record<string, unknown>): NewIdea {
  const world = parseWorld(raw);
  const idea: NewIdea = {
    ...(typeof raw.title === "string" && raw.title.trim() ? { title: raw.title.trim() } : {}),
    ...(isAspectRatio(raw.aspectRatio) ? { aspectRatio: raw.aspectRatio } : {}),
    ...(raw.aspectSource === "user" ? { aspectSource: "user" as const } : {}),
    // Only what was sent: a part of the film nobody chose anew stays as it is.
    ...("memory" in raw ? { memory: world.memory } : {}), ...("defaults" in raw ? { defaults: world.defaults } : {}),
    ...("scene" in raw ? { scene: world.scene } : {}), ...(world.sound ? { sound: world.sound } : {}),
    ...("models" in raw ? { models: world.models ?? null } : {}),
  };
  // A job carries plain data: a setting that is there but empty is left out.
  return JSON.parse(JSON.stringify(idea)) as NewIdea;
}

function parseTailorOpts(raw: unknown): NonNullable<PlanPayload["tailor"]> {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const riffWords = typeof r.riffWords === "string" ? r.riffWords.trim().slice(0, 8000) : "";
  const maxChars = typeof r.maxChars === "number" && Number.isFinite(r.maxChars) ? Math.floor(r.maxChars) : 0;
  if (!riffWords || maxChars < 1) throw invalidInput("Tailor needs the room your direction has.", "Look at the clip again, then try.");
  return { riffWords, maxChars, castNames: Array.isArray(r.castNames) ? r.castNames.filter((n): n is string => typeof n === "string").slice(0, 8) : [] };
}

function parseImproveOpts(raw: unknown): NonNullable<PlanPayload["improve"]> {
  const r = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return {
    modelId: typeof r.modelId === "string" ? r.modelId : null,
    imageToVideo: r.imageToVideo === true,
    castNames: Array.isArray(r.castNames) ? r.castNames.filter((n): n is string => typeof n === "string").slice(0, 8) : [],
    ...(r.media === "image" ? { media: "image" as const } : {}),
    ...(typeof r.context === "string" && r.context.trim() ? { context: r.context.trim().slice(0, 1500) } : {}),
    ...(typeof r.maxChars === "number" && Number.isFinite(r.maxChars) && r.maxChars > 0 ? { maxChars: Math.floor(r.maxChars) } : {}),
    ...(r.planner === true ? { planner: true } : {}),
    ...(() => {
      const shot = r.shot && typeof r.shot === "object" && !Array.isArray(r.shot) ? (r.shot as Record<string, unknown>) : null;
      const lines = (raw: unknown) => (Array.isArray(raw) ? raw.filter((line): line is string => typeof line === "string" && line.trim() !== "") : []);
      return shot && typeof shot.id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(shot.id) ? { shot: { id: shot.id, film: lines(shot.film), facts: lines(shot.facts) } } : {};
    })(),
  };
}

export type SceneJobResult = { scene: { spec: import("../blocking/spec.js").SceneSpec | null; line: string | null; revised?: boolean }; costMicroUsd: number; costSource: "reported" | "not_reported"; providerJobId: string };

export type TailorJobResult = { tailor: { prompt: string; changed: boolean; line: string | null }; costMicroUsd: number; costSource: "reported" | "not_reported"; providerJobId: string };

export type ImproveJobResult = { improve: { prompt: string; changed: boolean; line: string | null }; costMicroUsd: number; costSource: "reported" | "not_reported"; providerJobId: string };

export function planIdempotencyKey(payload: PlanPayload, hash: IncrementalHash): string {
  if (payload.mode === "scene") return `scene:${payload.projectId}:${hashJson({ short: payload.short, ...(payload.revise ? { revise: true } : {}), ...(payload.sceneShotId ? { shot: payload.sceneShotId } : {}) }, hash).slice(0, 32)}`;
  if (payload.mode === "tailor") return `tailor:${payload.projectId}:${hashJson({ short: payload.short, tailor: payload.tailor as unknown as Json }, hash).slice(0, 32)}`;
  if (payload.mode === "improve") return `improve:${payload.projectId}:${hashJson({ short: payload.short, improve: payload.improve as unknown as Json }, hash).slice(0, 32)}`;
  if (payload.variant) {
    // A short value (a format id, a length) stays readable; a sentence (a format's hook) is carried by the hash instead.
    const plain = /^[\w.-]{1,40}$/.test(payload.variant.value);
    return `plan:${payload.projectId}:variant:${payload.variant.setting}:${plain ? payload.variant.value : "text"}:${hashJson(
      { short: payload.short, replanIndices: payload.replanIndices ?? [], storyHelp: payload.storyHelp, format: payload.format, ...(payload.genre ? { genre: payload.genre } : {}), ...(payload.placeNames ? { placeNames: payload.placeNames } : {}), references: payload.references as unknown as Json, ...(plain ? {} : { value: payload.variant.value }) },
      hash,
    ).slice(0, 24)}`;
  }
  return `plan:${payload.projectId}:${hashJson(
    { short: payload.short, replanIndices: payload.replanIndices ?? [], storyHelp: payload.storyHelp, format: payload.format, ...(payload.genre ? { genre: payload.genre } : {}), ...(payload.placeNames ? { placeNames: payload.placeNames } : {}), references: payload.references as unknown as Json, ...(payload.starts?.length ? { starts: payload.starts as unknown as Json } : {}), ...(payload.newIdea ? { newIdea: payload.newIdea as unknown as Json } : {}) },
    hash,
  ).slice(0, 32)}`;
}

function acceptsNumber(prop: JsonSchema | undefined): boolean {
  if (!prop) return false;
  const types = [prop.type, ...(prop.anyOf ?? []).map((row) => row.type)].flat().filter((row): row is string => typeof row === "string");
  return types.includes("integer") || types.includes("number");
}

function numberMaximum(prop: JsonSchema | undefined): number | undefined {
  if (typeof prop?.maximum === "number") return prop.maximum;
  return prop?.anyOf?.find((row) => typeof row.maximum === "number")?.maximum;
}

/**
 * How much a text model works out before it answers, for a model whose schema lists a setting for it. Those settings default
 * to none, so a model never told to think writes a whole film straight off, first word to last. `plan` is a film made from
 * a brief or a script: everything after it is made from it, and it costs cents. `check` reads a finished plan or rewrites a
 * few lines. A call that names neither leaves the model's own default.
 */
export type TextEffort = "plan" | "check";
const EFFORT: Record<TextEffort, readonly string[]> = { plan: ["medium", "high", "low"], check: ["low", "medium"] };
/** The names the setting goes by. */
const EFFORT_KEYS = ["reasoning_effort", "thinking_level"] as const;

/** The model's own word for this much thinking: the first it lists, most wanted first. Empty when it has no such setting. */
function effortInput(props: Record<string, JsonSchema>, effort: TextEffort | undefined): { [key: string]: Json } {
  const key = effort && EFFORT_KEYS.find((name) => name in props);
  if (!key) return {};
  const listed = collectEnum(props[key]);
  const word = EFFORT[effort].find((value) => listed.includes(value));
  return word ? { [key]: word } : {};
}

/** Map planner text onto the live Input field names. `modelId` is set only when that name is one of the schema's listed models. */
export function buildPlanInput(schema: OpenApiSchema | null | undefined, prompt: string, modelId?: string | null, opts: { effort?: TextEffort; /** The most shots the answer may hold. */ shots?: number } = {}): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  if ("prompt" in props || Object.keys(props).length === 0) input.prompt = prompt;
  else if ("messages" in props) input.messages = [{ role: "user", content: prompt }];
  if (modelId) assignSchemaScalar(input, props, "model", modelId);
  const effort = effortInput(props, opts.effort);
  // A plan is a long reply; ask for room when the model lists an output budget, within its own maximum. A budget the model
  // leaves empty by default (`max_completion_tokens`) is its own full room: it is named only for a call that thinks, whose
  // cost would otherwise have no end.
  const thinks = Object.keys(effort).length > 0;
  const budgetKey = ["max_tokens", "max_new_tokens", "max_output_tokens", ...(thinks ? ["max_completion_tokens"] : [])].find((key) => acceptsNumber(props[key]));
  if (budgetKey) {
    const max = numberMaximum(props[budgetKey]);
    const room = planOutputTokens(opts.shots, thinks);
    input[budgetKey] = typeof max === "number" && Number.isFinite(max) ? Math.min(room, max) : room;
  }
  return { ...input, ...effort };
}
