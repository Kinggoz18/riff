import type { ReferenceSnapshot } from "../references/expand.js";
import { invalidInput } from "../errors.js";
import { PROMPT_CEILING, IMAGE_PROMPT_MAX } from "./limits.js";
import { parseModelOverride } from "../router/override.js";
import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import type { PredictionUrls } from "../provider/models.js";
import { bindReferencePrompt, assignIdentityImages, schemaTakesVisuals, type ImageSlot } from "../provider/face.js";
import { assignSchemaScalar, collectEnum, imageCountField, inputProps, negativeKey, schemaScalar, type OpenApiSchema } from "../provider/schema.js";
import { aspectFrame, customDimensions, defaultImageSize, defaultSizeTier, imageSizeField, keptShapeInput, overridesSizeTier, presetForAspect, shapePresets, sizeTierEdge } from "../provider/image-size.js";
import { isStylePackId } from "../styles/packs.js";
import { isAspectRatio, type AspectRatio, type ReferenceUse } from "../types.js";
import { assertReferenceCombination, parseReferenceUses } from "../validate.js";

export { IMAGE_PROMPT_MAX } from "./limits.js";
export const IMAGE_MAX_BYTES = 30 * 1024 * 1024;
export const IMAGE_POSTER_FALLBACK_BYTES = 2 * 1024 * 1024;
export const IMAGE_PAID_TIMEOUT_MS = 120_000;
/**
 * The model answers within `IMAGE_PAID_TIMEOUT_MS`; the rest is bringing the picture down and saving it, which takes minutes on
 * a slow connection. At three minutes for everything, a picture already paid for ran out of time and was started over.
 */
export const IMAGE_JOB_TIMEOUT_MS = 10 * 60_000;

export type ImageUseAs = "keyframe" | "sheet" | "first" | "last" | "edit";

export type ImagePayload = {
  referenceSnapshot?: ReferenceSnapshot;
  prompt: string;
  model: string;
  useAs: ImageUseAs;
  aspectRatio: AspectRatio;
  resolution: string;
  n: number;
  references: ReferenceUse[];
  projectId: string | null;
  shotId: string | null;
  reshoot: string | null;
  avatarId: string | null;
  viewLabels: string[];
  stylePresetId: string | null;
  stylePackId: string | null;
  panelShotIds: string[];
  viewAngleId: string | null;
  /** Opt in: make two stills and let one vision check pick the better. Costs two stills and one check. */
  pickBest?: boolean;
  /** This job's own model pick. */
  modelOverride?: import("../router/override.js").ModelOverride;
  /** Planner shot pictures: a hard cut's start picture, or a continue shot's preview that is never a start frame. */
  /** "set": the empty place for a blocked shot, which fills its picture and is remembered as its set picture. */
  shotPicture?: "first" | "preview" | "end" | "set";
  /** A Planner cast picture: when it succeeds it becomes that cast item's identity picture. */
  castSheet?: { projectId: string; castId: string; /** Make the missing shot pictures once every cast picture of this set is done. */ then?: "pictures"; /** The shots the set was asked for, when not every shot: only those are pictured after it. */ shotIds?: string[] };
  /** The first picture of a place in a Make pictures set. The other shots in that place follow once the set's first pictures are done. */
  placeLead?: { projectId: string; /** The shots the set was asked for, when not every shot: only those follow. */ shotIds?: string[] };
  /** A shot picture made again because the one before came back as split panels: it takes that picture's place on the shot. */
  replaces?: string;
  /** Planner stills: look at the finished picture once with the vision model. `people` is how many it should hold, when countable. */
  check?: { kind: import("../planner/picture-check.js").PictureCheckKind; people: number | null; /** Those in it who do not look as their own picture has them. */ changed?: import("../planner/changed.js").Changed[]; /** The words ask for more than one of somebody in it. */ copies?: true; /** Nobody's face can be made out in it. */ faceless?: true; /** Only a part of somebody is in it: a hand, a boot. */ part?: true };
  /** A picture made once more after its check found faults: the faults of the picture it is made after (`replaces`). */
  priorFaults?: import("../planner/picture-check.js").PictureFault[];
  /**
   * The lines Riff added to the words (a still's rules, a remake's fault line), most important first. The last step, which
   * alone knows the whole prompt with its legend, drops them from the end while the model's limit is passed; the person's
   * words are never cut there.
   */
  ruleLines?: string[];
  /**
   * An edit of a picture with no shape picked: the picture whose own shape the result keeps (the picture improved, or the
   * picture a Create edit changes), with its width and height when known. Absent when a shape was picked: `aspectRatio` then
   * decides. `aspectRatio` holds Riff's aspect nearest this shape, for the record.
   */
  keepShape?: { assetId: string; width: number | null; height: number | null };
  /** Improve a picture: the picture to change. It is the only picture sent; no other reference goes with it. */
  editSource?: { assetId: string; sourceJobId: string; /** The change asked for, shown with the version. */ change?: string };
  /** What Riff added to the words, frozen with the still. */
  compile?: import("../harness/compile.js").FrozenCompile;
  specHash?: string;
  /** The words as typed, so Start from this take can reload them. */
  userText?: string;
};

