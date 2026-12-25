import { capabilitiesFromSchema, inputProps, normalizeOpenApi, type JsonSchema, type OpenApiSchema } from "../schema.js";
import { FAL_SCHEMA_SNAPSHOT } from "../fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../replicate/snapshot.js";
import { taskEndpoint, taskSiblings, type CatalogModel, type ProviderKind } from "../models.js";
import { cutoutModelFor } from "../../jobs/cutout.js";
import { imageReferenceCap } from "../../jobs/image.js";
import { falListedRates, replicateListedRates } from "../listed-prices.js";
import { deploymentFor } from "../../deployment.js";
import { providerPresets, type PresetRow } from "../presets.js";
import { veoSchema, klingO3Schema, mediaVisionSchema, routerPinSchema, schemaForRole } from "./schemas.js";

import wanLimits from "../fixtures/video-pins/alibaba__wan-3.0__reference-to-video.json";
import seedanceLimits from "../fixtures/video-pins/bytedance__seedance-2.0__reference-to-video.json";
import seedanceFastLimits from "../fixtures/video-pins/bytedance__seedance-2.0__fast__reference-to-video.json";

/** How many pictures a recorded picture model takes, worked out once: the catalog is built again for every lookup. */
const rooms = new Map<string, number>();
function recordedRoom(provider: ProviderKind, id: string, schema: OpenApiSchema): number {
  const key = `${provider}:${id}`;
  let room = rooms.get(key);
  if (room === undefined) {
    const caps = capabilitiesFromSchema(normalizeOpenApi(schema), id);
    rooms.set(key, room = imageReferenceCap(caps.referenceImageMax, caps.imageIn, caps.imagesIn));
  }
  return room;
}

