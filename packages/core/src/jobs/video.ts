import { JOB_START_KEY } from "../job-start.js";
import { videoSettingsForModel, constrainVideoInput } from "../provider/video-settings.js";
import { clipDroppable } from "./clip-fit.js";
import type { ReferenceSnapshot } from "../references/expand.js";
import { isLookPresetId } from "../looks/presets.js";
import { cameraPhrase } from "../cameras/presets.js";
import { invalidInput } from "../errors.js";
import { parseModelOverride } from "../router/override.js";
import { policySendFor } from "../router/policy.js";
import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import { isAspectRatio, type AspectRatio, type ReferenceUse } from "../types.js";
import { assertReferenceCombination, parseReferenceUses } from "../validate.js";
import type { PredictionUrls } from "../provider/models.js";
import { bindReferencePrompt, assignGuideVideo, assignIdentityImages, assignLastImage, assignStartImage, type ImageSlot } from "../provider/face.js";
import { parseLayoutRef, type LayoutRef } from "../blocking/layout.js";
import { assignSchemaScalar, assignVideoResolution, inputProps, nativeAudioKey, negativeKey, type OpenApiSchema } from "../provider/schema.js";

export { GENERATE_PROMPT_MAX } from "./limits.js";
export { VIDEO_PROMPT_MAX } from "./limits.js";
export { PROMPT_CEILING } from "./limits.js";
import { PROMPT_CEILING, VIDEO_PROMPT_MAX } from "./limits.js";
export const START_FRAME_MAX_BYTES = 20 * 1024 * 1024;
export const START_FRAME_TYPES = ["image/png", "image/jpeg", "image/webp"] as const;

export type VideoMode = "text" | "image" | "style";
export type VideoQuality = "draft" | "final";
export type MotionGuideMode = "fast" | "advanced" | "advanced-face";

export type MotionGuide = {
  clipAssetId: string;
  mode: MotionGuideMode;
};

export type SequenceContext = {
  scene?: import("../types.js").ProjectWorld["scene"];
  references: ReferenceUse[];
  stylePresetId: string | null;
  mood: string;
  lighting: string;
  seedPolicy: "fixed" | "per-shot";
  seed: number;
};
/**
 * The HD of a joined cut: its shots in order, each from its draft. `kept` is the file of one in HD already, joined as it is and
 * not made again. `within` marks a shot that is part of an earlier one's clip (several shots sent as one), made with it.
 * `left` marks one the run was not asked for: it stays the draft it is, and no HD film is joined until every shot is in HD.
 * `id` tells a later run of the same cut from its first.
 */
export type HdRun = { cutId: string; id?: string; shots: Array<{ shotId: string; draftJobId: string; inMs: number; outMs: number | null; kept?: string; within?: true; left?: true }> };

/** One of several drafts of the same shot made at once. The checks pick the keeper; the others stay as versions. */
export type TakeSet = { id: string; index: number; count: number };

/** The most takes of one shot a draft may ask for at once (a product choice, not a model limit). */
export const DRAFT_TAKES_MAX = 4;

function parseTakeSet(raw: unknown): TakeSet | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const count = typeof r.count === "number" && Number.isInteger(r.count) && r.count >= 2 && r.count <= DRAFT_TAKES_MAX ? r.count : null;
  const index = typeof r.index === "number" && Number.isInteger(r.index) && r.index >= 1 && count !== null && r.index <= count ? r.index : null;
  const id = typeof r.id === "string" && /^[A-Za-z0-9_:-]{1,80}$/.test(r.id) ? r.id : null;
  return id && count !== null && index !== null ? { id, index, count } : null;
}

/** A run of shots drawn as one clip with cuts: which shots, and where each sits in the clip. */
export type ShotGroup = { shotIds: string[]; trims: Array<{ inMs: number; outMs: number }> };

function parseShotGroup(raw: unknown): ShotGroup | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const ids = Array.isArray(r.shotIds) ? r.shotIds.filter((id): id is string => typeof id === "string" && /^[A-Za-z0-9_:-]{1,80}$/.test(id)) : [];
  const trims = Array.isArray(r.trims) ? r.trims.flatMap((t) => { const x = t as Record<string, unknown>; return typeof x?.inMs === "number" && typeof x.outMs === "number" && Number.isInteger(x.inMs) && Number.isInteger(x.outMs) && x.inMs >= 0 && x.outMs > x.inMs ? [{ inMs: x.inMs, outMs: x.outMs }] : []; }) : [];
  return ids.length >= 2 && ids.length === trims.length ? { shotIds: ids, trims } : null;
}