export type ImageResult = {
  referenceSnapshot?: ReferenceSnapshot;
  assetIds: string[];
  generationId: string;
  providerJobId: string;
  artifactSha256: string;
  costMicroUsd: number;
  costSource: "reported" | "not_reported";
  note?: string;
  /** A shot picture that came back as two panels side by side instead of one frame. */
  split?: boolean;
  /** What the look at a Planner still found. `kept` is the earlier picture, when this remake was no better than it. */
  check?: { faults: import("../planner/picture-check.js").PictureFault[]; note?: string; kept?: string };
  /** Avatar sheet bakes only: 0 to 100 against the source photo; null when it could not be read. */
  likeness?: number | null;
  /** The QA floor the score was judged against. */
  likenessFloor?: number;
  /** Set when two stills were made and one picked: the picked still is first in `assetIds`. */
  pick?: { index: 1 | 2 | null; reason: string };
};

export type ImageCheckpoint = {
  predictionId?: string;
  callId?: string | null;
  urls?: PredictionUrls | null;
  requestId?: string | null;
  charged?: boolean;
};

const USES: readonly ImageUseAs[] = ["keyframe", "sheet", "first", "last", "edit"];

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

export function emptyImagePayload(): ImagePayload {
  return {
    prompt: "",
    model: "",
    useAs: "keyframe",
    aspectRatio: "16:9",
    resolution: "1K",
    n: 1,
    references: [],
    projectId: null,
    shotId: null,
    reshoot: null,
    avatarId: null,
    viewLabels: [],
    stylePresetId: null,
    stylePackId: null,
    panelShotIds: [],
    viewAngleId: null,
  };
}

export function imageCountMax(schema: OpenApiSchema | null | undefined): number {
  return imageCountField(inputProps(schema)).max;
}

/**
 * The size a picture is asked for when the person names none: the model's full HD tier where it lists size tiers
 * (`defaultImageSize`), else the first size it lists, else the fallback (which a model with no size field never receives).
 */
export function imageResolution(schema: OpenApiSchema | null | undefined, fallback = "1K"): string {
  const tier = defaultImageSize(schema);
  if (tier) return tier;
  const props = inputProps(schema);
  for (const key of ["resolution", "size"] as const) {
    const raw = props[key]?.enum;
    const first = raw?.find(
      (v) => typeof v === "string" && v.trim() && !["auto", "custom", "match_input_image"].includes(v.trim()),
    );
    if (typeof first === "string" && first.trim()) return first.trim();
  }
  return fallback;
}

export function sheetCount(schema: OpenApiSchema | null | undefined): number {
  return Math.min(4, imageCountMax(schema));
}

/** Used when the Input schema has an image array but no maxItems and no count in the description. */
export const IMAGE_REFERENCE_FALLBACK_CAP = 14;

