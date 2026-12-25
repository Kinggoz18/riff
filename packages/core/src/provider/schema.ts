import { invalidInput } from "../errors.js";
import { MODEL_ROLES, type ModelRole } from "./roles.js";
import { taskEndpoint } from "./task-endpoints.js";

export type JsonSchema = {
  $ref?: string;
  type?: string | string[];
  format?: string;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  items?: JsonSchema;
  enum?: unknown[];
  minimum?: number;
  multipleOf?: number;
  default?: unknown;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
  maxLength?: number;
  description?: string;
  anyOf?: JsonSchema[];
  oneOf?: JsonSchema[];
  allOf?: JsonSchema[];
  "x-fal"?: {
    min_duration?: number;
    max_duration?: number;
    max_file_size?: number;
    min_width?: number;
    max_width?: number;
    min_height?: number;
    max_height?: number;
  };
};

export type OpenApiSchema = {
  openapi?: string;
  paths?: Record<string, unknown>;
  components?: { schemas?: Record<string, JsonSchema> };
};

export type SourceClipLimits = {
  min: number | null; max: number | null; totalMax: number | null;
  count: number | null; sizeMb: number | null; pxRange: [number, number] | null; minFps: number | null;
  /** Smallest and largest picture area (width × height, in pixels) a model takes, when it states its size as example sizes such as "between 640x640 and 834x1112" rather than as sides. */
  pxArea?: [number, number] | null;
  /** The longest single shot (the run between two cuts) a clip may hold, when the model states one: "no single shot longer than 15 seconds". */
  shotMax?: number | null;
};
export type VideoOutputLimits = {
  min: number | null; max: number | null; step: number | null;
  resolutions: string[] | "none";
  durations: number[];
  modeResolutions?: Record<string, string>;
  /** A clip that starts from a picture takes that picture's shape, so the listed shapes (if any) bind only a clip made from words. */
  aspectFromPicture?: boolean;
  /** `maxWithEndFrame`: how many reference pictures go beside a first and a last frame, when the model limits that. */
  referenceSettings?: { durationSec?: number; aspectRatio?: string; excludedResolutions?: string[]; maxReferenceImages?: number; maxWithEndFrame?: number };
};
export type VideoLimits = { sourceClip: SourceClipLimits; output: VideoOutputLimits };

export type ModelCapabilities = VideoLimits & {
  prompt: boolean;
  promptRequired: boolean;
  textIn: boolean;
  textOut: boolean;
  imageIn: boolean;
  imagesIn: boolean;
  imageOut: boolean;
  videoIn: boolean;
  videoOut: boolean;
  audioIn: boolean;
  clickCoordinates: boolean;
  maskType: boolean;
  pointsPerSide: boolean;
  pointPrompts: boolean;
  applyMask: boolean;
  segmentPrompt: boolean;
  stem: boolean;
  draft: boolean;
  depthHints: boolean;
  upscaleHints: boolean;
  /** The schema asks for a piece of music: a length for the whole piece, an instrumental switch, lyrics or a plan of sections. */
  musicHints: boolean;
  resolutions: string[];
  durationMin: number | null;
  durationMax: number | null;
  referenceImageMax: number | null;
  imageCountMax: number;
  promptMax: number | null;
  acceptsReferenceVideo: boolean;
  /** The schema lists a switch for the model's own sound. */
  nativeAudio: boolean;
  /** The model makes sound with every clip and lists no switch for it (`ALWAYS_SOUND`). */
  alwaysAudio: boolean;
  negativeField: boolean;
};

const EMPTY: ModelCapabilities = {
  sourceClip: { min: null, max: null, totalMax: null, count: 0, sizeMb: null, pxRange: null, minFps: null },
  output: { min: null, max: null, step: null, resolutions: "none", durations: [] },
  prompt: false,
  promptRequired: false,
  textIn: false,
  textOut: false,
  imageIn: false,
  imagesIn: false,
  imageOut: false,
  videoIn: false,
  videoOut: false,
  audioIn: false,
  clickCoordinates: false,
  maskType: false,
  pointsPerSide: false,
  pointPrompts: false,
  applyMask: false,
  segmentPrompt: false,
  stem: false,
  draft: false,
  depthHints: false,
  upscaleHints: false,
  musicHints: false,
  resolutions: [],
  durationMin: null,
  durationMax: null,
  referenceImageMax: null,
  imageCountMax: 1,
  promptMax: null,
  acceptsReferenceVideo: false,
  nativeAudio: false,
  alwaysAudio: false,
  negativeField: false,
};

const IMAGE_ONE = new Set([
  "image",
  "media",
  "start_image",
  "first_frame_image",
  "first_frame",
  "last_frame",
  "last_frame_image",
  "start_frame",
  "end_image",
  "input_image",
  "init_image",
  "subject_reference",
  "image_url",
  "start_image_url",
]);
const IMAGE_MANY = new Set([
  "images",
  "image_input",
  "reference_images",
  "input_images",
  "style_reference_images",
  "image_urls",
  "reference_image_urls",
  "image_references",
]);
/** The single picture fields that hold a clip's first or last frame. They are not places for pictures of a cast. */
const FRAME_ONLY = new Set(["start_image", "start_image_url", "first_frame", "first_frame_image", "start_frame", "last_frame", "last_frame_image", "end_image", "end_image_url"]);
const VIDEO_ONE = new Set(["video", "media", "input_video", "reference_video", "start_video", "source_video", "input_image_or_video", "video_url", "video_path", "base_video"]);
const VIDEO_MANY = new Set(["videos", "reference_videos", "video_urls", "reference_video_urls"]);
const AUDIO_ONE = new Set(["audio", "input_audio", "audio_url", "audio_file"]);
const IMAGE_COUNT_KEYS = ["num_images", "n", "num_outputs", "number_of_images"] as const;
const NATIVE_AUDIO = ["generate_audio", "generate_audio_switch", "with_audio", "enable_audio"] as const;