export type VideoPayload = {
  /** Set when this clip holds a run of shots, split back at its cuts. */
  shotGroup?: ShotGroup;
  /** Set on each draft of a shot made several times at once. */
  takeSet?: TakeSet;
  /** A planned shot whose first or last frame shows everyone in it (`framesShowCast`), so a model that takes no pictures of people can make it. */
  framesShowCast?: boolean;
  /** False when the person will join the reviewed drafts explicitly. */
  joinAfter?: boolean;
  pieceResumeFrom?: string;
  piecePlan?: import("../persons/pieces.js").VideoPieces;
  identityMap?: import("../persons/map.js").IdentityMap;
  referenceSnapshot?: ReferenceSnapshot;
  faceModel?: import("../router/role.js").RolePick;
  routingError?: import("../provider/video-route.js").VideoRouteError;
  shotCut?: "hard" | "continue";
  sequence?: SequenceContext;
  hdRun?: HdRun;
  mode: VideoMode;
  prompt: string;
  model: string;
  durationSec: number;
  aspectRatio: AspectRatio;
  resolution: string;
  startImageAssetId: string | null;
  lastImageAssetId: string | null;
  seed: number | null;
  generateAudio: boolean;
  cameraPresetId: string | null;
  stylePresetId: string | null;
  /** Optional realism phrases (lens, light, texture), frozen with the take. */
  lookPresetId?: string;
  /** What Riff added to the words, frozen so Sent can show it and no later profile change alters this take. */
  compile?: import("../harness/compile.js").FrozenCompile;
  /** The words as the person typed them, before camera, look, style or compile additions. Start from this take reloads them. */
  userText?: string;
  /** The hash of the shot spec the compile used, so the same inputs read as the same take. */
  specHash?: string;
  /** A blocked take: the 3D scene and the layout clip it was drawn as. Frozen, so HD and reshoot reuse the same clip. */
  layout?: LayoutRef;
  references: ReferenceUse[];
  quality: VideoQuality;
  sequenceClip?: { id: string; generationId: string | null };
  shotId: string | null;
  projectId: string | null;
  thenShotId: string | null;
  reshoot: string | null;
  motionGuide: MotionGuide | null;
  draftSha256: string | null;
  qaTake: number | null;
  faceNote?: string | null;
  requestedModel?: string | null;
  /** Why this take is not on the model asked for, in plain words ("<model> does not accept a start frame"). */
  routeReason?: string | null;
  rejectedFaceModels?: string[];
  /** This job's own model pick. HD and reshoot of it reuse the pick. */
  modelOverride?: import("../router/override.js").ModelOverride;
  /** Set when the router chose the models: the final pick is frozen here so HD and reshoot never re-route. */
  /** HD only: re-render on the final model, or upscale the approved draft. */
  hdMode?: "rerender" | "upscale-draft";
  routed?: {
    rule: number;
    skipDraft: boolean;
    final: { provider: import("../provider/models.js").ProviderKind; id: string; resolution: string | null };
    reasons: string[];
  };
};

export type VideoResult = {
  referenceSnapshot?: ReferenceSnapshot;
  assetId: string;
  generationId: string;
  providerJobId: string;
  artifactSha256: string;
  costMicroUsd: number;
  costSource: "reported" | "not_reported";
  durationSec: number | null;
  resolution: string;
  note?: string;
};

export type VideoCheckpoint = {
  /** The layout clip drawn for a blocked take, so a retry or the HD run never draws it again. */
  layoutAssetId?: string;
  videoModel?: import("../router/role.js").RolePick;
  predictionId?: string;
  callId?: string | null;
  urls?: PredictionUrls | null;
  requestId?: string | null;
  charged?: boolean;
  predictionRole?: string;
  stages?: Array<{
    name: string;
    state: string;
    attempt: number;
    artifacts: string[];
    reason: string | null;
  }>;
};

const MODES: readonly VideoMode[] = ["text", "image", "style"];
const QUALITIES: readonly VideoQuality[] = ["draft", "final"];
const MOTION: readonly MotionGuideMode[] = ["fast", "advanced", "advanced-face"];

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

export function emptyVideoPayload(): VideoPayload {
  return {
    mode: "text",
    prompt: "",
    model: "",
    durationSec: 4,
    aspectRatio: "16:9",
    resolution: "model default",
    startImageAssetId: null,
    lastImageAssetId: null,
    seed: null,
    generateAudio: false,
    cameraPresetId: null,
    stylePresetId: null,
    references: [],
    quality: "draft",
    shotId: null,
    projectId: null,
    thenShotId: null,
    reshoot: null,
    motionGuide: null,
    draftSha256: null,
    qaTake: null,
  };
}