export function schemaForPin(pin: PresetRow): OpenApiSchema {
  if ((pin.role === "qaVision" || pin.role === "describe") && pin.tier === "low" && pin.provider !== "fal") {
    return mediaVisionSchema();
  }
  // Kling 4's own recorded schema on Fal, Kling 4.5's, that of every model split by task, and that of Fal's clip edit model, so tests fit, route and send to exactly the fields they
  // list. The edit model stood in for with a first frame of its own let Extend send its clip to one that only changes it.
  if (/kling[/-]v4\.5|^kling\/v4\//i.test(pin.id) || taskEndpoint(pin.id, "reference-to-video") || (pin.role === "videoEdit" && pin.provider === "fal")) {
    const recorded = pin.provider === "fal" ? FAL_SCHEMA_SNAPSHOT[pin.id] : REPLICATE_SCHEMA_SNAPSHOT[pin.id];
    if (recorded) return normalizeOpenApi(recorded);
  }
  if (pin.id === "google/veo-3.1") return veoSchema();
  if (/kling-video\/o3/i.test(pin.id)) return klingO3Schema();
  const schema = schemaForRole(pin.role);
  const props = schema.components!.schemas!.Input!.properties!;
  if (pin.id === "fal-ai/any-llm") {
    props.model = { type: "string", enum: ["openai/gpt-oss-120b", "deepseek/deepseek-v3.1-terminus", "anthropic/claude-sonnet-4.5"] };
    props.max_tokens = { anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] };
  }
  if (pin.id === "fal-ai/any-llm/vision") {
    delete props.images;
    delete props.videos;
    props.image_urls = { type: "array", items: { type: "string" } };
    props.model = { type: "string", enum: ["qwen/qwen3-vl-30b-a3b-instruct", "google/gemini-2.5-flash", "google/gemini-2.5-pro"] };
  }
  if (pin.role === "image" || pin.role === "imageEdit") {
    // A picture model sized by its own `image_size` field (shape presets, or a width and height) takes no aspect or size tier:
    // the fake lists that field as the model's recorded schema has it, with the named schema it points to.
    const real = (pin.provider === "fal" ? FAL_SCHEMA_SNAPSHOT : REPLICATE_SCHEMA_SNAPSHOT)[pin.id];
    const raw = real ? (normalizeOpenApi(real).components?.schemas ?? {}) as Record<string, JsonSchema> : {};
    // It takes as many pictures as the recorded one, and none where that one is for words only, so a test meets the same limit a
    // person does: with room for 14 on every model, a words-only endpoint sent the cast passed here and was refused live.
    if (real) {
      const room = recordedRoom(pin.provider, pin.id, real);
      if (room > 0) props.image_input = { ...props.image_input, maxItems: room };
      else for (const key of ["image_input", "style_reference_images", "image_weights"]) delete props[key];
    }
    const own = real && "image_size" in inputProps(real) ? Object.values(raw).find((node) => node.properties?.image_size && node.properties?.prompt)?.properties?.image_size : undefined;
    if (own) {
      delete props.resolution;
      delete props.aspect_ratio;
      props.image_size = own;
      for (const [name, node] of Object.entries(raw)) if (node.properties?.width && node.properties?.height) schema.components!.schemas![name] = node;
    }
  }
  if (pin.role === "videoPreview" || pin.role === "videoFinal") {
    delete props.video;
    delete props.reference_video;
  }
  if (pin.id === "alibaba/wan-3.0/reference-to-video") {
    for (const key of ["image", "last_frame", "reference_images", "style_reference_images", "image_weights", "audio_url", "generate_audio"]) delete props[key];
    Object.assign(props, wanLimits, { reference_image_urls: { type: "array", maxItems: 10, items: { type: "string", format: "uri" } }, audio: { type: "boolean" } });
  }
  if (pin.id.includes("seedance-2.0")) {
    if (pin.provider === "fal") Object.assign(props, pin.id.includes("fast") ? seedanceFastLimits : seedanceLimits);
    else {
      props.duration = { type: "integer", minimum: -1, maximum: 15 };
      props.reference_videos = { type: "array", items: { type: "string", format: "uri" }, description: "Reference videos, up to 15 seconds total." };
    }
  }
  if (pin.id === "kwaivgi/kling-v3-omni-video") {
    delete props.resolution;
    props.mode = { type: "string", enum: ["standard", "pro", "4k"], description: "standard (720p), pro (1080p), 4k" };
    props.video_reference_type = { type: "string", enum: ["feature", "base"], default: "feature" };
    props.aspect_ratio = { type: "string", enum: ["16:9", "9:16", "1:1"] };
    props.keep_original_sound = { type: "boolean" };
    // As the model's own schema has it: the limit is stated in words and no number is listed (read 2026-11-18).
    props.prompt = { type: "string", description: "Text prompt for video generation. Supports <<<image_1>>>, <<<video_1>>> template references. Max 2500 characters." };
    props.duration = { type: "integer", minimum: 3, maximum: 15 };
    props.multi_prompt = { type: "string", nullable: true, description: "JSON array of shot definitions for multi-shot mode. Max 6 shots, min duration 1s per shot, total must equal duration." } as JsonSchema;
    props.reference_video = { type: "string", format: "uri", description: "Reference video (.mp4/.mov, 3-10s, max 200MB, 720-2160 pixels; unavailable at 4k)" };
  }
  if (pin.id === "kwaivgi/kling-v4.0") {
    for (const key of ["image", "last_frame", "style_reference_images", "image_weights", "audio_url", "generate_audio", "video", "reference_video"]) delete props[key];
    props.prompt = { ...props.prompt, description: "Refer to images as @image_1, @image_2, ... and videos as @video_1, @video_2, ..." };
    props.start_image = { type: "string", format: "uri" };
    props.end_image = { type: "string", format: "uri" };
    props.middle_images = { type: "array", items: { type: "string", format: "uri" } };
    props.reference_images = { type: "array", items: { type: "string", format: "uri" }, description: "Up to 10 images in total across all image inputs." };
    props.reference_videos = { type: "array", items: { type: "string", format: "uri" }, description: "Reference videos (.mp4/.mov, 3-30 seconds each, 700-4553px per side, max 300MB)." };
    props.base_video = { type: "string", format: "uri" };
    props.resolution = { type: "string", enum: ["720p", "1080p"], default: "1080p" };
    props.aspect_ratio = { type: "string", enum: ["16:9", "9:16", "1:1", "21:9"], default: "16:9" };
    props.duration = { type: "integer", minimum: 3, maximum: 30, default: 5 };
  }
  if (pin.id === "lucataco/depth-anything-video") {
    delete props.max_res;
    delete props.process_length;
    props.encoder = { type: "string", enum: ["vits", "vitb", "vitl"], default: "vits", description: "Model type" };
  }
  return schema;
}