function isBooleanProp(schema: JsonSchema | undefined): boolean {
  if (!schema) return false;
  return asList(schema.type).includes("boolean");
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

function schemaRefName(node: unknown): string | null {
  const row = rec(node);
  const ref = typeof row?.$ref === "string" ? row.$ref : "";
  const m = ref.match(/^#\/components\/schemas\/([^/]+)$/);
  return m?.[1] ?? null;
}

function jsonContentSchema(container: unknown): unknown {
  const row = rec(container);
  const content = rec(row?.content);
  const app = rec(content?.["application/json"]);
  return app?.schema;
}

function namedSchema(schemas: Record<string, JsonSchema>, kind: "Input" | "Output"): string | null {
  if (schemas[kind]) return kind;
  const names = Object.keys(schemas).filter((n) => n !== "QueueStatus" && n.endsWith(kind));
  return names[0] ?? null;
}

function requestBodySchemaName(openapi: OpenApiSchema): string | null {
  const paths = rec(openapi.paths);
  if (!paths) return null;
  for (const [path, ops] of Object.entries(paths)) {
    if (path.includes("/requests/")) continue;
    const post = rec(rec(ops)?.post);
    const name = schemaRefName(jsonContentSchema(post?.requestBody));
    if (name) return name;
  }
  return null;
}

function resultSchemaName(openapi: OpenApiSchema): string | null {
  const paths = rec(openapi.paths);
  if (!paths) return null;
  for (const [path, ops] of Object.entries(paths)) {
    if (!/\/requests\/\{[^}]+\}$/.test(path)) continue;
    const get = rec(rec(ops)?.get);
    const name = schemaRefName(jsonContentSchema(rec(get?.responses)?.["200"] ?? rec(get?.responses)?.["201"]));
    if (name && name !== "QueueStatus") return name;
  }
  return null;
}

/** Alias named Fal Input/Output (and requestBody/response $ref targets) onto Input/Output. */
export function normalizeOpenApi(openapi: OpenApiSchema | null | undefined): OpenApiSchema {
  if (!openapi) return {};
  const schemas = { ...(openapi.components?.schemas ?? {}) };
  if (!schemas.Input) {
    const name = requestBodySchemaName(openapi) ?? namedSchema(schemas, "Input");
    if (name && schemas[name]) schemas.Input = schemas[name]!;
  }
  if (!schemas.Output) {
    const name = resultSchemaName(openapi) ?? namedSchema(schemas, "Output");
    if (name && name !== "QueueStatus" && schemas[name]) schemas.Output = schemas[name]!;
  }
  return { ...openapi, components: { ...openapi.components, schemas } };
}

export function inputSchema(openapi: OpenApiSchema | null | undefined): JsonSchema | undefined {
  return normalizeOpenApi(openapi).components?.schemas?.Input;
}

function outputSchema(openapi: OpenApiSchema | null | undefined): JsonSchema | undefined {
  return normalizeOpenApi(openapi).components?.schemas?.Output;
}

export function inputProps(openapi: OpenApiSchema | null | undefined): Record<string, JsonSchema> {
  const schemas = normalizeOpenApi(openapi).components?.schemas ?? {};
  const resolve = (node: JsonSchema, seen = new Set<string>()): JsonSchema => {
    const name = schemaRefName(node);
    if (name && schemas[name] && !seen.has(name)) {
      return resolve({ ...schemas[name], ...node, $ref: undefined }, new Set([...seen, name]));
    }
    const parts = node.allOf?.map((part) => resolve(part, new Set(seen))) ?? [];
    return { ...Object.assign({}, ...parts), ...node, ...(parts.length ? { allOf: parts } : {}) };
  };
  return Object.fromEntries(Object.entries(inputSchema(openapi)?.properties ?? {}).map(([key, value]) => [key, resolve(value)]));
}

export function requiredInputFields(openapi: OpenApiSchema | null | undefined): string[] {
  return [...(inputSchema(openapi)?.required ?? [])];
}

function propsOf(input: JsonSchema | undefined): Record<string, JsonSchema> {
  return input?.properties ?? {};
}

function requiredOf(input: JsonSchema | undefined): Set<string> {
  return new Set(input?.required ?? []);
}

/** Live Input key that turns native sound on or off, or null when the model has none. */
export function nativeAudioKey(openapi: OpenApiSchema | null | undefined): string | null {
  const props = inputProps(openapi);
  for (const key of NATIVE_AUDIO) {
    if (isBooleanProp(props[key])) return key;
  }
  if (isBooleanProp(props.audio)) return "audio";
  return null;
}

/**
 * Models that make sound with every clip and list no switch for it, so nothing in their schema says a clip will speak. Each
 * was read from its own page: what the page says of sound, and the sound track of the page's own example clip.
 */
const ALWAYS_SOUND: ReadonlySet<string> = new Set([
  // https://replicate.com/kwaivgi/kling-v4.5-preview: "It generates video with sound"; "If you leave them out, the model chooses."
  "kwaivgi/kling-v4.5-preview",
  // https://replicate.com/kwaivgi/kling-v4-flash: "It makes 720p videos from 3 to 20 seconds long, with sound".
  "kwaivgi/kling-v4-flash",
  // https://replicate.com/kwaivgi/kling-v4.0: its page does not mention sound; its example, whose words ask for none, has a sound track.
  "kwaivgi/kling-v4.0",
  // https://fal.ai/learn/devs/minimax-h3-vs-minimax-h3-max: both make "native audio composed with the picture". H3 Max lists a switch for it and H3 does not.
  "minimax/h3/reference-to-video",
  // https://fal.ai/models/kling/v4.5-preview/image-to-video: the same model as Replicate's 4.5 preview; fal's page does not mention sound.
  "kling/v4.5-preview/image-to-video",
  "kling/v4.5-preview/text-to-video",
  "kling/v4.5-preview/reference-to-video",
  // https://fal.ai/learn/devs/happy-wan-vs-kling-4: no switch for sound, "though every Kling 4.0 clip in my tests came back with sound".
  "kling/v4/reference-to-video",
]);

/** Live Input key for a negative prompt, or null when the model lists none. Negatives are never put in the positive prompt. */
export function negativeKey(openapi: OpenApiSchema | null | undefined): string | null {
  const props = inputProps(openapi);
  for (const key of ["negative_prompt", "negative"]) if (props[key] && props[key]!.type !== "boolean") return key;
  return null;
}

export function nativeAudioSupported(openapi: OpenApiSchema | null | undefined): boolean {
  return nativeAudioKey(openapi) !== null;
}
const MUSIC = new Set(["seconds_total", "music_length_ms", "music_length", "force_instrumental", "instrumental", "composition_plan", "lyrics", "song_length"]);
/** Fields only a model that speaks asks for: the voice, and how its sound is saved. */
const SPEECH = new Set(["voice_id", "voice", "sample_rate", "audio_format"]);
/** How a model that adds sound to a clip describes its prompt ("Text prompt for generated audio", "avoid certain sounds"). */
const SOUND_WORDS = /\b(audio|sounds?|foley)\b/i;
const DURATION = new Set(["duration", "seconds", "num_frames"]);
const DEPTH = new Set(["max_res", "process_length", "save_npz", "num_denoising_steps", "input_is_video", "window_size", "colormap", "include_raw_depths", "raw_depths", "encoder"]);
const UPSCALE = new Set(["scale", "upscale_factor", "upscale_mode", "target_resolution"]);

function asList(v: string | string[] | undefined): string[] {
  if (!v) return [];
  return typeof v === "string" ? [v] : v;
}

function isUri(schema: JsonSchema | undefined): boolean {
  if (!schema) return false;
  if (schema.format === "uri" || schema.format === "uri-reference") return true;
  for (const alt of [...(schema.anyOf ?? []), ...(schema.oneOf ?? [])]) if (isUri(alt)) return true;
  return false;
}

function itemSchema(schema: JsonSchema | undefined): JsonSchema | undefined {
  return schema?.items;
}

function numericBound(schema: JsonSchema | undefined, key: "minimum" | "maximum"): number | null {
  if (!schema) return null;
  const direct = schema[key];
  if (typeof direct === "number" && Number.isFinite(direct)) return direct;
  const alts = [...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])];
  const found: number[] = [];
  for (const alt of alts) {
    const n = numericBound(alt, key);
    if (n !== null) found.push(n);
  }
  if (found.length === 0) return null;
  return key === "minimum" ? Math.min(...found) : Math.max(...found);
}

function collectResolutions(props: Record<string, JsonSchema>): string[] {
  const out: string[] = [];
  for (const key of ["resolution", "target_resolution", "mode"]) {
    for (const v of collectEnum(props[key])) {
      if (typeof v !== "string") continue;
      const m = v.match(/(\d{3,4}p|4k|2k)/i);
      if (m) out.push(m[1]!.toLowerCase());
    }
    const desc = descriptionTree(props[key]);
    for (const m of desc.matchAll(/\b(\d{3,4}p|4k|2k)\b/gi)) {
      const tok = m[1]!.toLowerCase();
      if (!out.includes(tok)) out.push(tok);
    }
  }
  return out;
}

export function collectEnum(schema: JsonSchema | undefined): unknown[] {
  if (!schema) return [];
  // A field that links to its list holds it twice once unpacked (`inputProps`): on itself, and in the part it came from.
  return [...new Set([...(schema.enum ?? []), ...[...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])].flatMap(collectEnum)])];
}

function enumNumbers(schema: JsonSchema | undefined): number[] {
  const nums: number[] = [];
  for (const item of collectEnum(schema)) {
    const n = typeof item === "number" ? item : typeof item === "string" ? Number(item) : NaN;
    if (Number.isFinite(n) && n > 0) nums.push(n);
  }
  return nums;
}