function parseMotion(raw: unknown): MotionGuide | null {
  if (raw === null || raw === undefined) return null;
  const row = asRecord(raw, "Motion guide");
  const mode = asString(row.mode, "");
  const clipAssetId = asString(row.clipAssetId, "").trim();
  if (!clipAssetId) return null;
  if (!MOTION.includes(mode as MotionGuideMode)) {
    throw invalidInput("That motion guide is not valid.", "Pick Fast, Advanced, or Advanced + face.");
  }
  return { clipAssetId, mode: mode as MotionGuideMode };
}

function parseRouted(raw: unknown): VideoPayload["routed"] | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const row = raw as Record<string, unknown>;
  const final = parseModelOverride(row.final);
  if (!final || typeof row.rule !== "number") return null;
  const resolution = typeof (row.final as Record<string, unknown>).resolution === "string" ? ((row.final as Record<string, unknown>).resolution as string) : null;
  return {
    rule: row.rule,
    skipDraft: row.skipDraft === true,
    final: { provider: final.provider, id: final.id, resolution },
    reasons: Array.isArray(row.reasons) ? row.reasons.filter((r): r is string => typeof r === "string").slice(0, 4) : [],
  };
}

export function assertVideoPayload(raw: unknown): VideoPayload {
  const row = asRecord(raw, "The job payload");
  assertReferenceCombination(parseReferenceUses(row.references), { style: row.stylePresetId || row.stylePackId, start: row.startImageAssetId });
  const mode = asString(row.mode, "text");
  if (!MODES.includes(mode as VideoMode)) throw invalidInput("That mode is not valid.", "Pick text, image, or style.");
  const prompt = asString(row.prompt, "").trim();
  if (!prompt) throw invalidInput("Describe the shot first.", "");
  if (prompt.length > PROMPT_CEILING) throw invalidInput("The prompt is too long.", "Shorten it and try again.");
  const quality = asString(row.quality, "draft");
  if (!QUALITIES.includes(quality as VideoQuality)) throw invalidInput("That quality is not valid.", "Use draft or final.");
  const aspect = asString(row.aspectRatio, "16:9");
  if (!isAspectRatio(aspect)) throw invalidInput("That aspect ratio is not valid.", "Pick a listed size.");
  const durationSec = typeof row.durationSec === "number" && Number.isFinite(row.durationSec) ? row.durationSec : 4;
  if (!(durationSec > 0)) throw invalidInput("The model did not accept those settings.", "Pick a length and size it supports.");
  const startImageAssetId = asNullableString(row.startImageAssetId);
  if (mode === "image" && !startImageAssetId) throw invalidInput("Add a start frame, or switch to text.", "");
  const cameraRaw = asNullableString(row.cameraPresetId);
  let sequenceClip: VideoPayload["sequenceClip"];
  if (row.sequenceClip !== undefined) {
    const target = asRecord(row.sequenceClip, "The sequence clip");
    if (typeof target.id !== "string" || !target.id || !(target.generationId === null || typeof target.generationId === "string")) throw invalidInput("The selected clip is not valid.", "Reload the edit.");
    sequenceClip = { id: target.id, generationId: target.generationId as string | null };
  }
  return {
    ...emptyVideoPayload(),
    ...(typeof row.pieceResumeFrom === "string" ? { pieceResumeFrom: row.pieceResumeFrom } : {}),
    ...(row.piecePlan ? { piecePlan: row.piecePlan as import("../persons/pieces.js").VideoPieces } : {}),
    ...(row.identityMap ? { identityMap: row.identityMap as import("../persons/map.js").IdentityMap } : {}),
    ...(parseModelOverride(row.modelOverride) ? { modelOverride: parseModelOverride(row.modelOverride)! } : {}),
    ...(row.hdMode === "rerender" || row.hdMode === "upscale-draft" ? { hdMode: row.hdMode } : {}),
    ...(parseRouted(row.routed) ? { routed: parseRouted(row.routed)! } : {}),
    ...(row.faceModel ? { faceModel: row.faceModel as import("../router/role.js").RolePick } : {}),
    ...(row.routingError ? { routingError: row.routingError as import("../provider/video-route.js").VideoRouteError } : {}),
    ...(row.referenceSnapshot ? { referenceSnapshot: row.referenceSnapshot as ReferenceSnapshot } : {}),
    ...(row.joinAfter === false ? { joinAfter: false } : {}),
    ...(row.framesShowCast === true ? { framesShowCast: true } : {}),
    ...(parseTakeSet(row.takeSet) ? { takeSet: parseTakeSet(row.takeSet)! } : {}),
    ...(parseShotGroup(row.shotGroup) ? { shotGroup: parseShotGroup(row.shotGroup)! } : {}),
    mode: mode as VideoMode,
    prompt,
    model: asString(row.model, "").trim(),
    durationSec,
    aspectRatio: aspect,
    resolution: asString(row.resolution, "model default").trim() || "model default",
    startImageAssetId,
    lastImageAssetId: asNullableString(row.lastImageAssetId),
    seed: typeof row.seed === "number" && Number.isInteger(row.seed) ? row.seed : null,
    cameraPresetId: cameraPhrase(cameraRaw) ? cameraRaw : null,
    stylePresetId: asNullableString(row.stylePresetId),
    ...(isLookPresetId(asNullableString(row.lookPresetId)) ? { lookPresetId: asNullableString(row.lookPresetId)! } : {}),
    ...(row.compile && typeof row.compile === "object" ? { compile: row.compile as import("../harness/compile.js").FrozenCompile } : {}),
    ...(typeof row.specHash === "string" ? { specHash: row.specHash } : {}),
    ...(row.layout ? { layout: parseLayoutRef(row.layout) } : {}),
    ...(typeof row.userText === "string" && row.userText ? { userText: row.userText.slice(0, PROMPT_CEILING) } : {}),
    quality: quality as VideoQuality,
    ...(sequenceClip ? { sequenceClip } : {}),
    shotId: asNullableString(row.shotId),
    projectId: asNullableString(row.projectId),
    thenShotId: asNullableString(row.thenShotId),
    reshoot: asNullableString(row.reshoot),
    generateAudio: row.generateAudio === true,
    motionGuide: parseMotion(row.motionGuide),
    draftSha256: asNullableString(row.draftSha256),
    qaTake: typeof row.qaTake === "number" && Number.isInteger(row.qaTake) && row.qaTake >= 1 ? row.qaTake : null,
    ...(row.shotCut === "hard" || row.shotCut === "continue" ? { shotCut: row.shotCut } : {}),
    references: parseReferenceUses(row.references),
    ...(typeof row.faceNote === "string" && row.faceNote.trim() ? { faceNote: row.faceNote.trim() } : {}),
    ...(typeof row.requestedModel === "string" && row.requestedModel.trim() ? { requestedModel: row.requestedModel.trim() } : {}),
    ...(typeof row.routeReason === "string" && row.routeReason.trim() ? { routeReason: row.routeReason.trim().slice(0, 300) } : {}),
    ...(Array.isArray(row.rejectedFaceModels)
      ? { rejectedFaceModels: row.rejectedFaceModels.filter((id): id is string => typeof id === "string" && Boolean(id.trim())) }
      : {}),
    ...(row.sequence && typeof row.sequence === "object" ? { sequence: parseSequence(row.sequence) } : {}),
    ...(row.hdRun && typeof row.hdRun === "object" ? { hdRun: row.hdRun as HdRun } : {}),
  };
}