export function imageReferenceCap(max: number | null | undefined, imageIn: boolean, imagesIn = false): number {
  if (typeof max === "number" && Number.isFinite(max) && max >= 0) return Math.floor(max);
  if (imagesIn) return IMAGE_REFERENCE_FALLBACK_CAP;
  return imageIn ? 1 : 0;
}

export function assertImagePayload(raw: unknown): ImagePayload {
  const row = asRecord(raw, "The job payload");
  assertReferenceCombination(parseReferenceUses(row.references), { style: row.stylePresetId || row.stylePackId, start: row.startImageAssetId });
  const prompt = asString(row.prompt, "").trim();
  if (!prompt) throw invalidInput("Describe the shot first.", "");
  if (prompt.length > PROMPT_CEILING) throw invalidInput("The prompt is too long.", "Shorten it and try again.");
  const useAs = asString(row.useAs, "keyframe");
  if (!USES.includes(useAs as ImageUseAs)) throw invalidInput("That use is not valid.", "Pick keyframe, sheet, first, last, or edit.");
  const aspect = asString(row.aspectRatio, "16:9");
  if (!isAspectRatio(aspect)) throw invalidInput("That aspect ratio is not valid.", "Pick a listed size.");
  const nRaw = typeof row.n === "number" && Number.isFinite(row.n) ? Math.floor(row.n) : 1;
  const n = Math.max(1, nRaw);
  const payload: ImagePayload = {
    ...emptyImagePayload(),
    ...(row.referenceSnapshot ? { referenceSnapshot: row.referenceSnapshot as ReferenceSnapshot } : {}),
    prompt,
    model: asString(row.model, "").trim(),
    useAs: useAs as ImageUseAs,
    aspectRatio: aspect,
    resolution: asString(row.resolution, "1K").trim() || "1K",
    n,
    references: parseReferenceUses(row.references),
    projectId: asNullableString(row.projectId),
    shotId: asNullableString(row.shotId),
    reshoot: asNullableString(row.reshoot),
    avatarId: asNullableString(row.avatarId),
    viewLabels: Array.isArray(row.viewLabels)
      ? row.viewLabels.filter((label): label is string => typeof label === "string" && Boolean(label.trim())).map((label) => label.trim())
      : [],
    stylePresetId: asNullableString(row.stylePresetId),
    stylePackId: isStylePackId(asNullableString(row.stylePackId)) ? asNullableString(row.stylePackId) : null,
    panelShotIds: Array.isArray(row.panelShotIds)
      ? row.panelShotIds.filter((id): id is string => typeof id === "string" && Boolean(id.trim())).map((id) => id.trim())
      : [],
    viewAngleId: asNullableString(row.viewAngleId),
    ...(row.pickBest === true ? { pickBest: true } : {}),
    ...(row.shotPicture === "first" || row.shotPicture === "preview" || row.shotPicture === "end" || row.shotPicture === "set" ? { shotPicture: row.shotPicture } : {}),
    ...(asCastSheet(row.castSheet) ? { castSheet: asCastSheet(row.castSheet)! } : {}),
    ...(row.editSource && typeof row.editSource === "object" && typeof (row.editSource as { assetId?: unknown }).assetId === "string" && typeof (row.editSource as { sourceJobId?: unknown }).sourceJobId === "string" ? { editSource: { assetId: (row.editSource as { assetId: string }).assetId.slice(0, 80), sourceJobId: (row.editSource as { sourceJobId: string }).sourceJobId.slice(0, 80), ...(typeof (row.editSource as { change?: unknown }).change === "string" ? { change: ((row.editSource as { change: string }).change).slice(0, 600) } : {}) } } : {}),
    ...(typeof row.replaces === "string" && row.replaces ? { replaces: row.replaces } : {}),
    ...(asKeepShape(row.keepShape) ? { keepShape: asKeepShape(row.keepShape)! } : {}),
    ...(asCheck(row.check) ? { check: asCheck(row.check)! } : {}),
    ...(Array.isArray(row.priorFaults) ? { priorFaults: asFaults(row.priorFaults) } : {}),
    ...(Array.isArray(row.ruleLines) ? { ruleLines: row.ruleLines.filter((line): line is string => typeof line === "string" && line.trim().length > 0).map((line) => line.slice(0, 2000)).slice(0, 40) } : {}),
    ...(row.placeLead && typeof row.placeLead === "object" && typeof (row.placeLead as { projectId?: unknown }).projectId === "string" ? { placeLead: { projectId: (row.placeLead as { projectId: string }).projectId, ...asShotIds((row.placeLead as { shotIds?: unknown }).shotIds) } } : {}),
    ...(row.compile && typeof row.compile === "object" ? { compile: row.compile as import("../harness/compile.js").FrozenCompile } : {}),
    ...(typeof row.specHash === "string" ? { specHash: row.specHash } : {}),
    ...(typeof row.userText === "string" && row.userText ? { userText: row.userText.slice(0, PROMPT_CEILING) } : {}),
    ...(parseModelOverride(row.modelOverride) ? { modelOverride: parseModelOverride(row.modelOverride)! } : {}),
  };
  if (payload.useAs === "edit" && payload.references.length === 0 && !payload.editSource) {
    throw invalidInput("Attach a reference first.", "Open Look and pick one.");
  }
  return payload;
}

