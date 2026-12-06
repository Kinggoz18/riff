import type { Json } from "../json.js";
import { assignSchemaScalar, inputProps, type OpenApiSchema } from "../provider/schema.js";

const VIDEO_CLIP_KEYS = ["video_url", "video", "input_video", "video_path", "media"] as const;
const AUDIO_CLIP_KEYS = ["audio_url", "audio", "input_audio", "audio_file"] as const;

function assignFirstUrl(
  input: { [key: string]: Json },
  props: Record<string, import("../provider/schema.js").JsonSchema>,
  keys: readonly string[],
  url: string,
): void {
  for (const key of keys) {
    if (key in props) {
      input[key] = url;
      return;
    }
  }
}

/** Map a clip onto the live Depth Input field names. */
export function buildDepthInput(schema: OpenApiSchema | null | undefined, opts: { videoUrl: string }): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  assignFirstUrl(input, props, VIDEO_CLIP_KEYS, opts.videoUrl);
  return input;
}

/** Map a clip onto the live Segment Input field names. */
export function buildSegmentInput(
  schema: OpenApiSchema | null | undefined,
  opts: { videoUrl: string; prompt?: string },
): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  assignFirstUrl(input, props, VIDEO_CLIP_KEYS, opts.videoUrl);
  assignSchemaScalar(input, props, "prompt", opts.prompt ?? "person");
  assignSchemaScalar(input, props, "apply_mask", false);
  assignSchemaScalar(input, props, "mask_only", true);
  return input;
}

/** Map mix audio onto the live Stem Input field names. */
export function buildStemInput(
  schema: OpenApiSchema | null | undefined,
  opts: { audioUrl: string; stem?: string },
): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  const stem = opts.stem ?? "vocals";
  assignFirstUrl(input, props, AUDIO_CLIP_KEYS, opts.audioUrl);
  if ("stems" in props) input.stems = [stem];
  else {
    assignSchemaScalar(input, props, "stem", stem);
    assignSchemaScalar(input, props, "isolate_stem", stem);
  }
  assignSchemaScalar(input, props, "prompt", stem);
  return input;
}