export function videoIdempotencyKey(payload: VideoPayload, hash: IncrementalHash, groupId = ""): string {
  const rest: Omit<VideoPayload, "seed"> & { seed?: number | null } = { ...payload };
  delete rest.seed;
  return `video:${hashJson({ payload: rest as unknown as Json, groupId }, hash).slice(0, 32)}`;
}

/**
 * What a take looks like to the user: the payload without per-take bookkeeping.
 * Two takes with the same key were asked for the same thing. The seed counts only when the user set it.
 */
export function videoContentKey(payload: VideoPayload, hash: IncrementalHash, opts: { seedSet: boolean }): string {
  const rest: Partial<VideoPayload> = { ...payload };
  for (const key of ["reshoot", "qaTake", "referenceSnapshot", "faceNote", "routingError", "sequenceClip", "sequence", "hdRun"] as const) delete rest[key];
  // Noted on a job as it is queued, so a finished take has it and the request it is compared with does not.
  delete (rest as Record<string, unknown>)[JOB_START_KEY];
  if (!opts.seedSet) delete rest.seed;
  return `content:${hashJson(rest as unknown as Json, hash).slice(0, 32)}`;
}

function propsOf(schema: OpenApiSchema | null | undefined) {
  return inputProps(schema);
}

/** Map a payload onto the live Input field names. Only keys the schema lists are sent. */
export function buildVideoInput(
  schema: OpenApiSchema | null | undefined,
  payload: VideoPayload,
  urls: { start?: string; last?: string; guide?: string; references?: string[]; slots?: ImageSlot[]; legend?: string; promptCap?: number; splitStyle?: boolean; /** The compiler's added lines as they stand in this prompt (names already swapped for picture labels), most important first. */ droppable?: readonly string[] },
): Json {
  const settings = videoSettingsForModel(payload.model, payload, Boolean(urls.slots?.length || urls.references?.length), schema);
  const props = propsOf(schema);
  const input: { [key: string]: Json } = {};
  if ("prompt" in props) input.prompt = payload.prompt;
  assignSchemaScalar(input, props, "duration", settings.durationSec);
  assignSchemaScalar(input, props, "seconds", settings.durationSec);
  assignVideoResolution(input, schema, payload.model, settings.resolution);
  assignSchemaScalar(input, props, "aspect_ratio" in props ? "aspect_ratio" : "ratio", settings.aspectRatio);
  if (payload.seed !== null) assignSchemaScalar(input, props, "seed", payload.seed);
  const audioKey = nativeAudioKey(schema);
  if (audioKey) assignSchemaScalar(input, props, audioKey, payload.generateAudio);
  const negKey = negativeKey(schema);
  if (negKey && payload.compile?.negative) input[negKey] = payload.compile.negative;
  assignStartImage(input, props, urls.start);
  assignLastImage(input, props, urls.last);
  assignGuideVideo(input, props, urls.guide);
  let slots: ImageSlot[] =
    urls.slots ?? (urls.references ?? []).map((url) => ({ url, role: "identity" as const, strength: 1 }));
  // A reference-to-video model wants at least one reference, and a start frame alone does not count as one (a shot that starts from its picture and
  // carries no cast, such as one whose avatars the picture already shows). The frame goes in as a reference too.
  if (!slots.length && urls.start && payload.shotId && /reference-to-video$/.test(payload.model) && Object.keys(props).some((key) => /^(reference_image_urls|image_urls|reference_images|input_references)$/.test(key))) {
    slots = [{ url: urls.start, role: "scene", strength: 1 }];
  }
  assignIdentityImages(input, props, slots, urls.splitStyle ?? payload.referenceSnapshot?.splitStyle);
  // Only here is the whole prompt known: the lines Riff added go, least important first, before a clip is ever refused.
  bindReferencePrompt(input, schema, slots, urls.promptCap ?? VIDEO_PROMPT_MAX, urls.legend ?? payload.referenceSnapshot?.legend, clipDroppable(String(input.prompt ?? ""), urls.droppable ?? payload.compile?.droppable ?? payload.compile?.added ?? []));
  // Fixed fields the routing policy asks for on this pin, such as turning off provider-side prompt rewriting.
  for (const [field, value] of Object.entries(policySendFor(payload.model) ?? {})) if (field in props) assignSchemaScalar(input, props, field, value);
  if (slots.some((row) => row.role === "identity")) {
    if ("personGeneration" in props) assignSchemaScalar(input, props, "personGeneration", "allow_adult");
    if ("person_generation" in props) assignSchemaScalar(input, props, "person_generation", "allow_adult");
  }
  return constrainVideoInput(payload.model, input, schema) as Json;
}