export function imageIdempotencyKey(payload: ImagePayload, hash: IncrementalHash): string {
  if (payload.avatarId) {
    const labels = payload.viewLabels.join(",");
    return payload.reshoot
      ? `avatar-view:${payload.avatarId}:${labels}:${payload.reshoot}`
      : `avatar-view:${payload.avatarId}:${labels}`;
  }
  if (payload.stylePackId) {
    return payload.reshoot ? `style-pack:${payload.stylePackId}:${payload.reshoot}` : `style-pack:${payload.stylePackId}`;
  }
  return `image:${hashJson(payload as unknown as Json, hash).slice(0, 32)}`;
}

/** Map a payload onto the live Input field names. Only keys the schema lists are sent. */
export function buildImageInput(
  schema: OpenApiSchema | null | undefined,
  payload: ImagePayload,
  urls: { references?: string[]; slots?: ImageSlot[]; legend?: string; promptCap?: number; splitStyle?: boolean },
): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  if ("prompt" in props) input.prompt = payload.prompt;
  const negKey = negativeKey(schema);
  if (negKey && payload.compile?.negative) input[negKey] = payload.compile.negative;
  const count = imageCountField(props);
  if (count.key) assignSchemaScalar(input, props, count.key, payload.n);
  // An edit that keeps its source picture's shape: that shape, in whatever form the model takes it (`keptShapeInput`). Size
  // tiers ("2K") are still the size asked.
  const kept = payload.keepShape?.width && payload.keepShape.height ? keptShapeInput(schema, { width: payload.keepShape.width, height: payload.keepShape.height }, payload.resolution) : null;
  if (kept) {
    Object.assign(input, kept);
    for (const key of ["resolution", "size", "image_size"] as const) if (key in props && !(key in kept) && !overridesSizeTier(schema, key)) assignSchemaScalar(input, props, key, payload.resolution);
  } else {
  assignSchemaScalar(input, props, "aspect_ratio", payload.aspectRatio);
  // An aspect field that also lists exact frames ("1152x2048") is sent the frame of the shape picked at full HD or above.
  const frame = aspectFrame(schema, payload.aspectRatio);
  if (frame) input.aspect_ratio = frame;
  // A size field that takes the picture's own width and height is sent the shape picked at the size picked (the default
  // when the model does not offer the one asked). A field that lists tiers ("2K") is sent the tier; one that names shapes
  // only ("landscape_16_9") gets the preset of the shape picked. A shape preset never overrides the aspect picked.
  const field = imageSizeField(schema);
  for (const key of ["resolution", "size", "image_size"] as const) {
    if (!(key in props) || overridesSizeTier(schema, key)) continue;
    if (field?.custom && field.key === key) {
      input[key] = customDimensions(field.custom, payload.aspectRatio, field.tiers.includes(payload.resolution) ? payload.resolution : defaultSizeTier(field.tiers) ?? "1080p");
      continue;
    }
    if (key !== "image_size") { assignSchemaScalar(input, props, key, payload.resolution); continue; }
    const fromRes = sizeTierEdge(payload.resolution) !== null ? schemaScalar(props.image_size, payload.resolution) : undefined;
    const preset = presetForAspect(shapePresets(schema), payload.aspectRatio);
    if (fromRes !== undefined) input.image_size = fromRes;
    else if (preset) input.image_size = preset;
    else assignSchemaScalar(input, props, "image_size", payload.aspectRatio);
  }
  }
  // A model left to pick its own quality can be billed at a dearer one than it makes. It is asked for "high" by name, so the
  // price held is the price of the picture made.
  if (props.quality?.default === "auto" && collectEnum(props.quality).includes("high")) input.quality = "high";
  const slots: ImageSlot[] =
    urls.slots ?? (urls.references ?? []).map((url) => ({ url, role: "identity" as const, strength: 1 }));
  assignIdentityImages(input, props, slots, urls.splitStyle ?? payload.referenceSnapshot?.splitStyle);
  bindReferencePrompt(input, schema, slots, urls.promptCap ?? IMAGE_PROMPT_MAX, urls.legend ?? payload.referenceSnapshot?.legend, payload.ruleLines);
  return input;
}

