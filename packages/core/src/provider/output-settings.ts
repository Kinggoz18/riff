import { invalidInput } from "../errors.js";
import { ASPECT_RATIOS, isAspectRatio, type AspectRatio } from "../types.js";
import type { RolePick } from "../router/role.js";
import { collectEnum, statedPromptMax, inputProps, resolutionPixels, videoLimitsFromSchema, type OpenApiSchema, type VideoOutputLimits } from "./schema.js";
import { customSizeField, defaultSizeTier, imageSizeTiers, presetAspects, shapePresets, sizeLabel } from "./image-size.js";
import { GENERATE_PROMPT_MAX, IMAGE_PROMPT_MAX } from "../jobs/limits.js";

/** Riff's longest output only for a model that publishes no maximum. A model's own documented range always wins. */
export const FALLBACK_MAX_SEC = 30;

export type DurationOptions = { kind: "choices"; values: number[] } | { kind: "range"; min: number; max: number; step: number } | { kind: "model" };
export type OutputCapabilities = { status: "unavailable"; model: RolePick; message: string } | {
  status: "ready";
  model: RolePick;
  /** The most prompt characters this model takes: its own listed limit, or Riff's when it lists none. */
  promptMax: number;
  /** Where `promptMax` came from: the model's own schema, or Riff's fallback because the model lists none. */
  promptFrom: "model" | "riff";
  aspect: { kind: "choices"; values: AspectRatio[] } | { kind: "model" };
  resolutions: string[];
  /** Plain words for a size whose value is not itself plain ("Full HD" for a custom size); absent where the value is. */
  sizeLabels?: Record<string, string>;
  defaultResolution: string;
  duration: DurationOptions | null;
  referenceSettings: VideoOutputLimits["referenceSettings"] | null;
  /** A clip that starts from a picture takes its shape, so the listed shapes bind only a clip made from words. */
  aspectFromPicture?: boolean;
};
export type StudioOutputCapabilities = Record<"video" | "image" | "imageEdit", OutputCapabilities>;
export type NativeOutput = { aspectRatio: string; resolution: string; durationSec?: number };
export type OutputIssue = { field: "model" | "aspectRatio" | "resolution" | "durationSec"; message: string };

/** Schema aliases and model limits are interpreted once for controls and submission. */
export function outputCapabilities(schema: OpenApiSchema | null | undefined, model: RolePick, kind: "video" | "still"): OutputCapabilities {
  if (!schema || !Object.keys(inputProps(schema)).length) return { status: "unavailable", model, message: "Model settings could not be loaded. Check the model in Settings and reload." };
  const props = inputProps(schema);
  const aspectField = props.aspect_ratio ?? props.ratio;
  const aspectChoices = collectEnum(aspectField);
  // A picture model with no aspect field may still make the shape picked: from its own width and height, or from the
  // shape preset closest to it.
  const custom = kind === "still" ? customSizeField(schema) : null;
  const presets = kind === "still" ? shapePresets(schema) : [];
  const shaped: AspectRatio[] = !aspectField && custom ? [...ASPECT_RATIOS] : !aspectField && presets.length ? presetAspects(presets, ASPECT_RATIOS).filter(isAspectRatio) : [];
  const aspects = aspectField ? aspectChoices.length ? aspectChoices.filter((value): value is AspectRatio => typeof value === "string" && isAspectRatio(value)) : [...ASPECT_RATIOS] : [...shaped];
  const limits = videoLimitsFromSchema(schema, model.id).output;
  const sizeField = props.resolution ?? props.size ?? props.image_size;
  // A picture's sizes: the tiers it lists, or the sizes Riff can ask of its own width and height. Shape presets are not sizes.
  const tiers = kind === "still" ? imageSizeTiers(schema) : [];
  const sizes = tiers.length ? tiers : collectEnum(sizeField).filter((value): value is string => typeof value === "string" && Boolean(value.trim()) && !["auto", "custom", "match_input_image"].includes(value) && !isAspectRatio(value) && !presets.includes(value));
  const resolutions = kind === "video" ? limits.resolutions === "none" ? [] : limits.resolutions : sizes;
  const duration: DurationOptions | null = kind === "still" ? null : limits.durations.length ? { kind: "choices", values: limits.durations.filter(value => value > 0) }
    : limits.min !== null || limits.max !== null ? { kind: "range", min: Math.max(1, limits.min ?? 1), max: limits.max ?? FALLBACK_MAX_SEC, step: limits.step ?? 1 } : { kind: "model" };
  // The limit the model lists, or states in words in its prompt field: both are the model's own.
  const declaredPrompt = statedPromptMax(schema);
  const promptMax = declaredPrompt ?? (kind === "video" ? GENERATE_PROMPT_MAX : IMAGE_PROMPT_MAX);
  return { status: "ready", model, promptMax, promptFrom: declaredPrompt === null ? "riff" : "model", aspect: aspects.length ? { kind: "choices", values: aspects } : { kind: "model" }, resolutions,
    defaultResolution: kind === "video" ? [...resolutions].sort((a, b) => resolutionPixels(a) - resolutionPixels(b))[0] ?? "model default" : defaultSizeTier(resolutions) ?? resolutions[0] ?? "model default",
    duration, referenceSettings: kind === "video" ? limits.referenceSettings ?? null : null,
    ...(kind === "video" && limits.aspectFromPicture ? { aspectFromPicture: true } : {}),
    ...(custom && tiers.length ? { sizeLabels: Object.fromEntries(tiers.map(value => [value, sizeLabel(value, true)])) } : {}) };
}

