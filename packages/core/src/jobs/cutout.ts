import { invalidInput } from "../errors.js";
import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import { isProviderKind, type ProviderKind } from "../provider/models.js";
import { inputProps } from "../provider/schema.js";
import type { OpenApiSchema } from "../provider/schema.js";

export type CutoutMedia = "image" | "video";
export type CutoutPayload = { assetId: string; name: string; provider: ProviderKind; modelId: string; media: CutoutMedia };
export type CutoutResult = { assetId: string; model: string };

/**
 * One fixed background-removal model per provider. It is not a role the user picks: it follows the provider of their
 * Image role, which is the key they already have. The model's version and input fields are read from its live
 * schema when the job runs.
 */
export const CUTOUT_MODELS: Record<ProviderKind, { id: string; label: string }> = {
  replicate: { id: "lucataco/remove-bg", label: "Remove-bg (Replicate)" },
  fal: { id: "fal-ai/birefnet/v2", label: "BiRefNet v2 (Fal)" },
};

/** Video matting: a model that returns either a transparent video or a black-and-white matte of the subject. */
export const MATTE_MODELS: Record<ProviderKind, { id: string; label: string }> = {
  replicate: { id: "arielreplicate/robust_video_matting", label: "Robust Video Matting (Replicate)" },
  fal: { id: "fal-ai/birefnet/v2/video", label: "BiRefNet v2 Video (Fal)" },
};

export function cutoutModelFor(provider: ProviderKind, media: CutoutMedia = "image"): { id: string; label: string } {
  // A provider without its own removal model falls back to the default provider's.
  return media === "video" ? MATTE_MODELS[provider] ?? MATTE_MODELS.replicate! : CUTOUT_MODELS[provider] ?? CUTOUT_MODELS.replicate!;
}

export function emptyCutoutPayload(): CutoutPayload {
  return { assetId: "", name: "", provider: "replicate", modelId: "", media: "image" };
}

export function assertCutoutPayload(raw: unknown): CutoutPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The cutout job is not valid.", "Try again.");
  const row = raw as Record<string, unknown>;
  const provider = typeof row.provider === "string" && isProviderKind(row.provider) ? row.provider : null;
  if (typeof row.assetId !== "string" || !row.assetId || !provider) throw invalidInput("The cutout job is not valid.", "Try again.");
  const name = typeof row.name === "string" ? row.name.trim().slice(0, 70) : "";
  const media: CutoutMedia = row.media === "video" ? "video" : "image";
  return { assetId: row.assetId, name, provider, modelId: cutoutModelFor(provider, media).id, media };
}

export function cutoutIdempotencyKey(payload: CutoutPayload, hash: IncrementalHash, attempt = ""): string {
  return `cutout:${hashJson({ assetId: payload.assetId, modelId: payload.modelId, media: payload.media } as unknown as Json, hash).slice(0, 32)}${attempt ? `:${attempt}` : ""}`;
}

const IMAGE_FIELDS = ["image", "image_url", "input_image", "image_path", "input", "img", "image_input"];

/** The model's single picture field, found in its live schema. Null when it lists none. */
export function cutoutImageField(schema: OpenApiSchema | null | undefined): string | null {
  const props = inputProps(schema);
  for (const name of IMAGE_FIELDS) if (props[name] && props[name]!.type !== "array") return name;
  return Object.keys(props).find(name => /image|img/.test(name) && props[name]!.type !== "array" && props[name]!.type !== "boolean") ?? null;
}

/** Only the picture is sent; every other field keeps the model's own default. */
export function buildCutoutInput(schema: OpenApiSchema | null | undefined, imageUrl: string): Json {
  const field = cutoutImageField(schema);
  if (!field) throw invalidInput("This model does not list a picture input.", "Try again later; the model may have changed.");
  return { [field]: imageUrl };
}

const VIDEO_FIELDS = ["video", "input_video", "video_url", "video_path", "input"];

/** The model's single clip field, found in its live schema. */
export function matteVideoField(schema: OpenApiSchema | null | undefined): string | null {
  const props = inputProps(schema);
  for (const name of VIDEO_FIELDS) if (props[name] && props[name]!.type !== "array") return name;
  return Object.keys(props).find(name => /video/.test(name) && props[name]!.type !== "array" && props[name]!.type !== "boolean") ?? null;
}

/**
 * The clip, plus a request for a black-and-white matte when the model offers an output type for one. A model that
 * only returns a finished transparent video is sent just the clip.
 */
export function buildMatteInput(schema: OpenApiSchema | null | undefined, videoUrl: string): Json {
  const field = matteVideoField(schema);
  if (!field) throw invalidInput("This model does not list a video input.", "Try again later; the model may have changed.");
  const input: { [key: string]: Json } = { [field]: videoUrl };
  const outputType = inputProps(schema).output_type;
  const wanted = outputType?.enum?.find(value => typeof value === "string" && /alpha|matte/i.test(value));
  if (typeof wanted === "string") input.output_type = wanted;
  return input;
}