export function schemaTakesImageIn(schema: OpenApiSchema | null | undefined): boolean {
  return schemaTakesVisuals(schema, { identity: [{ url: "https://files.example/x.png", role: "identity", strength: 1 }] });
}

function asKeepShape(raw: unknown): ImagePayload["keepShape"] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  const side = (value: unknown) => (typeof value === "number" && Number.isFinite(value) && value >= 1 ? Math.round(value) : null);
  return typeof rec.assetId === "string" && rec.assetId ? { assetId: rec.assetId.slice(0, 80), width: side(rec.width), height: side(rec.height) } : null;
}

function asCheck(raw: unknown): ImagePayload["check"] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (rec.kind !== "shot" && rec.kind !== "sheet" && rec.kind !== "set") return null;
  const changed = (Array.isArray(rec.changed) ? rec.changed : []).flatMap((row) => { const r = row as { label?: unknown; look?: unknown } | null; return typeof r?.label === "string" && typeof r.look === "string" && r.label.trim() && r.look.trim() ? [{ label: r.label.slice(0, 80), look: r.look.slice(0, 600) }] : []; });
  return { ...(changed.length ? { changed } : {}), ...(rec.copies === true ? { copies: true as const } : {}), ...(rec.faceless === true ? { faceless: true as const } : {}), ...(rec.part === true ? { part: true as const } : {}), kind: rec.kind, people: typeof rec.people === "number" && Number.isFinite(rec.people) && rec.people >= 0 ? Math.floor(rec.people) : null };
}

const FAULT_IDS = ["duplicate", "people", "fused", "structure", "text", "display", "identity", "split"] as const;
function asFaults(raw: unknown[]): import("../planner/picture-check.js").PictureFault[] {
  return raw.flatMap((row) => {
    const rec = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
    return FAULT_IDS.includes(rec.id as never) ? [{ id: rec.id as (typeof FAULT_IDS)[number], what: typeof rec.what === "string" ? rec.what.slice(0, 160) : "" }] : [];
  }).slice(0, 8);
}

/** The shots a set was asked for; nothing when it was for every shot. */
function asShotIds(raw: unknown): { shotIds?: string[] } {
  const ids = Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string" && Boolean(id)) : [];
  return ids.length ? { shotIds: ids } : {};
}

function asCastSheet(raw: unknown): { projectId: string; castId: string; then?: "pictures"; shotIds?: string[] } | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  return typeof rec.projectId === "string" && rec.projectId && typeof rec.castId === "string" && rec.castId ? { projectId: rec.projectId.slice(0, 80), castId: rec.castId.slice(0, 120), ...(rec.then === "pictures" ? { then: "pictures" as const, ...asShotIds(rec.shotIds) } : {}) } : null;
}