/**
 * Scripted listed rates for the fake catalog. Empty means no listed rate, except for a model that plans: that one is priced at
 * what its provider's page recorded, so a plan has a price here too. Where people pay from a balance a call with no price is
 * refused, so there every model without a scripted rate is priced that way.
 */
const FAKE_RATES: Record<string, Record<string, string>> = {
  "alibaba/wan-3.0/reference-to-video": { usd_per_second_480p: "0.05", usd_per_second_720p: "0.10", usd_per_second_1080p: "0.20" },
  "bytedance/seedance-2.0-fast": { usd_per_second_480p: "0.07", usd_per_second_720p: "0.15" },
  "bytedance/seedance-2.0": { usd_per_second_480p: "0.08", usd_per_second_720p: "0.18" },
  "kwaivgi/kling-v3-omni-video": { usd_per_second: "0.168" },
  "kwaivgi/kling-v4.0": { usd_per_second_720p: "0.157", usd_per_second_1080p: "0.235" },
  "kwaivgi/kling-v4.5-preview": { usd_per_second_480p: "0.049", usd_per_second_1080p: "0.197" },
  "kling/v4.5-preview/image-to-video": { usd_per_second_480p: "0.066", usd_per_second_1080p: "0.246" },
  "kling/v4.5-preview/text-to-video": { usd_per_second_480p: "0.066", usd_per_second_1080p: "0.246" },
  "google/veo-3.1": { usd_per_second: "0.20" },
  "fal-ai/kling-video/o3/standard/reference-to-video": { usd_per_second: "0.084" },
  "fal-ai/kling-video/o3/pro/reference-to-video": { usd_per_second: "0.112" },
  "minimax/h3-max/recast": { usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17", min_billed_seconds: "5", usd_per_input_second: "0.1485" },
  "fal-ai/kling-video/o3/standard/video-to-video/edit": { usd_per_second: "0.126" },
  "fal-ai/kling-video/o3/pro/video-to-video/edit": { usd_per_second: "0.168" },
  "bytedance/seedance-2.0/reference-to-video": { usd_per_second: "0.3024" },
  "bytedance/seedance-2.0/fast/reference-to-video": { usd_per_second: "0.2419" },
  "minimax/h3/reference-to-video": { usd_per_second_480p: "0.05", usd_per_second_768p: "0.06", usd_per_second_2k: "0.13", usd_per_second_4k: "0.16" },
  "minimax/h3-max/3d-to-video": { usd_per_second_480p: "0.05", usd_per_second_768p: "0.08", usd_per_second_1080p: "0.16" },
  "minimax/h3-max/reference-to-video": { usd_per_second_480p: "0.05", usd_per_second_768p: "0.08", usd_per_second_1080p: "0.16" },
  "bytedance/seedance-2.5/reference-to-video": { usd_per_second_480p: "0.2205", usd_per_second_720p: "0.473" },
  "alibaba/qwen-image-3": { usd_per_image: "0.03" },
  "bytedance/seedream-4.5": { usd_per_image: "0.04" },
  "bytedance/seedream-5-pro": { usd_per_image: "0.045" },
  "alibaba/qwen-image-3/edit": { usd_per_image: "0.04" },
  "alibaba/qwen-image-3/text-to-image": { usd_per_image: "0.03" },
  "google/nano-banana-2.1/edit": { usd_per_image: "0.0415" },
  "fal-ai/nano-banana-pro/edit": { usd_per_image: "0.15" },
  "google/nano-banana-3": { usd_per_image: "0.0593" },
  "google/nano-banana-3/edit": { usd_per_image: "0.0593" },
  "openai/gpt-image-2.6-sunburst": { usd_per_image: "0.128" },
  "openai/gpt-image-2.6/sunburst/text-to-image": { usd_per_image: "0.128" },
  "openai/gpt-image-2.6/sunburst/edit": { usd_per_image: "0.128" },
  "openai/gpt-image-2": { usd_per_image: "0.128" },
  "openai/gpt-image-2/edit": { usd_per_image: "0.128" },
  "topazlabs/video-upscale": { usd_per_second: "0.05" },
  "luma/modify-video": { usd_per_second: "0.12" },
  "luma/agent/ray/v3.2/video-to-video": { usd_per_second: "0.10" },
  "zsxkib/mmaudio": { usd_per_run: "0.0077" },
  "mirelo-ai/sfx2.0/video-to-audio": { usd_per_second: "0.015" },
  "minimax/speech-02-turbo": { usd_per_run: "0.02" },
  "fal-ai/elevenlabs/tts/turbo-v2.5": { usd_per_run: "0.02" },
  "sync/lipsync-2": { usd_per_second: "0.05" },
  "fal-ai/stable-audio-25/text-to-audio": { usd_per_run: "0.20" },
  "stability-ai/stable-audio-2.5": { usd_per_run: "0.20" },
  "fal-ai/sync-lipsync/v2": { usd_per_second: "0.05" },
  "fal-ai/demucs": { usd_per_run: "0.03" },
  "fal-ai/sam-3/video": { usd_per_run: "0.08" },
  "lucataco/depth-anything-video": { usd_per_run: "0.037" },
};

const recordedRates = (pin: PresetRow): Record<string, string> => (pin.provider === "replicate" ? replicateListedRates(pin.id) : pin.provider === "fal" ? falListedRates(pin.id) : {});
const prepaid = (): boolean => deploymentFor((globalThis as { process?: { env?: { RIFF_DEPLOYMENT?: string } } }).process?.env?.RIFF_DEPLOYMENT).credits === "prepaid";

function modelFromPin(pin: PresetRow): CatalogModel {
  const schema: OpenApiSchema = schemaForPin(pin);
  return {
    id: pin.id,
    name: pin.name,
    description: pin.role,
    versionId: pin.version,
    schema,
    caps: capabilitiesFromSchema(schema, pin.id),
    rates: FAKE_RATES[pin.id] ?? (pin.role === "planner" || prepaid() ? recordedRates(pin) : {}),
    provider: pin.provider,
  };
}

export function fakeCatalog(kind: ProviderKind): CatalogModel[] {
  const seen = new Set<string>();
  const out: CatalogModel[] = [];
  for (const pin of providerPresets()) {
    if (pin.provider !== kind) continue;
    if (seen.has(pin.id)) continue;
    seen.add(pin.id);
    out.push(modelFromPin(pin));
  }
  if (out.length === 0) {
    const pin = providerPresets().find((p) => p.provider === kind);
    if (pin) out.push(modelFromPin(pin));
  }
  return out;
}

/**
 * Background-removal models a service's roster names in place of the fixed ones (pictures, then clips), scripted so
 * those cutouts run offline too. The clip one paints its background a colour unless asked for a transparent one.
 */
const FAKE_ROSTER_REMOVAL = { image: ["bria/rmbg-3"], video: ["bria/video/background-removal/v3"] } as const;

/** The fixed background-removal models, scripted so cutout runs offline. */
function fakeCutoutModel(kind: ProviderKind, named?: string): CatalogModel {
  const cut = named ? { id: named, label: named } : cutoutModelFor(kind);
  const id = cut.id;
  const field = kind === "fal" ? "image_url" : "image";
  const schema: OpenApiSchema = {
    components: { schemas: { Input: { properties: { [field]: { type: "string", format: "uri" } }, required: [field] }, Output: { type: "string", format: "uri" } } },
  };
  return { id, name: cut.label, description: "image-cutout", versionId: kind === "replicate" ? "fake-cutout-v1" : null, schema, caps: capabilitiesFromSchema(schema, id), rates: { usd_per_image: named || kind === "replicate" ? "0.018" : "0.003" }, provider: kind };
}

function fakeMatteModel(kind: ProviderKind, named?: string): CatalogModel {
  const matte = named ? { id: named, label: named } : cutoutModelFor(kind, "video");
  const id = matte.id;
  // Fal's fixed model takes the clip alone; Replicate's (Bria) and a roster's own paint the background unless asked not to.
  const field = "video_url";
  const props: Record<string, unknown> = { [field]: { type: "string", format: "uri" } };
  if (named || kind === "replicate") {
    props.background_color = { type: "string", enum: ["Transparent", "Black", "Green"], default: "Black" };
    props.output_container_and_codec = { type: "string", enum: ["mp4_h264", "webm_vp9", "mov_proresks"], default: "webm_vp9" };
  }
  const schema: OpenApiSchema = { components: { schemas: { Input: { properties: props, required: [field] }, Output: { type: "string", format: "uri" } } } } as OpenApiSchema;
  return { id, name: matte.label, description: "video-matte", versionId: kind === "replicate" ? "fake-matte-v1" : null, schema, caps: capabilitiesFromSchema(schema, id), rates: { usd_per_second: named || kind === "replicate" ? "0.05" : "0.02" }, provider: kind };
}

/** Pins that exist only in the routing policy. They are findable but never listed, so Settings and Recast do not see them. */
function fakeRouterPin(kind: ProviderKind, id: string): CatalogModel | null {
  if (kind !== "fal") return null;
  const schema = routerPinSchema(id);
  if (!schema) return null;
  return { id, name: id, description: "videoPreview", versionId: null, schema, caps: capabilitiesFromSchema(schema, id), rates: FAKE_RATES[id] ?? {}, provider: kind };
}

/**
 * fal's Kling O3 video edit endpoints, with the input fields their API pages list
 * (https://fal.ai/models/fal-ai/kling-video/o3/standard/video-to-video/edit/api, fetched 2026-11-17; the pro page lists the
 * same). They are found by id for Recast, and not listed among the role models.
 */
export const FAKE_RECAST_EDIT_IDS = ["fal-ai/kling-video/o3/standard/video-to-video/edit", "fal-ai/kling-video/o3/pro/video-to-video/edit"] as const;
export function falO3EditSchema(): OpenApiSchema {
  return {
    openapi: "3.0.0",
    components: { schemas: {
      Input: {
        type: "object",
        required: ["prompt", "video_url"],
        properties: {
          // maxLength as the endpoint's own schema lists it (fal's public OpenAPI for this endpoint, fetched 2026-11-18).
          prompt: { type: "string", maxLength: 2500, description: "Text prompt for video generation. Reference video as @Video1." },
          video_url: { type: "string", description: "Reference video URL. Only .mp4/.mov formats, 3-15s duration, 720-3840px resolution, max 200MB." },
          image_urls: { type: "array", items: { type: "string" }, description: "Reference images for style/appearance. Reference in prompt as @Image1, @Image2, etc. Maximum 4 total (elements + reference images) when using video." },
          elements: { type: "array", description: "Elements (characters/objects) to include. Reference in prompt as @Element1, @Element2.", items: { type: "object", properties: { frontal_image_url: { type: "string", description: "The frontal image of the element (main view)." }, reference_image_urls: { type: "array", items: { type: "string" }, description: "Additional reference images from different angles. 1-3 images supported. At least one image is required." } } } },
          keep_audio: { type: "boolean", default: true, description: "Whether to keep the original audio from the reference video." },
          shot_type: { type: "string", default: "customize", description: "The type of multi-shot video generation." },
          enable_safety_checker: { type: "boolean", default: true },
        },
      },
      Output: { type: "object", properties: { video: { type: "object", properties: { url: { type: "string" } } } } },
    } },
  } as unknown as OpenApiSchema;
}

/** fal's one-step recast, with the input fields its API page lists (https://fal.ai/models/minimax/h3-max/recast/api, fetched 2026-11-18). */
export const FAKE_ONE_STEP_RECAST_ID = "minimax/h3-max/recast";
export function oneStepRecastSchema(): OpenApiSchema {
  return {
    openapi: "3.0.0",
    components: { schemas: {
      Input: {
        type: "object",
        required: ["video_url", "reference_image_urls"],
        properties: {
          video_url: { type: "string", description: "The source video, 5 to 30 seconds long, with no single shot longer than 15 seconds." },
          reference_image_urls: { type: "array", items: { type: "string" }, description: "One photo per new person. By default they replace the main people in the video from left to right, each in every shot they appear in." },
          prompt: { type: "string", description: "Optional: who becomes whom, or what else to keep or change." },
          resolution: { type: "string", enum: ["768P", "1080P"], default: "1080P" },
          seed: { type: "integer", description: "Random seed. Leave empty for a random one." },
          enhance_realism: { type: "boolean", description: "More natural skin textures and better blending of the new people into the scene. Off unless set." },
          enable_safety_checker: { type: "boolean", default: true },
        },
      },
      Output: { type: "object", properties: { video: { type: "object", properties: { url: { type: "string" } } }, seed: { type: "integer" } } },
    } },
  } as unknown as OpenApiSchema;
}

function fakeRecastEdit(kind: ProviderKind, id: string): CatalogModel | null {
  if (kind === "fal" && id === FAKE_ONE_STEP_RECAST_ID) {
    const schema = oneStepRecastSchema();
    return { id, name: "One-step recast", description: "videoFinal", versionId: null, schema, caps: capabilitiesFromSchema(schema, id), rates: FAKE_RATES[id] ?? {}, provider: kind };
  }
  if (kind !== "fal" || !(FAKE_RECAST_EDIT_IDS as readonly string[]).includes(id)) return null;
  const schema = falO3EditSchema();
  return { id, name: id.includes("/pro/") ? "Kling O3 Pro video edit" : "Kling O3 video edit", description: "videoFinal", versionId: null, schema, caps: capabilitiesFromSchema(schema, id), rates: FAKE_RATES[id] ?? {}, provider: kind };
}

export function fakeFind(kind: ProviderKind, id: string): CatalogModel | null {
  const recastEdit = fakeRecastEdit(kind, id);
  if (recastEdit) return recastEdit;
  const routerPin = fakeRouterPin(kind, id);
  if (routerPin) return routerPin;
  if (id === cutoutModelFor(kind).id) return fakeCutoutModel(kind);
  if (id === cutoutModelFor(kind, "video").id) return fakeMatteModel(kind);
  if (kind === "fal" && (FAKE_ROSTER_REMOVAL.image as readonly string[]).includes(id)) return fakeCutoutModel(kind, id);
  if (kind === "fal" && (FAKE_ROSTER_REMOVAL.video as readonly string[]).includes(id)) return fakeMatteModel(kind, id);
  return fakeCatalog(kind).find((m) => m.id === id) ?? fakeTaskTwin(kind, id);
}

/** A pinned model's endpoint for another task (`taskSiblings`), with its own recorded schema: findable by id, never listed. */
function fakeTaskTwin(kind: ProviderKind, id: string): CatalogModel | null {
  const others = taskSiblings(id);
  const pin = providerPresets().find((p) => p.provider === kind && others.includes(p.id));
  const recorded = kind === "fal" ? FAL_SCHEMA_SNAPSHOT[id] : REPLICATE_SCHEMA_SNAPSHOT[id];
  if (!pin || !recorded) return null;
  const schema = normalizeOpenApi(recorded);
  return { id, name: pin.name, description: pin.role, versionId: null, schema, caps: capabilitiesFromSchema(schema, id), rates: FAKE_RATES[id] ?? {}, provider: kind };
}

export function fakeSearch(kind: ProviderKind, query: string): CatalogModel[] {
  const q = query.trim().toLowerCase();
  const listed = fakeCatalog(kind);
  if (!q) return listed;
  return listed.filter(
    (m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q),
  );
}