export function isStartFrameType(value: string): boolean {
  return (START_FRAME_TYPES as readonly string[]).includes(value);
}

/** Map a clip onto the live Upscale Input field names. */
/** The size a finished clip is enlarged to, whatever else its model can make: what the call asks for, holds credit for and is quoted at. */
export const ENLARGED_TO = "1080p";

export function buildUpscaleInput(
  schema: OpenApiSchema | null | undefined,
  opts: { videoUrl: string; targetResolution: string },
): Json {
  const props = propsOf(schema);
  const input: { [key: string]: Json } = {};
  for (const key of ["video", "video_url", "video_path", "media", "image", "image_url"]) {
    if (key in props) {
      input[key] = opts.videoUrl;
      break;
    }
  }
  if ("target_resolution" in props) assignSchemaScalar(input, props, "target_resolution", opts.targetResolution);
  else if ("resolution" in props) assignSchemaScalar(input, props, "resolution", opts.targetResolution);
  else if ("scale" in props) assignSchemaScalar(input, props, "scale", 2);
  else if ("upscale_factor" in props) assignSchemaScalar(input, props, "upscale_factor", 2);
  return input;
}

function parseSequence(raw: unknown): SequenceContext {
  const row = asRecord(raw, "Sequence");
  return { ...(row.scene !== undefined ? { scene: row.scene as SequenceContext["scene"] } : {}), references: parseReferenceUses(row.references), stylePresetId: asNullableString(row.stylePresetId), mood: asString(row.mood, ""), lighting: asString(row.lighting, ""), seedPolicy: row.seedPolicy === "per-shot" ? "per-shot" : "fixed", seed: typeof row.seed === "number" && Number.isInteger(row.seed) ? row.seed : 0 };
}
