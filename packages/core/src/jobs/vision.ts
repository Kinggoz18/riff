import type { Json } from "../json.js";
import { assignSchemaScalar, inputProps, type JsonSchema, type OpenApiSchema } from "../provider/schema.js";
import { REFERENCE_ROLE_LABELS, type ImageSlot } from "../references/expand.js";

const IMAGE_MANY = ["images", "image_input", "image_urls", "input_images", "reference_images"] as const;
const IMAGE_ONE = ["media", "image", "image_url", "input_image"] as const;
const VIDEO_MANY = ["videos", "video_urls", "reference_videos"] as const;
const VIDEO_ONE = ["video", "video_url", "input_video", "media"] as const;

function isArrayProp(schema: JsonSchema | undefined): boolean {
  if (!schema) return false;
  const types = schema.type;
  if (types === "array") return true;
  if (Array.isArray(types) && types.includes("array")) return true;
  return Boolean(schema.items);
}

function assignMedia(
  input: { [key: string]: Json },
  props: Record<string, JsonSchema>,
  many: readonly string[],
  one: readonly string[],
  urls: string[],
): void {
  if (urls.length === 0) return;
  const manyKey = many.find((key) => key in props && !(key in input));
  if (manyKey) {
    input[manyKey] = urls;
    return;
  }
  const oneKey = one.find((key) => key in props && !(key in input));
  if (!oneKey) return;
  input[oneKey] = isArrayProp(props[oneKey]) ? urls : (urls[0] ?? "");
}

export type VisionStill = { url: string; label: string };

export function visionSlotLabel(slot: ImageSlot): string {
  const weight = String(Math.round(slot.strength * 100) / 100);
  return `${REFERENCE_ROLE_LABELS[slot.role]} weight ${weight}`;
}

export function withVisionLabels(prompt: string, stills: VisionStill[]): string {
  if (stills.length === 0) return prompt;
  const lines = stills.map((row, i) => `${i + 1}. ${row.label}`);
  return `${prompt}\n\nImages:\n${lines.join("\n")}`;
}

/**
 * The vision model's schema has a field for a video, so a whole take can be sent instead of frames. A bare `media` field is
 * left out: it takes one file of either kind, and the frames path already fills it.
 */
export function visionTakesVideo(schema: OpenApiSchema | null | undefined): boolean {
  const props = inputProps(schema);
  return [...VIDEO_MANY, ...VIDEO_ONE].some((key) => key !== "media" && key in props);
}

/** Map stills (and optional clips) onto the live vision Input fields. */
export function buildVisionInput(
  schema: OpenApiSchema | null | undefined,
  payload: { prompt: string; images: string[]; videos?: string[]; modelId?: string | null },
): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  if ("prompt" in props) input.prompt = payload.prompt;
  if (payload.modelId) assignSchemaScalar(input, props, "model", payload.modelId);
  assignMedia(input, props, IMAGE_MANY, IMAGE_ONE, payload.images);
  assignMedia(input, props, VIDEO_MANY, VIDEO_ONE, payload.videos ?? []);
  return input;
}
