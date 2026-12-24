import { invalidInput } from "../errors.js";
import { videoLimitsFromSchema, resolutionPixels, type OpenApiSchema } from "./schema.js";
import { modelIdKey } from "./real-faces.js";

const veoReferenceNote = (rule: { durationSec?: number; aspectRatio?: string } | undefined) => rule?.durationSec ? `Veo reference images use ${rule.durationSec} seconds${rule.aspectRatio ? ` at ${rule.aspectRatio}` : ""}.` : null;
export const VEO_REFERENCE_NOTE = veoReferenceNote(videoLimitsFromSchema(null, "google/veo-3.1").output.referenceSettings)!;

/** Veo's 8 second rule is for `reference_images` / attached references, not a style pack id. */
export function hasVeoReferenceImages(input: { reference_images?: unknown; references?: unknown; stylePresetId?: unknown }): boolean {
  if (Array.isArray(input.reference_images) && input.reference_images.length > 0) return true;
  if (Array.isArray(input.references) && input.references.length > 0) return true;
  return false;
}

export function videoSettingsForModel(id: string, settings: { durationSec: number; resolution: string; aspectRatio: string }, hasReferences: boolean, schema?: OpenApiSchema | null) {
  const { output } = videoLimitsFromSchema(schema, modelIdKey(id));
  const listed = output.resolutions === "none" ? [] : output.resolutions;
  if (modelIdKey(id) === "google/veo-3.1" && settings.resolution !== "model default" && listed.length && !listed.includes(settings.resolution)) throw invalidInput(`Veo accepts ${listed.join(" or ")}.`, "Choose a listed resolution.");
  const resolution = !listed.length ? "model default"
    : listed.includes(settings.resolution.toLowerCase()) ? settings.resolution.toLowerCase()
      : [...listed].sort((a, b) => resolutionPixels(a) - resolutionPixels(b))[0]!;
  const rule = hasReferences ? output.referenceSettings : undefined;
  const durationSec = rule?.durationSec ?? settings.durationSec;
  if (modelIdKey(id) !== "google/veo-3.1") return { ...settings, resolution, note: null };
  if (output.durations.length && !output.durations.includes(durationSec)) throw invalidInput(`Veo accepts ${new Intl.ListFormat("en-GB", { type: "disjunction" }).format(output.durations.map(String))} seconds.`, "Choose a listed duration.");
  if (output.resolutions !== "none" && !output.resolutions.includes(resolution)) throw invalidInput(`Veo accepts ${output.resolutions.join(" or ")}.`, "Choose a listed resolution.");
  return { ...settings, durationSec, resolution, aspectRatio: rule?.aspectRatio ?? settings.aspectRatio, note: hasReferences ? veoReferenceNote(rule) : null };
}

/** Final boundary check for every caller, including frozen and Recast inputs. */
export function constrainVideoInput(id: string, input: Record<string, unknown>, schema?: OpenApiSchema | null): Record<string, unknown> {
  if (modelIdKey(id) !== "google/veo-3.1") return input;
  const { output } = videoLimitsFromSchema(schema, modelIdKey(id));
  const settings = videoSettingsForModel(id, {
    durationSec: Number(input.duration ?? output.min ?? output.durations[0]),
    resolution: String(input.resolution ?? (output.resolutions === "none" ? "model default" : output.resolutions[0])),
    aspectRatio: String(input.aspect_ratio ?? "16:9"),
  }, hasVeoReferenceImages(input), schema);
  return { ...input, duration: settings.durationSec, resolution: settings.resolution, aspect_ratio: settings.aspectRatio };
}