/** An explicit unsupported value is retained as an error, never silently converted. `fromPicture`: the clip starts or ends on a picture. */
export function outputIssue(caps: OutputCapabilities, requested: NativeOutput, hasReferences = false, fromPicture = false): OutputIssue | null {
  if (caps.status === "unavailable") return { field: "model", message: caps.message };
  const rule = hasReferences ? caps.referenceSettings : null;
  if (caps.duration && requested.durationSec !== undefined) {
    const seconds = requested.durationSec;
    if (rule?.durationSec !== undefined && seconds !== rule.durationSec) return { field: "durationSec", message: `Attached references require ${rule.durationSec} seconds with this model.` };
    if (!Number.isFinite(seconds) || seconds <= 0) return { field: "durationSec", message: "Choose a length in seconds." };
    if (caps.duration.kind === "model" && seconds > FALLBACK_MAX_SEC) return { field: "durationSec", message: `This model publishes no longest length, so Riff allows up to ${FALLBACK_MAX_SEC} seconds.` };
    if (caps.duration.kind === "choices" && !caps.duration.values.includes(seconds)) return { field: "durationSec", message: `Choose ${caps.duration.values.join(", ")} seconds.` };
    if (caps.duration.kind === "range" && (seconds < caps.duration.min || seconds > caps.duration.max || Math.abs((seconds - caps.duration.min) / caps.duration.step - Math.round((seconds - caps.duration.min) / caps.duration.step)) > 0.00001)) return { field: "durationSec", message: `Choose ${caps.duration.min}–${caps.duration.max} seconds in steps of ${caps.duration.step}.` };
  }
  if (rule?.aspectRatio && requested.aspectRatio !== rule.aspectRatio) return { field: "aspectRatio", message: `Attached references require ${rule.aspectRatio} with this model.` };
  if (!(fromPicture && caps.aspectFromPicture) && (caps.aspect.kind === "choices" ? !caps.aspect.values.some(value => value === requested.aspectRatio) : requested.aspectRatio !== "16:9")) return { field: "aspectRatio", message: caps.aspect.kind === "model" ? "This model sets its own aspect ratio. Use Editor to crop or pad the result." : "Choose a native aspect ratio listed for this model. Use Editor for another delivery format." };
  if (caps.resolutions.length ? !caps.resolutions.includes(requested.resolution) : requested.resolution !== "model default") return { field: "resolution", message: caps.resolutions.length ? "Choose a listed native resolution." : "This model sets its own native resolution." };
  if (rule?.excludedResolutions?.includes(requested.resolution)) return { field: "resolution", message: "This native resolution is unavailable with the attached references." };
  return null;
}

export function requireNativeOutput(caps: OutputCapabilities, requested: NativeOutput, hasReferences = false, fromPicture = false): void {
  const issue = outputIssue(caps, requested, hasReferences, fromPicture);
  if (issue) throw invalidInput(issue.message, "Review Output before submitting.");
}

/**
 * The same, for a request in which somebody chose the shape and maybe not the size. Only what was chosen is held to: a size Riff
 * filled in by itself is no choice, and a model that lists no sizes was refused for it, every picture of a film whose shape had been picked.
 */
export function requireChosenOutput(caps: OutputCapabilities, requested: NativeOutput, chose: { resolution: boolean }): void {
  requireNativeOutput(caps, chose.resolution || caps.status !== "ready" ? requested : { ...requested, resolution: caps.defaultResolution });
}

/** Pick defaults only for a new form; callers retain incompatible restored values. */
export function defaultNativeOutput(caps?: OutputCapabilities): NativeOutput {
  if (!caps || caps.status !== "ready") return { aspectRatio: "16:9", resolution: "model default", durationSec: 4 };
  const aspectRatio = caps.aspect.kind === "choices" ? caps.aspect.values.find(value => value === "16:9") ?? caps.aspect.values[0] ?? "16:9" : "16:9";
  const durationSec = caps.duration?.kind === "choices" ? caps.duration.values.find(value => value === 4) ?? caps.duration.values[0] ?? 4
    : caps.duration?.kind === "range" ? Math.min(caps.duration.max, caps.duration.min + Math.max(0, Math.round((4 - caps.duration.min) / caps.duration.step)) * caps.duration.step) : 4;
  return { aspectRatio, resolution: caps.defaultResolution, durationSec };
}

/**
 * A form's output when its model changes: the new model's own defaults, in the shape already chosen where that model makes it.
 * A size or a length belongs to the model it was chosen on; a shape is what the person wants of the picture.
 */
export function outputForModel(caps: OutputCapabilities | undefined, current: NativeOutput): NativeOutput {
  const next = defaultNativeOutput(caps);
  const listed = caps?.status === "ready" && caps.aspect.kind === "choices" && caps.aspect.values.some((value) => value === current.aspectRatio);
  return listed ? { ...next, aspectRatio: current.aspectRatio } : next;
}