/** The shortest and longest length a duration field takes, wherever its schema says so: on the field, inside a nullable part of it, or in its words. */
export function durationBounds(prop: JsonSchema | undefined): { min: number | null; max: number | null } {
  const min = numericBound(prop, "minimum");
  const max = numericBound(prop, "maximum");
  // A minimum of -1 is a "model decides" marker, not a length. The real floor is then in the text ("between 4 and 15 seconds, or -1 ...").
  const described = prop?.description?.match(/(?:between\s+)?(\d+)\s*(?:-|to|–|and)\s*(\d+)\s*(?:seconds?|s)\b/i);
  if (min !== null || max !== null) return { min: min === -1 ? (described ? Number(described[1]) : null) : min, max };
  const nums = enumNumbers(prop);
  if (!nums.length) {
    const range = prop?.description?.match(/(?:supports?\s+)?(\d+)\s*(?:-|to|–)\s*(\d+)\s*(?:seconds?|s)\b/i);
    return range ? { min: Number(range[1]), max: Number(range[2]) } : { min: null, max: null };
  }
  return { min: collectEnum(prop).some(value => Number(value) === -1) ? null : Math.min(...nums), max: Math.max(...nums) };
}

function collectTypes(schema: JsonSchema | undefined): string[] {
  if (!schema) return [];
  const out = [...asList(schema.type)];
  for (const alt of [...(schema.anyOf ?? []), ...(schema.oneOf ?? []), ...(schema.allOf ?? [])]) {
    out.push(...collectTypes(alt));
  }
  return [...new Set(out.filter((t) => t && t !== "null"))];
}

function foldToken(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function enumAliases(value: string): string[] {
  const folded = foldToken(value);
  const aliases = new Set([folded]);
  const table: Record<string, string[]> = {
    "480p": ["480p", "480", "sd"],
    "720p": ["720p", "720", "hd"],
    "768p": ["768p", "768"],
    "1080p": ["1080p", "1080", "fhd", "fullhd"],
    "1k": ["1k"],
    "2k": ["2k"],
    "4k": ["4k"],
    "1:1": ["1:1", "square", "squarehd"],
    "16:9": ["16:9", "landscape169"],
    "9:16": ["9:16", "portrait169"],
    "4:3": ["4:3", "landscape43"],
    "3:4": ["3:4", "portrait43"],
  };
  for (const extra of table[folded] ?? []) aliases.add(foldToken(extra));
  const px = folded.match(/^(\d+)p$/);
  if (px) aliases.add(px[1]!);
  return [...aliases];
}

function enumItemKey(item: unknown): string | null {
  if (typeof item === "string") return foldToken(item);
  if (typeof item === "number" || typeof item === "boolean") return String(item);
  return null;
}

function numericFromLabel(value: string): number | null {
  const m = value.trim().toLowerCase().match(/^(\d+)p?$/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) ? n : null;
}

function matchEnum(prop: JsonSchema, value: string | number | boolean): string | number | boolean | undefined {
  const items = collectEnum(prop);
  if (!items.length) return undefined;
  for (const item of items) {
    if (item === value) return item as typeof value;
  }
  if (typeof value === "number") {
    const rounded = Math.round(value);
    for (const item of items) {
      if (item === rounded) return item as number;
      if (item === String(value) || item === String(rounded)) return item as string;
    }
    // A length listed as words with a unit ("5s", "10 sec"): the nearest listed length, in the model's own spelling.
    const timed = items.flatMap((item) => { const m = typeof item === "string" ? /^\s*(\d+(?:\.\d+)?)\s*(?:s|sec|secs|seconds?)\s*$/i.exec(item) : null; return m ? [{ item: item as string, n: Number(m[1]) }] : []; });
    if (timed.length && timed.length === items.length) return timed.reduce((best, t) => (Math.abs(t.n - value) < Math.abs(best.n - value) ? t : best)).item;
    const nums = enumNumbers(prop);
    if (nums.length) {
      const closest = nums.reduce((best, n) => (Math.abs(n - value) < Math.abs(best - value) ? n : best));
      for (const item of items) {
        if (item === closest) return item as number;
        if (item === String(closest)) return item as string;
      }
    }
  }
  if (typeof value === "string") {
    const aliases = enumAliases(value);
    for (const item of items) {
      const key = enumItemKey(item);
      if (key && aliases.includes(key)) return item as string | number | boolean;
    }
    const px = numericFromLabel(value);
    if (px !== null) {
      for (const item of items) {
        if (item === px) return item as number;
        if (item === String(px)) return item as string;
      }
    }
  }
  return undefined;
}

function coerceType(prop: JsonSchema | undefined, value: string | number | boolean): string | number | boolean {
  const types = collectTypes(prop);
  if (!types.length) return value;
  if (typeof value === "number") {
    if (types.includes("integer")) return Math.round(value);
    if (types.includes("number")) return value;
    if (types.includes("string")) return String(Number.isInteger(value) ? value : Math.round(value));
  }
  if (typeof value === "string") {
    if (types.includes("string")) return value;
    if (types.includes("integer") || types.includes("number")) {
      const n = Number(value);
      if (Number.isFinite(n)) return types.includes("integer") ? Math.round(n) : n;
    }
  }
  if (typeof value === "boolean" && types.includes("boolean")) return value;
  return value;
}

/**
 * Coerce a UI value onto the live field. Enums keep their listed type
 * (`"4"` vs 4, `FHD` vs `1080p`). Unmatched enums are omitted.
 */
export function schemaScalar(
  prop: JsonSchema | undefined,
  value: string | number | boolean,
): string | number | boolean | undefined {
  if (!prop) return value;
  const matched = matchEnum(prop, value);
  if (matched !== undefined) return matched;
  const coerced = coerceType(prop, value);
  const items = collectEnum(prop);
  if (items.length) return items.some((item) => item === coerced) ? coerced : undefined;
  return coerced;
}

/** Assign `key` only when the schema lists it and the value matches the field. */
export function assignSchemaScalar(
  input: Record<string, unknown>,
  props: Record<string, JsonSchema>,
  key: string,
  value: string | number | boolean,
): void {
  if (!(key in props)) return;
  const next = schemaScalar(props[key], value);
  if (next === undefined) return;
  input[key] = next;
}

/** Coerce a numeric setting onto the live field type (string enums stay strings). */
export function schemaNumberInput(prop: JsonSchema | undefined, value: number): number | string {
  const out = schemaScalar(prop, value);
  if (typeof out === "number" || typeof out === "string") return out;
  return value;
}

/**
 * A field listed as optional (`anyOf: [{ type: "integer", minimum, maximum }, { type: "null" }]`) read as the one type it
 * takes, with its limits, and its own title, description and default kept. Any other field is returned as it is.
 */
export function withoutNull(prop: JsonSchema | undefined): JsonSchema | undefined {
  if (!prop || prop.type !== undefined) return prop;
  const alts = [...(prop.anyOf ?? []), ...(prop.oneOf ?? [])].filter((alt) => alt.type !== "null");
  if (alts.length !== 1) return prop;
  const { anyOf: _anyOf, oneOf: _oneOf, ...own } = prop;
  return { ...alts[0], ...own } as JsonSchema;
}

/** A text field's own limit, also when it is listed as optional (`anyOf: [{ type: "string", maxLength }, { type: "null" }]`). */
export function declaredMaxLength(prop: JsonSchema | undefined): number | null {
  if (!prop) return null;
  if (typeof prop.maxLength === "number" && Number.isFinite(prop.maxLength) && prop.maxLength > 0) return Math.floor(prop.maxLength);
  const nested = [...(prop.anyOf ?? []), ...(prop.oneOf ?? []), ...(prop.allOf ?? [])].map(declaredMaxLength).filter((n): n is number => n !== null);
  return nested.length ? Math.max(...nested) : null;
}

/**
 * "Max 2500 characters", "Maximum 4000 characters" or "Up to 26,000 English characters" in a field's wording, for providers
 * that state it but do not list it. Where a second, lower number is given for other scripts, `otherCharactersMax` reads it.
 */
function describedMaxLength(prop: JsonSchema | undefined): number | null {
  const m = descriptionTree(prop).match(/\b(?:max(?:imum)?|up to|at most)(?: of)?\s*(\d[\d,]*)\s*(?:English\s+|Latin\s+)?(?:characters?|chars)\b/i);
  return m ? Number(m[1]!.replace(/,/g, "")) : null;
}

/**
 * The lower limit a text field states for characters that are not English ("Up to 26,000 English characters or 11,000
 * non-English characters"; "English characters / 52000 + other characters / 22000 must not exceed 1"), or null.
 */
export function otherCharactersMax(prop: JsonSchema | undefined): number | null {
  const text = descriptionTree(prop);
  const m = text.match(/(\d[\d,]*)\s*(?:non-English|other)\s+characters?\b/i) ?? text.match(/\bother characters?\s*\/\s*(\d[\d,]*)/i);
  return m ? Number(m[1]!.replace(/,/g, "")) : null;
}

/** How much of a text field's limit these words use: characters outside English count for more where the field says so. */
function countedLength(prop: JsonSchema | undefined, text: string, max: number): number {
  const other = otherCharactersMax(prop);
  if (other === null || other >= max) return text.length;
  // Curly quotes, dashes and accents on Latin letters are ordinary in English text; every other script counts for more.
  const foreign = (text.match(/[^\u0000-\u024F\u2010-\u2027\u2030-\u205E]/g) ?? []).length;
  return Math.ceil(text.length - foreign + (foreign * max) / other);
}

/**
 * A model's own limit on its prompt: the number its schema lists, else the one its prompt field states in words ("Max 2500
 * characters"), else none. Every send path and every screen reads this one, so a limit said in words is never missed.
 */
/** One field's own limit on its words: the number it lists, else the one its description states, else none. */
export function statedFieldMax(prop: JsonSchema | undefined): number | null {
  return declaredMaxLength(prop) ?? describedMaxLength(prop);
}

export function statedPromptMax(schema: OpenApiSchema | null | undefined): number | null {
  return promptMaxOf(inputProps(schema));
}

function promptMaxOf(props: Record<string, JsonSchema>): number | null {
  for (const key of ["prompt", "instruction_prompt"]) {
    const max = declaredMaxLength(props[key]) ?? describedMaxLength(props[key]);
    if (max !== null) return max;
  }
  return null;
}

/**
 * How many pictures a model counts before its first reference picture in this request. Some models number every picture they
 * are sent in one list, frames first ("Images are numbered in this order: start_image, middle_images, end_image,
 * reference_images"), so beside a start frame the first reference is picture two. Zero for a model that says no such thing.
 */
export function picturesBeforeReferences(openapi: OpenApiSchema | null | undefined, sent: { start?: boolean; end?: boolean }): number {
  if (!sent.start && !sent.end) return 0;
  const said = Object.values(inputProps(openapi)).map(descriptionTree).join(" ").match(/\bnumbered in (?:this|the) order:?\s*([a-z_]+(?:\s*(?:,|then|and)+\s*[a-z_]+)*)/i)?.[1];
  if (!said) return 0;
  const order = said.toLowerCase().split(/\s*(?:,|\bthen\b|\band\b)\s*/).filter(Boolean);
  const at = order.findIndex((name) => IMAGE_MANY.has(name) && name !== "middle_images");
  const before = at < 0 ? [] : order.slice(0, at);
  return (sent.start && before.some((name) => /^(?:start|first)_/.test(name)) ? 1 : 0) + (sent.end && before.some((name) => /^(?:end|last)_/.test(name)) ? 1 : 0);
}

function parseImageCountFromDescription(text: string | undefined): number | null {
  if (!text) return null;
  const t = text.replace(/\s+/g, " ");
  const range = t.match(/(\d+)\s*[-–]\s*(\d+)\s+(?:reference\s+)?images?\b/i);
  if (range) return Number(range[2]);
  const upto = t.match(/\bup to (\d+)\s+(?:reference\s+)?(?:images?|stills?|refs?)\b/i);
  if (upto) return Number(upto[1]);
  const maxof = t.match(/\bmax(?:imum)?(?: of)? (\d+)\s+(?:reference\s+)?images?\b/i);
  if (maxof) return Number(maxof[1]);
  // "Max 7 without video, 4 with video" (Kling Omni): the plain limit is the one without a clip.
  const without = t.match(/\bmax(?:imum)?(?: of)? (\d+) without (?:a )?video\b/i);
  if (without) return Number(without[1]);
  // "Reference images (up to 9) for ..." (Seedance 2.0): a bare count in brackets, never a size or length.
  const bracket = t.match(/\(up to (\d+)(?![\d.]*\s*(?:mb|gb|kb|s|sec|seconds?|px|%))\b/i);
  if (bracket) return Number(bracket[1]);
  return null;
}

/** "4 with video" or "Maximum 4 total (elements + reference images) when using video": the picture limit when a clip goes too. */
export function imageCountWithClip(text: string | undefined): number | null {
  if (!text) return null;
  const m = text.replace(/\s+/g, " ").match(/(\d+)(?: total)?(?: \([^)]*\))? (?:\bwith\b|when using) (?:a )?(?:reference )?video\b/i);
  return m ? Number(m[1]) : null;
}

/** "Reference images only work with 8-second duration", or "with 16:9 aspect ratio and 8-second duration": the one length or shape they are taken at. */
export function askedByReferences(text: string | undefined): { durationSec?: number; aspectRatio?: string } {
  const asked = /\breference images? only works? with\b([^.]*)/i.exec(text ?? "")?.[1] ?? "";
  const seconds = /(\d+)[ -]seconds?\b/i.exec(asked)?.[1], shape = /\b\d{1,2}:\d{1,2}\b/.exec(asked)?.[0];
  return { ...(seconds ? { durationSec: Number(seconds) } : {}), ...(shape ? { aspectRatio: shape } : {}) };
}

/** A list field's own maxItems, also when it is listed as optional (inside anyOf, oneOf or allOf). */
export function nestedMaxItems(prop: JsonSchema | undefined): number | null {
  if (!prop) return null;
  if (typeof prop.maxItems === "number" && Number.isFinite(prop.maxItems) && prop.maxItems >= 0) return Math.floor(prop.maxItems);
  const nested = [...(prop.anyOf ?? []), ...(prop.oneOf ?? []), ...(prop.allOf ?? [])].map(nestedMaxItems).filter((n): n is number => n !== null);
  return nested.length ? Math.max(...nested) : null;
}

export function declaredMaxItems(prop: JsonSchema | undefined): number | null {
  if (!prop) return null;
  if (typeof prop.maxItems === "number" && Number.isFinite(prop.maxItems) && prop.maxItems >= 0) return Math.floor(prop.maxItems);
  const nested = [...(prop.anyOf ?? []), ...(prop.oneOf ?? []), ...(prop.allOf ?? [])]
    .map(declaredMaxItems)
    .filter((n): n is number => n !== null);
  const parsed = parseImageCountFromDescription(prop.description);
  const candidates = parsed !== null ? [parsed, ...nested] : nested;
  if (candidates.length === 0) return null;
  return Math.max(...candidates);
}

/**
 * The most reference pictures one request can carry. Character, setting and object pictures go to the first picture list;
 * a separate style list only takes style pictures, so it does not raise the count unless it is the only list.
 */
function maxItemsOf(props: Record<string, JsonSchema>, names: Set<string>): number | null {
  let max: number | null = null;
  const lists = Object.keys(props).filter((k) => names.has(k));
  for (const [k, v] of Object.entries(props)) {
    if (!names.has(k)) continue;
    if (k === "style_reference_images" && lists.length > 1) continue;
    const n = declaredMaxItems(v);
    if (n !== null) max = max === null ? n : Math.max(max, n);
  }
  return max;
}

export function imageCountField(props: Record<string, JsonSchema>): { key: string | null; max: number } {
  for (const key of IMAGE_COUNT_KEYS) {
    const prop = props[key];
    if (!prop) continue;
    const max = numericBound(prop, "maximum");
    return { key, max: max !== null && max >= 1 ? Math.floor(max) : 1 };
  }
  return { key: null, max: 1 };
}

function outputIsText(output: JsonSchema | undefined): boolean {
  if (!output) return false;
  const types = asList(output.type);
  if (types.includes("string") && !isUri(output)) return true;
  if (types.includes("array") && output.items && asList(output.items.type).includes("string") && !isUri(output.items)) return true;
  return false;
}

function outputIsUri(output: JsonSchema | undefined): boolean {
  if (!output) return false;
  if (isUri(output)) return true;
  if (asList(output.type).includes("array") && isUri(itemSchema(output))) return true;
  return false;
}

function outputMedia(output: JsonSchema | undefined): { video: boolean; image: boolean; uri: boolean } {
  const props = output?.properties ?? {};
  return {
    video: "video" in props || "video_url" in props,
    image: "image" in props || "images" in props || "image_url" in props,
    uri: outputIsUri(output),
  };
}

export function capabilitiesFromSchema(openapi: OpenApiSchema | null | undefined, modelId = ""): ModelCapabilities {
  const doc = normalizeOpenApi(openapi);
  const input = inputSchema(doc);
  const output = outputSchema(doc);
  const props = propsOf(input);
  const required = requiredOf(input);
  const names = new Set(Object.keys(props));
  const cap: ModelCapabilities = { ...EMPTY, resolutions: [] };

  cap.prompt = names.has("prompt") || names.has("instruction_prompt") || names.has("messages");
  cap.promptRequired = required.has("prompt") || required.has("messages");
  cap.textIn = cap.prompt;
  cap.imageIn = [...names].some((n) => IMAGE_ONE.has(n));
  cap.imagesIn = [...names].some((n) => IMAGE_MANY.has(n));
  cap.videoIn = [...names].some((n) => VIDEO_ONE.has(n) || VIDEO_MANY.has(n));
  cap.audioIn = [...names].some((n) => AUDIO_ONE.has(n));
  cap.clickCoordinates = names.has("click_coordinates");
  cap.maskType = names.has("mask_type");
  cap.pointsPerSide = names.has("points_per_side");
  cap.pointPrompts = names.has("point_prompts") || names.has("box_prompts");
  cap.applyMask = names.has("apply_mask");
  cap.segmentPrompt =
    cap.videoIn &&
    !required.has("prompt") &&
    !required.has("messages") &&
    (names.has("text_prompt") ||
      names.has("apply_mask") ||
      names.has("point_prompts") ||
      names.has("box_prompts") ||
      /segment|track multiple objects|mask/i.test(props.prompt?.description ?? ""));
  cap.stem = names.has("stem") || names.has("stems");
  cap.draft = names.has("draft") && asList(props.draft?.type).includes("boolean");
  cap.depthHints = [...names].some((n) => DEPTH.has(n));
  cap.upscaleHints = [...names].some((n) => UPSCALE.has(n) && !cap.promptRequired);
  cap.musicHints = !cap.videoIn && !cap.imageIn && !cap.imagesIn && [...names].some((n) => MUSIC.has(n));
  const limits = videoLimitsFromSchema(doc, modelId);
  cap.sourceClip = limits.sourceClip;
  cap.output = limits.output;
  cap.resolutions = limits.output.resolutions === "none" ? [] : [...limits.output.resolutions];
  const dur = [...names].find((n) => DURATION.has(n));
  // A piece of sound made from words alone, with a length, whose own words say it is audio ("the desired audio", "duration of
  // generated audio"), is music, though it lists none of the music fields: never a clip because it has a length.
  if (!cap.musicHints && dur && cap.prompt && !cap.videoIn && !cap.imageIn && !cap.imagesIn && !cap.audioIn && SOUND_WORDS.test(`${props.prompt?.description ?? ""} ${props[dur]?.description ?? ""}`)) cap.musicHints = true;
  cap.durationMin = limits.output.min;
  cap.durationMax = limits.output.max;
  cap.referenceImageMax = maxItemsOf(props, IMAGE_MANY);
  // A clip model whose only picture fields are its first and last frame takes no reference pictures at all.
  const pictureFields = [...names].filter((n) => IMAGE_ONE.has(n) || IMAGE_MANY.has(n) || FRAME_ONLY.has(n));
  if (cap.referenceImageMax === null && pictureFields.length && pictureFields.every((n) => FRAME_ONLY.has(n)) && !names.has("elements")) cap.referenceImageMax = 0;
  // An endpoint made to animate a picture starts from its one picture, whatever the field is called: it has no room for a cast.
  if (cap.referenceImageMax === null && taskEndpoint(modelId, "image-to-video") === modelId && !cap.imagesIn && !names.has("elements")) cap.referenceImageMax = 0;
  cap.imageCountMax = imageCountField(props).max;
  cap.promptMax = promptMaxOf(props);
  cap.acceptsReferenceVideo =
    names.has("reference_video") ||
    names.has("reference_videos") ||
    names.has("reference_video_urls") ||
    (cap.videoIn && (cap.imageIn || cap.imagesIn) && (required.has("video") || required.has("input_video") || required.has("reference_video")));
  cap.nativeAudio = nativeAudioKey(doc) !== null;
  cap.alwaysAudio = !cap.nativeAudio && ALWAYS_SOUND.has(modelId.split(":")[0] ?? modelId);
  cap.negativeField = negativeKey(doc) !== null;

  const media = outputMedia(output);
  cap.textOut = outputIsText(output);
  const analysis =
    cap.depthHints ||
    cap.upscaleHints ||
    cap.clickCoordinates ||
    cap.maskType ||
    cap.pointsPerSide ||
    cap.pointPrompts ||
    cap.applyMask ||
    cap.segmentPrompt ||
    (cap.audioIn && cap.stem);
  if (media.video) cap.videoOut = !analysis;
  else if (media.image) cap.imageOut = !analysis;
  else {
    // A bare link out: a clip when it has a length, when it starts from a clip and a picture, or when it puts a sound on a clip (lip sync).
    cap.videoOut = Boolean(media.uri && !analysis && (dur !== undefined || (cap.videoIn && (cap.imageIn || cap.imagesIn)) || (cap.videoIn && cap.audioIn)));
    cap.imageOut = Boolean(media.uri && !cap.videoOut && !analysis && !cap.videoIn);
  }
  // Music, speech and a clip's sound effects return a sound, though many declare their output only as a link: their fields say so.
  const speaks = !cap.videoIn && !cap.imageIn && !cap.imagesIn && !cap.audioIn && [...names].some((n) => SPEECH.has(n));
  const soundsForClip = cap.videoIn && !cap.audioIn && !cap.nativeAudio && !media.video && !media.image && SOUND_WORDS.test(`${props.prompt?.description ?? ""} ${props.negative_prompt?.description ?? ""}`);
  if (cap.musicHints || speaks || soundsForClip) { cap.videoOut = false; cap.imageOut = false; }
  if (!cap.textOut && !media.uri && !media.video && !media.image && cap.prompt && !analysis && !cap.musicHints) cap.textOut = true;
  return cap;
}

export function roleMatches(role: ModelRole, caps: ModelCapabilities): boolean {
  switch (role) {
    case "planner":
      return caps.prompt && caps.textOut && !caps.videoOut && !caps.imageOut;
    case "image":
      return caps.imageOut && !caps.videoOut;
    case "imageEdit":
      return caps.imageOut && !caps.videoOut && (caps.imageIn || caps.imagesIn);
    case "videoPreview":
    case "videoFinal":
      return caps.videoOut;
    case "qaVision":
    case "describe":
      return (caps.imageIn || caps.imagesIn) && caps.textOut && !caps.videoOut && !caps.imageOut;
    case "depth":
      return caps.depthHints && (caps.videoIn || caps.imageIn) && !caps.promptRequired && !caps.clickCoordinates;
    case "segment":
      return caps.clickCoordinates || caps.pointsPerSide || caps.maskType || caps.pointPrompts || caps.applyMask || caps.segmentPrompt;
    case "stemSplit":
      return caps.audioIn && caps.stem;
    case "upscale":
      return caps.upscaleHints && (caps.videoIn || caps.imageIn) && !caps.promptRequired;
    case "videoEdit":
      return caps.videoOut && caps.videoIn && caps.prompt && !caps.audioIn;
    case "sfx":
      return caps.videoIn && !caps.videoOut && !caps.imageOut && !caps.textOut && !caps.audioIn;
    case "speech":
      return !caps.musicHints && !caps.videoIn && !caps.imageIn && !caps.imagesIn && !caps.audioIn && !caps.videoOut && !caps.imageOut && !caps.textOut;
    case "lipSync":
      return caps.videoIn && caps.audioIn && caps.videoOut;
    // Words in, a sound out, like speech; told apart by what the schema asks for: a piece's length, no vocals, a plan.
    case "music":
      return caps.musicHints && caps.prompt && !caps.audioIn && !caps.textOut;
  }
}

export function rolesFor(caps: ModelCapabilities): ModelRole[] {
  return MODEL_ROLES.filter((role) => roleMatches(role, caps));
}

/** Pixel height for resolution ordering, including the 4k label. */
export function resolutionPixels(value: string): number {
  const match = value.toLowerCase().match(/^(\d+(?:\.\d+)?)(p|k)$/);
  return match ? Number(match[1]) * (match[2] === "k" ? 540 : 1) : 0;
}

function descriptionTree(prop: JsonSchema | undefined): string {
  if (!prop) return "";
  return [prop.description ?? "", descriptionTree(prop.items), ...[...(prop.anyOf ?? []), ...(prop.oneOf ?? []), ...(prop.allOf ?? [])].map(descriptionTree)].join(" ");
}

function listedModeDefaults(prop: JsonSchema | undefined, defaults: Record<string, string>): Record<string, string> {
  const modes = collectEnum(prop);
  return Object.fromEntries(Object.entries(defaults).filter(([key]) => !modes.length || modes.includes(key)));
}

/** Input-video limits are independent from generated-video duration. Unknown bounds stay null. */
/**
 * The longest clip a sentence states in words the shorter patterns miss: "Maximum video duration is 30 seconds.",
 * "Videos are limited to 5 minutes." Minutes come back as seconds, in the same shape as a match (`[text, seconds]`).
 */
function describedLongest(text: string): [string, string] | null {
  const hit = /(?:max(?:imum)?\s+(?:video\s+|clip\s+|input\s+)?(?:duration|length)\s+(?:is|of)|(?:are|is)\s+limited\s+to)\s*(\d+(?:\.\d+)?)\s*(seconds?|s|minutes?|min)\b/i.exec(text);
  if (!hit) return null;
  const seconds = Number(hit[1]) * (/^min/i.test(hit[2]!) ? 60 : 1);
  return [hit[0], String(seconds)];
}

/** The longest single shot a sentence allows inside a clip ("with no single shot longer than 15 seconds"), with the words matched. */
function shotLimitIn(text: string): [string, number] | null {
  const hit = /(?:no\s+(?:single\s+)?shot|each\s+shot|every\s+shot|any\s+(?:single\s+)?shot|shots?)\s+(?:may\s+be\s+|can\s+be\s+|is\s+|are\s+)?(?:longer\s+than|over|more\s+than|up\s+to|at\s+most|of\s+at\s+most)\s*(\d+(?:\.\d+)?)\s*(?:seconds?|s)\b/i.exec(text);
  return hit ? [hit[0], Number(hit[1])] : null;
}

/** What a schema says about its model as a whole: its title, description and the provider's about text. */
function modelAboutText(schema: OpenApiSchema | null | undefined): string {
  const info = (schema as { info?: { description?: unknown; "x-fal-metadata"?: { about?: unknown } } } | null | undefined)?.info;
  return [info?.description, info?.["x-fal-metadata"]?.about].filter((part): part is string => typeof part === "string").join("\n");
}

/**
 * The clips a model takes, where its page or readme states a limit its schema does not (Replicate's schemas carry no `x-fal`
 * block, and a fal page can say more than its schema). They fill only what the schema leaves open, for a model that takes a clip at all. Each line names its source.
 * A limit the schema's own words already state is read from them (Kling O1 Edit's "3-10s duration, max 200MB", Kling 4.0
 * Flash's "3-20 seconds ... max 300MB"), so it is not repeated here.
 */
export const REPLICATE_CLIP_LIMITS: Readonly<Record<string, Partial<SourceClipLimits>>> = {
  // Fal's own words and form for these: "Min FPS: 23.9", "Min width: 700px, ... Max width: 4553px"; "300 to 6,000 pixels per side ...
  // and frame rate 24 to 60 FPS"; "24-60 fps".
  "kling/v4/reference-to-video": { sizeMb: 300, pxRange: [700, 4553], minFps: 23.9 },
  "bytedance/seedance-2.6/reference-to-video": { pxRange: [300, 6000], minFps: 24 },
  "bytedance/seedance-2.6/flash/reference-to-video": { pxRange: [300, 6000], minFps: 24 },
  "alibaba/happy-wan/reference-to-video": { minFps: 24 },
  // https://replicate.com/kwaivgi/kling-v3-omni-video/readme fetched 2026-10-27.
  "kwaivgi/kling-v3-omni-video": { min: 3, max: 10, sizeMb: 200, pxRange: [720, 2160] },
  // https://replicate.com/kwaivgi/kling-o1/readme fetched 2026-12-24: "720–2160px". The model's own refusal reads it as each
  // side of the clip: "Reference video resolution must be at least 720px in both dimensions." Its schema says the rest.
  "kwaivgi/kling-o1": { pxRange: [720, 2160] },
  // https://replicate.com/kwaivgi/kling-v4.0/readme fetched 2026-12-10: "all input videos together can't add up to more than
  // 30 seconds". Each clip's own limits (3 to 30 seconds, 700 to 4553 pixels, 300 MB) are in its schema.
  "kwaivgi/kling-v4.0": { totalMax: 30 },
  // https://replicate.com/mirelo/video-to-sfx-v1.5/readme fetched 2026-12-10: "max 10 seconds"; a longer clip is cut to 10, so
  // its sound would stop there. Both versions' pages, read the same day, say each run makes 10-second sound effects.
  "mirelo/video-to-sfx-v1.5": { max: 10 },
  "mirelo/video-to-sfx-v1": { max: 10 },
  // https://replicate.com/bria/video-remove-background/readme fetched 2026-12-10: at most 60 seconds, up to 16,000 pixels a side.
  "bria/video-remove-background": { max: 60 },
  // https://fal.ai/models/minimax/h3-max/recast fetched 2026-11-18: "The source video, 5 to 30 seconds long, with no single shot
  // longer than 15 seconds." A fal model, recorded here for when its live schema does not say it.
  "minimax/h3-max/recast": { min: 5, max: 30, shotMax: 15 },
};

export function videoLimitsFromSchema(schema: OpenApiSchema | null | undefined, modelId = ""): VideoLimits {
  const props = inputProps(schema);
  const duration = props.duration ?? props.seconds;
  const bounds = durationBounds(duration);
  const durations = [...new Set(enumNumbers(duration))].sort((a, b) => a - b);
  const differences = durations.slice(1).map((v, i) => v - durations[i]!);
  const resolutions = collectResolutions(props);
  const output: VideoOutputLimits = { ...bounds, step: duration?.multipleOf ?? (differences.length && differences.every(v => v === differences[0]) ? differences[0]! : collectTypes(duration).includes("integer") ? 1 : null), resolutions: resolutions.length ? [...new Set(resolutions)] : "none", durations };
  const modeSizes: Record<string, string> = {};
  const modeDescription = descriptionTree(props.mode);
  for (const mode of collectEnum(props.mode).filter((value): value is string => typeof value === "string")) {
    const escaped = mode.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const size = modeDescription.match(new RegExp(`(?:^|[\\s,;])${escaped}\\s*\\((\\d+(?:\\.\\d+)?[pk])\\)`, "i"))?.[1];
    if (size || /^\d+(?:\.\d+)?[pk]$/i.test(mode)) modeSizes[mode] = (size ?? mode).toLowerCase();
  }
  if (Object.keys(modeSizes).length) {
    output.modeResolutions = modeSizes;
    if (output.resolutions === "none") output.resolutions = [...new Set(Object.values(modeSizes))];
  }
  const sourceClip: SourceClipLimits = { min: null, max: null, totalMax: null, count: 0, sizeMb: null, pxRange: null, minFps: null };
  const fields = Object.entries(props).filter(([key]) => VIDEO_ONE.has(key) || VIDEO_MANY.has(key));
  for (const [key, prop] of fields) {
    const describedCount = descriptionTree(prop).match(/up to (\d+) (?:reference )?videos?/i)?.[1] ?? descriptionTree(prop).match(/\(up to (\d+)\b(?![\d.]*\s*(?:mb|gb|kb|s|sec|seconds?|px|%))/i)?.[1];
    const count = VIDEO_MANY.has(key) ? nestedMaxItems(prop) ?? (describedCount ? Number(describedCount) : null) : 1;
    sourceClip.count = sourceClip.count === null || count === null ? null : Math.max(sourceClip.count, count);
    // What it says of a clip sent to be made longer ("An extension ... accepts up to 120 seconds") is no limit on one to refer to.
    const described = descriptionTree(prop).replace(/[–—]/g, "-").replace(/\ban extension\b.*?\.(?=\s|$)/gi, "");
    // A limit on one shot inside the clip is read first and taken out, so "each shot up to 15 seconds" is not read as the clip's own limit.
    const shot = shotLimitIn(described);
    if (shot) sourceClip.shotMax = typeof sourceClip.shotMax === "number" ? Math.min(sourceClip.shotMax, shot[1]) : shot[1];
    const text = shot ? described.replace(shot[0], "") : described;
    const range = text.match(/(?:between\s+)?(\d+(?:\.\d+)?)\s*(?:-|to|and)\s*(\d+(?:\.\d+)?)\s*(?:seconds?|s)\b/i);
    const total = /total|combined/i.test(text);
    if (range) {
      sourceClip.min = Number(range[1]);
      if (total) sourceClip.totalMax = Number(range[2]);
      else sourceClip.max = Number(range[2]);
    }
    const max = text.match(/(?:at most|up to|max(?:imum)?(?: duration)?[: ]*)\s*(\d+(?:\.\d+)?)\s*(?:seconds?|s)\b/i) ?? describedLongest(text);
    if (max) { if (total) sourceClip.totalMax = Number(max[1]); else sourceClip.max = Number(max[1]); }
    // "a base64 data URI up to 8 MB" limits only a clip sent inline; Riff sends a link, so it is not the clip's limit.
    sourceClip.sizeMb ??= Number(text.replace(/(?:base64|data\s*URI)[^.]*?\d+(?:\.\d+)?\s*MB\b/gi, "").match(/(\d+(?:\.\d+)?)\s*MB\b/i)?.[1]) || null;
    sourceClip.minFps ??= Number(text.match(/(?:at least|min(?:imum)?(?: fps)?[: ]*)\s*(\d+(?:\.\d+)?)\s*(?:fps|frames per second)\b/i)?.[1]) || null;
    const pixelRange = text.match(/(\d{3,4})\s*(?:-|to)\s*(\d{3,4})\s*(?:px|pixels)/i);
    // "~480p (640x640) and ~720p (834x1112)": the sizes in brackets are the limit; the p labels only name the tiers, so a portrait 720x1280 clip is a 720p clip.
    const sizes = [...text.matchAll(/(\d{3,4})\s*[x×]\s*(\d{3,4})/gi)].map(m => Number(m[1]) * Number(m[2]));
    const px = pixelRange ? [Number(pixelRange[1]), Number(pixelRange[2])] : [...text.matchAll(/~?(\d{3,4})p\b/gi)].map(m => Number(m[1]));
    if (sizes.length >= 2) sourceClip.pxArea = [Math.min(...sizes), Math.max(...sizes)];
    else if (px.length >= 2) sourceClip.pxRange = [Math.min(...px), Math.max(...px)];
    const xf = prop["x-fal"];
    if (typeof xf?.min_duration === "number") sourceClip.min ??= xf.min_duration;
    if (typeof xf?.max_duration === "number") sourceClip.max ??= xf.max_duration;
    if (typeof xf?.max_file_size === "number") sourceClip.sizeMb ??= xf.max_file_size / 1_000_000;
    if (typeof xf?.min_width === "number" && typeof xf?.max_width === "number") sourceClip.pxRange ??= [xf.min_width, xf.max_width];
  }
  // https://replicate.com/kwaivgi/kling-v3-omni-video/readme fetched 2026-10-27.
  // Mode labels encode output size; the video input has its own duration window.
  if (modelId === "kwaivgi/kling-v3-omni-video") {
    output.modeResolutions = { ...listedModeDefaults(props.mode, { std: "720p", standard: "720p", pro: "1080p", "4k": "4k" }), ...output.modeResolutions };
    // The model's own refusal: "Cannot use reference images together with end_image when start_image is set
    // (max 2 images with end frame)". Its schema does not say it.
    output.referenceSettings = { excludedResolutions: ["4k"], maxReferenceImages: 4, maxWithEndFrame: 0 };
    if (!props.resolution && props.mode) output.resolutions = [...new Set(Object.values(output.modeResolutions))];
  }
  // https://replicate.com/kwaivgi/kling-v4.0 fetched 2026-11-04: up to 10 images across start, middle, end and reference inputs.
  if (modelId === "kwaivgi/kling-v4.0") output.referenceSettings = { maxReferenceImages: 10 };
  // Public Recast motion-control schemas fetched 2026-10-28:
  // Replicate kwaivgi/kling-v3-motion-control and Fal kling-video/v3/{standard,pro}/motion-control.
  // Appearance is one still; motion is one clip. character_orientation=video accepts up to 30 s.
  if (modelId === "kwaivgi/kling-v3-motion-control" || /kling-video\/v3\/(?:pro|standard)\/motion-control/i.test(modelId)) {
    output.modeResolutions = { ...listedModeDefaults(props.mode, { std: "720p", standard: "720p", pro: "1080p" }), ...output.modeResolutions };
    if (!props.resolution && props.mode) output.resolutions = [...new Set(Object.values(output.modeResolutions))];
    if (sourceClip.count) { sourceClip.min ??= 3; sourceClip.max ??= 30; sourceClip.sizeMb ??= 100; sourceClip.pxRange ??= [340, 3850]; }
  }
  // Where the model's page states its clip limits and its schema does not (see REPLICATE_CLIP_LIMITS), for a model that takes a
  // clip at all (one clip, or a list of them whose length it does not state).
  const stated = REPLICATE_CLIP_LIMITS[modelId];
  if (stated && fields.length) {
    sourceClip.min ??= stated.min ?? null;
    sourceClip.max ??= stated.max ?? null;
    sourceClip.totalMax ??= stated.totalMax ?? null;
    sourceClip.sizeMb ??= stated.sizeMb ?? null;
    sourceClip.pxRange ??= stated.pxRange ?? null;
    sourceClip.minFps ??= stated.minFps ?? null;
    if (typeof stated.shotMax === "number") sourceClip.shotMax ??= stated.shotMax;
  }
  // https://replicate.com/google/veo-3.1/api/schema fetched 2026-10-27.
  // Used only by callers without a loaded schema; loaded fields remain authoritative.
  if (modelId === "google/veo-3.1" && !schema) {
    output.min = 4; output.max = 8; output.step = 2; output.durations = [4, 6, 8]; output.resolutions = ["720p", "1080p"];
  }
  // The Seedance 2.0 models refuse anything outside 4 to 15 seconds (or -1), and list the floor only as -1, which reads as no floor.
  if (/^bytedance\/seedance-2\.0(?:-fast)?$/.test(modelId) && output.min === null) { output.min = 4; output.max ??= 15; }
  // What reference pictures ask of a clip apart from its usual lengths and shapes, in the model's own words. Without a loaded
  // schema, Veo's: https://replicate.com/google/veo-3.1/api/schema, "Reference images only work with 8-second duration."
  if (modelId === "google/veo-3.1") output.referenceSettings = { durationSec: 8 };
  for (const [key, prop] of Object.entries(props)) if (IMAGE_MANY.has(key)) output.referenceSettings = { ...output.referenceSettings, ...askedByReferences(descriptionTree(prop)) };
  if (output.referenceSettings && !Object.keys(output.referenceSettings).length) delete output.referenceSettings;
  // "Ignored when start_image or end_image is set, since the aspect ratio then comes from the input": the picture decides the
  // shape. So it does on a model that starts from a frame and lists no shape at all.
  const shape = props.aspect_ratio ?? props.ratio;
  if ((taskEndpoint(modelId, "image-to-video") === modelId || Object.keys(props).some((key) => FRAME_ONLY.has(key))) && (!shape || /\bignored when\b[^.]*\b(?:start|first)[_ ](?:image|frame)\b/i.test(descriptionTree(shape)))) output.aspectFromPicture = true;
  // A picture limit stated for requests with a clip ("4 with video") applies when a guide or source clip goes too.
  const withClip = Object.entries(props).filter(([key]) => IMAGE_MANY.has(key)).map(([, prop]) => imageCountWithClip(descriptionTree(prop))).filter((n): n is number => n !== null);
  if (withClip.length && output.referenceSettings?.maxReferenceImages === undefined) output.referenceSettings = { ...output.referenceSettings, maxReferenceImages: Math.min(...withClip) };
  // A schema that says its reference pictures do not go with an end frame, or that the end frame is ignored beside them.
  const notWithEnd = Object.entries(props).filter(([key]) => IMAGE_MANY.has(key)).some(([, prop]) => /(?:cannot|can't|not)\s+(?:be\s+)?(?:used|combined|sent|supported)\s+(?:together\s+)?with\s+(?:an?\s+|the\s+)?(?:end|last)[ _-]?(?:image|frame)|\b(?:end|last)[ _-]?(?:image|frame) is ignored (?:if|when)\b[^.]*\breference/i.test(descriptionTree(prop)));
  if (notWithEnd && output.referenceSettings?.maxWithEndFrame === undefined) output.referenceSettings = { ...output.referenceSettings, maxWithEndFrame: 0 };
  // A clip limit stated once for the whole model ("Videos are limited to 5 minutes." in its about text) holds for its clip input.
  if (fields.length && sourceClip.max === null && sourceClip.totalMax === null) {
    const about = describedLongest(modelAboutText(schema));
    if (about) sourceClip.max = Number(about[1]);
  }
  if (sourceClip.max === null && sourceClip.totalMax !== null) sourceClip.max = sourceClip.totalMax;
  return { sourceClip, output };
}

const MODE_ALIASES: Record<string, string[]> = {
  std: ["std", "standard"],
  standard: ["standard", "std"],
};

function modeKeyForResolution(props: Record<string, JsonSchema>, modes: Record<string, string> | undefined, resolution: string): string | undefined {
  const enumKeys = collectEnum(props.mode).filter((value): value is string => typeof value === "string");
  const mapped = Object.entries(modes ?? {}).filter(([, value]) => value === resolution).map(([key]) => key);
  const matching = mapped.flatMap((key) => MODE_ALIASES[key] ?? [key]).filter((key) => enumKeys.includes(key));
  const choices = matching.length ? matching : enumKeys;
  const prefer = ["standard", "std", "pro", "4k"];
  return prefer.find((key) => enumKeys.includes(key) && choices.includes(key)) ?? choices.find((key) => enumKeys.includes(key));
}

/** Output-size values use the model's own resolution or mode field. */
export function assignVideoResolution(input: Record<string, unknown>, schema: OpenApiSchema | null | undefined, modelId: string, resolution: string): void {
  const props = inputProps(schema);
  if (props.resolution) {
    const listed = videoLimitsFromSchema(schema, modelId).output.resolutions;
    const wanted = resolution === "model default" ? "" : resolution;
    // Providers disagree on case ("720p" or "768P"); the limits are read lower-case and the field keeps its own spelling.
    const size = listed !== "none"
      ? (wanted && listed.includes(wanted.toLowerCase()) ? wanted.toLowerCase() : [...listed].sort((a, b) => resolutionPixels(a) - resolutionPixels(b))[0])
      : wanted;
    if (size) assignSchemaScalar(input, props, "resolution", size);
    if (input.resolution === "model default") delete input.resolution;
    if (listed !== "none" && (typeof input.resolution !== "string" || !listed.includes(input.resolution.toLowerCase()))) {
      throw invalidInput(
        `This model accepts ${listed.join(" or ")}.`,
        "Choose a listed resolution before Let it rip.",
      );
    }
  }
  else {
    const modes = videoLimitsFromSchema(schema, modelId).output.modeResolutions;
    const key = modeKeyForResolution(props, modes, resolution);
    if (key) assignSchemaScalar(input, props, "mode", key);
  }
}

/** Input-second billing is metadata, separate from the accepted source window. */
export function videoInputSecondsBilled(schema: OpenApiSchema | null | undefined): boolean {
  return Object.entries(inputProps(schema)).filter(([key]) => VIDEO_ONE.has(key) || VIDEO_MANY.has(key)).some(([, value]) => /(?:input|reference|source) video(?: duration| seconds)?.{0,80}(?:billed|charged).{0,80}(?:in addition|output)|(?:billed|charged).{0,40}(?:input|reference) video/i.test(descriptionTree(value)));
}

/**
 * The last check before a paid call: every text and list field in `input` within the limit the model's own schema lists for it.
 * Anything that slipped past the fitting upstream stops here with a clear message instead of a provider rejection.
 */
export function assertInputFits(schema: OpenApiSchema | null | undefined, input: unknown): void {
  if (!input || typeof input !== "object" || Array.isArray(input)) return;
  const props = inputProps(schema);
  for (const [key, value] of Object.entries(input)) {
    const prop = props[key];
    if (!prop) continue;
    const textMax = declaredMaxLength(prop);
    if (typeof value === "string" && textMax !== null && value.length > textMax) {
      throw invalidInput(`The ${key.replace(/_/g, " ")} is ${value.length} characters; this model takes ${textMax}.`, "Shorten it, or pick a model that takes more.");
    }
    // A model that takes fewer characters of other scripts than of English says so in words; the stated number is its limit too.
    const stated = statedFieldMax(prop);
    const other = stated === null ? null : otherCharactersMax(prop);
    if (typeof value === "string" && stated !== null && other !== null && countedLength(prop, value, stated) > stated) {
      throw invalidInput(`The ${key.replace(/_/g, " ")} is too long: this model takes ${stated.toLocaleString("en-US")} characters in English, or ${other.toLocaleString("en-US")} in other scripts.`, "Shorten it, or pick a model that takes more.");
    }
    const listMax = nestedMaxItems(prop);
    if (Array.isArray(value) && listMax !== null && value.length > listMax) {
      throw invalidInput(`This request sends ${value.length} ${key.replace(/_/g, " ")}; this model takes ${listMax}.`, "Remove some, or pick a model that takes more.");
    }
  }
}
