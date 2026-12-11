export const RECAST_VIDEO_MODEL = "kwaivgi/kling-v3-omni-video";
import type { ReferenceSnapshot } from "../references/expand.js";
import { invalidInput } from "../errors.js";
import { hashJson, type IncrementalHash } from "../hash.js";
import type { Json } from "../json.js";
import { assignGuideVideo, assignIdentityImages, orderReferenceSlots, referenceLegend, withReferenceLegend } from "../provider/face.js";
import { fitRecastWords, recastAddedLines, recastGuidePrompt } from "./recast-prompt.js";
export {
  RECAST_ALWAYS_LINES,
  RECAST_BINDINGS_LINE,
  RECAST_CONFLICT_RULES,
  RECAST_CONTINUATION_LINE,
  RECAST_DESCRIBE_PROMPT,
  RECAST_OTHER_FORM_LINE,
  RECAST_VOCALS_LINE,
  buildRecastPrompt,
  recastAlwaysText,
  recastCastLock,
  recastCastMapFromSlots,
  recastGuideKind,
  recastGuidePrompt,
  recastHasOtherForm,
  recastModeLine,
  recastSegmentPrompt,
  recastSlicePlace,
  recastUnboundMapText,
  recastUnboundRule,
} from "./recast-prompt.js";
import type { ImageSlot } from "../references/expand.js";
import { assignSchemaScalar, assignVideoResolution, statedPromptMax, inputProps, nativeAudioKey, type JsonSchema, type OpenApiSchema } from "../provider/schema.js";
import type { PredictionUrls } from "../provider/models.js";
import type { ReferenceUse } from "../types.js";
import { assertReferenceCombination, parseReferenceUses } from "../validate.js";

export const RECAST_PROMPT_MAX = 4000;
export const RECAST_JOB_TIMEOUT_MS = 20 * 60_000;
export const RECAST_SOURCE_MAX_BYTES = 200 * 1024 * 1024;
/**
 * The longest video Riff imports. It bounds no model: each edit is checked against its own model and may send a part
 * (`PART_OPS`), and Recast takes the lengths its model states (`recastLengthLimits`) through Trim. It keeps imports, probes and exports quick.
 */
export const VIDEO_IMPORT_MAX_SEC = 80;
export const RECAST_SOURCE_TYPES = ["video/mp4", "video/webm", "video/quicktime"] as const;
export const RECAST_PREPARE_FPS = 24;
export const RECAST_PREPARE_LONG_SIDE = 960;
export const RECAST_PITCH_SEMITONES = 3;
export const RECAST_HOLD_MIN_SEC = 0.25;
export const RECAST_HOLD_MAX_SEC = 0.5;
export const RECAST_PREPARE_CRF = 18;
export const RECAST_GUIDE_AUDIO_BITRATE = "192k";
export const RECAST_BANNED_VIDEO_TOKENS = ["source.mp4", "prepared.mp4", "pieces-source", "original.m4a", "vocals-pitched"] as const;

export function recastHoldPlan(
  sourceSec: number,
  outputSec: number,
  fps = RECAST_PREPARE_FPS,
): { action: "none" } | { action: "hold"; targetFrames: number; holdSec: number } | { action: "fail" } {
  const gap = Math.round((sourceSec - outputSec) * 1_000_000) / 1_000_000;
  if (gap <= RECAST_HOLD_MIN_SEC) return { action: "none" };
  if (gap > RECAST_HOLD_MAX_SEC) return { action: "fail" };
  return { action: "hold", targetFrames: Math.round(sourceSec * fps), holdSec: gap };
}

export function recastGuideFingerprint(parts: Record<string, string | null | undefined>, hash: IncrementalHash): string {
  const rows = Object.entries(parts)
    .filter((entry): entry is [string, string] => Boolean(entry[1]))
    .sort(([a], [b]) => a.localeCompare(b));
  return hashJson(Object.fromEntries(rows) as Json, hash);
}

export type RecastMode = "transfer" | "swap" | "restyle";
export type RecastMotionGuide = "fast" | "advanced" | "advanced-face";
export type RecastQuality = "draft" | "final" | "export";
export type RecastReplaceRole = "character" | "outfit" | "product" | null;
export type RecastAudioExport = "voice" | "full";
export type RecastFixId = "advanced-face" | "pick" | "keep";
export type RecastMaskFix = RecastFixId | null;

export const RECAST_FIX_LABEL: Record<RecastFixId, string> = {
  "advanced-face": "Try Advanced + face",
  pick: "Pick who to replace",
  keep: "Keep it anyway",
};

export type RecastFixPlan =
  | { action: "enqueue"; keepAnyway: true; maskFix: "keep" }
  | { action: "enqueue"; motionGuide: "advanced-face"; maskFix: "advanced-face" }
  | { action: "picker"; mode: "swap" };

/** Map a server-returned fix id to the UI action. Display labels do not match. */
export function recastFixAction(fix: string): RecastFixPlan | null {
  if (fix === "keep") return { action: "enqueue", keepAnyway: true, maskFix: "keep" };
  if (fix === "advanced-face") return { action: "enqueue", motionGuide: "advanced-face", maskFix: "advanced-face" };
  if (fix === "pick") return { action: "picker", mode: "swap" };
  return null;
}

export type RecastPayload = {
  pieceResumeFrom?: string;
  /** Pieces the person chose to keep although they scored under the minimum ("Continue anyway"): the run does not stop on them again. */
  acceptedPieces?: number[];
  seed?: number | null;
  piecePlan?: import("../persons/pieces.js").VideoPieces;
  identityMap?: import("../persons/map.js").IdentityMap;
  routingError?: import("../provider/video-route.js").VideoRouteError;
  referenceSnapshot?: ReferenceSnapshot;
  faceNote?: string | null;
  rejectedFaceModels?: string[];
  faceModel?: { provider: import("../provider/models.js").ProviderKind; id: string; version: string | null };
  mode: RecastMode;
  motionGuide: RecastMotionGuide;
  sourceAssetId: string;
  references: ReferenceUse[];
  prompt: string;
  replaceRole: RecastReplaceRole;
  quality: RecastQuality;
  draftSha256: string | null;
  projectId: string | null;
  audioExport: RecastAudioExport;
  qaTake: number | null;
  durationSec: number;
  resolution: string;
  keepAnyway: boolean;
  maskFix: RecastMaskFix;
};

export type RecastFailFrame = {
  timecode: string;
  thumbSha256: string | null;
  thumbAssetId?: string | null;
};

export type RecastQualityHold = {
  kind: "identity_mismatch" | "identity_uncertain" | "identity_duplicate" | "appearance" | "partial";
  message: string;
  hint: string;
  pieceIndex: number | null;
  durationSec: number | null;
  checkerVersion: number;
  /** The person kept this piece although it scored under the minimum. Said on the take; never hidden by a later step. */
  accepted?: true;
};

export type RecastResult = {
  referenceSnapshot?: ReferenceSnapshot;
  draftSha256: string | null;
  finalSha256: string | null;
  preparedSha256: string | null;
  guideSha256: string | null;
  guideFingerprint: string | null;
  originalAudioSha256: string | null;
  vocalsSha256: string | null;
  generationId: string | null;
  assetId: string | null;
  resolution: string | null;
  needsYou: boolean;
  failFrame: RecastFailFrame | null;
  fixes: RecastFixId[];
  prompt: string;
  qualityHold?: RecastQualityHold | null;
  qualityWarnings?: RecastQualityHold[];
};

export type RecastCheckpoint = {
  videoModel?: import("../router/role.js").RolePick;
  callId?: string | null;
  predictionId?: string;
  predictionRole?: string;
  urls?: PredictionUrls | null;
  requestId?: string | null;
  charged?: boolean;
  originalAudioSha256?: string | null;
  vocalsSha256?: string | null;
  preparedSha256?: string | null;
  depthSha256?: string | null;
  maskSha256?: string | null;
  landmarksSha256?: string | null;
  compositeSha256?: string | null;
  meshSha256?: string | null;
  guideSha256?: string | null;
  guideFingerprint?: string | null;
  checkPassed?: boolean;
  faceNote?: string | null;
  faceModel?: string | import("../router/role.js").RolePick;
  faceProvider?: string;
  draftSha256?: string | null;
  stages?: Array<{
    name: string;
    state: string;
    attempt: number;
    artifacts: string[];
    reason: string | null;
  }>;
};

const MODES: readonly RecastMode[] = ["transfer", "swap", "restyle"];
const GUIDES: readonly RecastMotionGuide[] = ["fast", "advanced", "advanced-face"];
const QUALITIES: readonly RecastQuality[] = ["draft", "final", "export"];
const REPLACE: readonly Exclude<RecastReplaceRole, null>[] = ["character", "outfit", "product"];
const AUDIO: readonly RecastAudioExport[] = ["voice", "full"];
const FIXES: readonly RecastFixId[] = ["advanced-face", "pick", "keep"];

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput(`${label} is not valid.`, "Send a JSON object.");
  return raw as Record<string, unknown>;
}

function asString(raw: unknown, fallback = ""): string {
  return typeof raw === "string" ? raw : fallback;
}

function asNullableString(raw: unknown): string | null {
  return typeof raw === "string" && raw.trim() ? raw.trim() : null;
}

export function emptyRecastPayload(): RecastPayload {
  return {
    mode: "transfer",
    motionGuide: "fast",
    sourceAssetId: "",
    references: [],
    prompt: "",
    replaceRole: null,
    quality: "draft",
    draftSha256: null,
    projectId: null,
    audioExport: "voice",
    qaTake: null,
    durationSec: 4,
    resolution: "model default",
    keepAnyway: false,
    maskFix: null,
  };
}

export function assertRecastPayload(raw: unknown): RecastPayload {
  const row = asRecord(raw, "The job payload");
  assertReferenceCombination(parseReferenceUses(row.references), { style: row.stylePresetId || row.stylePackId || row.mode === "restyle", start: row.startImageAssetId });
  const mode = asString(row.mode, "transfer");
  if (!MODES.includes(mode as RecastMode)) throw invalidInput("That mode is not valid.", "Pick Transfer, Swap, or Restyle.");
  const motionGuide = asString(row.motionGuide, "fast");
  if (!GUIDES.includes(motionGuide as RecastMotionGuide)) {
    throw invalidInput("That motion guide is not valid.", "Pick Fast, Advanced, or Advanced + face.");
  }
  const sourceAssetId = asString(row.sourceAssetId).trim();
  if (!sourceAssetId) throw invalidInput("Add a source clip.", "");
  const prompt = asString(row.prompt, "").trim();
  if (prompt.length > RECAST_PROMPT_MAX) throw invalidInput("The prompt is too long.", "Shorten it and try again.");
  const quality = asString(row.quality, "draft");
  if (!QUALITIES.includes(quality as RecastQuality)) throw invalidInput("That quality is not valid.", "Use draft, HD, or export.");
  const replaceRaw = asNullableString(row.replaceRole);
  if (replaceRaw && !REPLACE.includes(replaceRaw as Exclude<RecastReplaceRole, null>)) {
    throw invalidInput("That replace target is not valid.", "Pick the character, the outfit, or the product.");
  }
  const audioExport = asString(row.audioExport, "voice");
  if (!AUDIO.includes(audioExport as RecastAudioExport)) {
    throw invalidInput("That audio mix is not valid.", "Pick original voice only or full original audio.");
  }
  const maskFixRaw = asNullableString(row.maskFix);
  if (maskFixRaw && !FIXES.includes(maskFixRaw as Exclude<RecastMaskFix, null>)) {
    throw invalidInput("That fix is not valid.", "Pick a listed fix.");
  }
  if (mode === "swap" && !replaceRaw) {
    throw invalidInput("Pick who to replace.", "Choose the character, the outfit, or the product.");
  }
  if ((mode === "transfer" || mode === "restyle") && parseReferenceUses(row.references).length === 0 && quality === "draft") {
    throw invalidInput("Add a reference or an avatar.", "");
  }
  const durationSec = typeof row.durationSec === "number" && Number.isFinite(row.durationSec) ? row.durationSec : 4;
  // Each model's own length is checked where the take is made (`recastLengthLimits`); no clip Riff holds is longer than this.
  if (durationSec > VIDEO_IMPORT_MAX_SEC) throw invalidInput(`Videos are limited to ${VIDEO_IMPORT_MAX_SEC} seconds.`, "Trim the clip or choose a shorter output.");
  return {
    ...emptyRecastPayload(),
    ...(typeof row.pieceResumeFrom === "string" ? { pieceResumeFrom: row.pieceResumeFrom } : {}),
    ...(Array.isArray(row.acceptedPieces) ? { acceptedPieces: (row.acceptedPieces as unknown[]).filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n >= 0).slice(0, 64) } : {}),
    ...(typeof row.seed === "number" && Number.isInteger(row.seed) ? { seed: row.seed } : {}),
    ...(row.piecePlan ? { piecePlan: row.piecePlan as import("../persons/pieces.js").VideoPieces } : {}),
    ...(row.identityMap ? { identityMap: row.identityMap as import("../persons/map.js").IdentityMap } : {}),
    ...(row.faceModel ? { faceModel: row.faceModel as import("../router/role.js").RolePick } : {}),
    ...(row.routingError ? { routingError: row.routingError as import("../provider/video-route.js").VideoRouteError } : {}),
    ...(row.referenceSnapshot ? { referenceSnapshot: row.referenceSnapshot as ReferenceSnapshot } : {}),
    ...(row.faceModel && typeof row.faceModel === "object" ? { faceModel: row.faceModel as RecastPayload["faceModel"] } : {}),
    ...(typeof row.faceNote === "string" ? { faceNote: row.faceNote } : {}),
    rejectedFaceModels: Array.isArray(row.rejectedFaceModels) ? [...new Set(row.rejectedFaceModels.filter((id): id is string => typeof id === "string" && Boolean(id.trim())).map(id => id.trim()))] : [],
    mode: mode as RecastMode,
    motionGuide: motionGuide as RecastMotionGuide,
    sourceAssetId,
    prompt,
    replaceRole: (replaceRaw as RecastReplaceRole) ?? null,
    quality: quality as RecastQuality,
    draftSha256: asNullableString(row.draftSha256),
    projectId: asNullableString(row.projectId),
    audioExport: audioExport as RecastAudioExport,
    qaTake: typeof row.qaTake === "number" && Number.isInteger(row.qaTake) && row.qaTake >= 1 ? row.qaTake : null,
    durationSec: durationSec > 0 ? durationSec : 4,
    resolution: asString(row.resolution, "model default").trim() || "model default",
    keepAnyway: row.keepAnyway === true,
    maskFix: (maskFixRaw as RecastMaskFix) ?? null,
    references: parseReferenceUses(row.references).map((use) => (use.role === "identity" ? { ...use, strength: 1 } : use)),
  };
}

export function recastIdempotencyKey(payload: RecastPayload, hash: IncrementalHash): string {
  const key = {
    faceModel: payload.faceModel ?? null,
    rejectedFaceModels: payload.rejectedFaceModels ?? [],
    sourceAssetId: payload.sourceAssetId,
    mode: payload.mode,
    motionGuide: payload.motionGuide,
    quality: payload.quality,
    prompt: payload.prompt,
    references: payload.references,
    replaceRole: payload.replaceRole,
    draftSha256: payload.draftSha256,
    audioExport: payload.audioExport,
    maskFix: payload.maskFix,
    keepAnyway: payload.keepAnyway,
  };
  return `recast:${hashJson(key as unknown as Json, hash).slice(0, 32)}`;
}

export function isRecastSourceType(value: string): boolean {
  return (RECAST_SOURCE_TYPES as readonly string[]).includes(value);
}

export type RecastGuideKind = "depth" | "depth-mesh" | "mesh";

function walkStrings(value: unknown, out: string[]): void {
  if (typeof value === "string") {
    out.push(value);
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) walkStrings(item, out);
    return;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value as Record<string, unknown>)) walkStrings(item, out);
  }
}

/** Video-model Recast requests may not mention the source or prepared clip, or a separate vocal file. */
export function assertRecastVideoRequest(input: Record<string, unknown>, extra: readonly string[] = []): void {
  const tokens = [...RECAST_BANNED_VIDEO_TOKENS, ...extra.filter(Boolean)];
  const found: string[] = [];
  walkStrings(input, found);
  const hit = found.find((value) => tokens.some((token) => value.includes(token)));
  if (hit) throw invalidInput("The video model must not receive the source clip.", "Reshoot.");
  for (const key of ["audio_url", "audio", "input_audio", "audio_file", "vocals", "reference_audio_urls"]) {
    if (key === "audio" && typeof input.audio === "boolean") continue;
    if (input[key] !== undefined && input[key] !== false && input[key] !== null) {
      throw invalidInput("The video model must not receive a separate audio input.", "Reshoot.");
    }
  }
}

function listedDurations(prop: unknown): number[] {
  const items = (prop as { enum?: unknown[] } | undefined)?.enum ?? [];
  const out: number[] = [];
  for (const item of items) {
    const n = typeof item === "number" ? item : typeof item === "string" ? Number(item) : Number.NaN;
    if (Number.isFinite(n) && n > 0) out.push(n);
  }
  return out;
}

function nearestDurationSec(sec: number, prop: unknown): number {
  const listed = listedDurations(prop);
  if (!listed.length) return Math.max(1, Math.round(sec));
  return listed.reduce((best, n) => (Math.abs(n - sec) < Math.abs(best - sec) ? n : best));
}

function nearestAspect(width: number | undefined, height: number | undefined, listed: unknown[]): string | null {
  if (!listed.length) return null;
  const ratio = width && height ? width / height : 16 / 9;
  let best: { item: string; score: number } | null = null;
  for (const item of listed) {
    if (typeof item !== "string" || !item.includes(":")) continue;
    const [w, h] = item.split(":").map(Number);
    if (!w || !h) continue;
    const score = Math.abs(w / h - ratio);
    if (!best || score < best.score) best = { item, score };
  }
  return best?.item ?? null;
}

/** Pick 16:9, 9:16, or 1:1 from the source or guide frame. */
export function recastAspectFromSize(width?: number | null, height?: number | null, listed: readonly unknown[] = ["16:9", "9:16", "1:1"]): string {
  return nearestAspect(width ?? undefined, height ?? undefined, [...listed]) ?? "16:9";
}

/** Keep the prepared guide's short side at the model's minimum without upscaling. */
export function recastPrepareLongSide(width?: number | null, height?: number | null, minShortSide?: number | null): number {
  const srcMin = Math.min(width ?? 0, height ?? 0);
  const srcMax = Math.max(width ?? 0, height ?? 0);
  if (!srcMin || !srcMax) return RECAST_PREPARE_LONG_SIDE;
  const need = minShortSide && minShortSide > 0 ? minShortSide : 0;
  if (!need) return RECAST_PREPARE_LONG_SIDE;
  const longForMin = Math.ceil(srcMax * (need / srcMin));
  return Math.max(RECAST_PREPARE_LONG_SIDE, longForMin);
}

/** Map Recast media onto the live Input field names. The video slot is the guide. Source and extra audio are never sent. */
export function buildRecastVideoInput(
  schema: OpenApiSchema | null | undefined,
  opts: {
    prompt: string;
    modelId?: string;
    resolution: string;
    durationSec: number;
    sourceUrl?: string;
    guideUrl?: string;
    audioUrl?: string;
    slots?: ImageSlot[];
    legend?: string;
    splitStyle?: boolean;
    motionGuide?: RecastMotionGuide;
    aspectRatio?: string;
    width?: number;
    height?: number;
    videoIdentity?: boolean;
    banned?: readonly string[];
    mode?: RecastMode;
    replaceRole?: RecastReplaceRole;
    castMap?: string;
    unboundMap?: string;
    thisSlice?: string;
    /** Each cast member's saved look words, as they were added after the direction: Riff's addition, left out before the direction is ever refused. */
    lookLines?: readonly string[];
    /** The person wrote no direction, so the scene words are Riff's own description of the clip. */
    sceneIsRiffs?: boolean;
    isContinuation?: boolean;
    /** The model does the replacement itself (`RecastModel.direct`): the clip, one photo per person and plain words go; no guide words. */
    direct?: boolean;
  },
): Json {
  const props = inputProps(schema);
  const input: { [key: string]: Json } = {};
  const slots = opts.slots ?? [];
  if (opts.direct) return buildDirectRecastInput(schema, props, opts);
  if ("prompt" in props) input.prompt = recastRequestWords(schema, { ...opts, legend: "" });
  const duration = nearestDurationSec(opts.durationSec, props.duration ?? props.seconds);
  assignSchemaScalar(input, props, "duration", duration);
  assignSchemaScalar(input, props, "seconds", duration);
  assignVideoResolution(input, schema, opts.modelId ?? "", opts.resolution);
  const aspect = opts.aspectRatio ?? nearestAspect(opts.width, opts.height, (props.aspect_ratio as { enum?: unknown[] } | undefined)?.enum ?? []);
  if (aspect) assignSchemaScalar(input, props, "aspect_ratio", aspect);
  assignGuideVideo(input, props, opts.guideUrl);
  if (opts.guideUrl && props.video_reference_type) assignSchemaScalar(input, props, "video_reference_type", "base");
  const audioFlag = nativeAudioKey(schema);
  if (audioFlag) assignSchemaScalar(input, props, audioFlag, false);
  else if ("audio" in props && (props.audio as { type?: string })?.type === "boolean") input.audio = false;
  if (slots.length) {
    if (!("character_orientation" in props)) assignIdentityImages(input, props, slots, opts.splitStyle);
    applyRecastMotionFields(input, props, slots, opts.resolution);
    if (!("prompt" in input)) throw invalidInput("This model cannot describe reference roles.", "Pick a model with a prompt in Settings.");
    input.prompt = recastRequestWords(schema, opts);
  } else {
    applyRecastMotionFields(input, props, slots, opts.resolution);
  }
  // The direction was held to the room Riff's lines leave before the take started (`recastRoom`). This is the last resort for
  // a who-is-who that grew after the take's masks were made: see `fitRecastWords`.
  const limit = recastPromptLimit(schema, slots.length > 0);
  if (typeof input.prompt === "string" && limit !== null) input.prompt = fitRecastWords(input.prompt, limit, recastAddedLines({ prompt: input.prompt, thisSlice: opts.thisSlice, unboundMap: opts.unboundMap, lookLines: opts.lookLines, sceneIsRiffs: opts.sceneIsRiffs }));
  assertRecastVideoRequest(input, opts.banned);
  return input;
}

/**
 * The limit a Recast request's words are held to: the model's own, listed or stated in words (Kling Omni says "Max
 * 2500 characters" in its prompt field and lists no number; Recast read only listed numbers and sent it up to 4,000). Riff's
 * own figure only when the model gives none and pictures are named in the words.
 */
export function recastPromptLimit(schema: OpenApiSchema | null | undefined, hasPictures = true): number | null {
  return statedPromptMax(schema) ?? (hasPictures ? RECAST_PROMPT_MAX : null);
}

/**
 * Every word of a guided Recast request, before any limit: the words passed in (the direction or scene, the mode line, the
 * lines always sent, the timing line), then the guide lines with who is who, then the picture legend. Built with no
 * direction, it is exactly what Riff adds, which is how the room for a direction is found (`recastRoom`).
 */
export function recastRequestWords(schema: OpenApiSchema | null | undefined, opts: Parameters<typeof buildRecastVideoInput>[1]): string {
  const slots = opts.slots ?? [];
  const appendix = recastGuidePrompt({ modelId: opts.modelId, schema, slots, motionGuide: opts.motionGuide ?? "fast", videoIdentity: opts.videoIdentity, mode: opts.mode, replaceRole: opts.replaceRole, castMap: opts.castMap, unboundMap: opts.unboundMap, thisSlice: opts.thisSlice, isContinuation: opts.isContinuation });
  const words = opts.prompt.includes(appendix) ? opts.prompt : [opts.prompt.trim(), appendix].filter(Boolean).join("\n\n");
  if (!slots.length) return words;
  return withReferenceLegend(words, opts.legend ?? referenceLegend(schema, orderReferenceSlots(slots)), Number.MAX_SAFE_INTEGER);
}

/**
 * A one-step recast request: the clip in the model's clip field, one photo for each person in the order they stand from left
 * to right (the order such a model matches photos to people by default), the size, and plain words: the person's own
 * direction, then who becomes whom and where each is, shot by shot. Nothing about a guide, because none is sent. The words
 * are cut to the model's own limit when its schema states one; the person's direction is never cut.
 */
function buildDirectRecastInput(schema: OpenApiSchema | null | undefined, props: Record<string, JsonSchema>, opts: Parameters<typeof buildRecastVideoInput>[1]): Json {
  const input: { [key: string]: Json } = {};
  if (!assignGuideVideo(input, props, opts.guideUrl)) throw invalidInput("This model does not take a clip.", "Choose another Recast model in Settings.");
  const place = (slot: ImageSlot) => { const m = /(\d+)% from the left/.exec(slot.character ?? ""); return m ? Number(m[1]) : 1000; };
  const people = new Map<string, ImageSlot>();
  for (const slot of (opts.slots ?? []).filter((row) => row.role === "identity")) { const who = slot.characterSource ?? slot.url; if (!people.has(who)) people.set(who, slot); }
  const photos = [...people.values()].sort((a, b) => place(a) - place(b));
  const field = ["reference_image_urls", "reference_images", "image_urls", "images"].find((name) => props[name]?.type === "array");
  if (!field) throw invalidInput("This model does not take a photo for each person.", "Choose another Recast model in Settings.");
  if (!photos.length) throw invalidInput("Add a photo for each person to replace.", "Add cast to this Recast.");
  input[field] = photos.map((slot) => slot.url);
  assignVideoResolution(input, schema, opts.modelId ?? "", opts.resolution);
  const name = (slot: ImageSlot) => (slot.character ?? "").split(",")[0]!.trim();
  const who = photos.map((slot, i) => `Photo ${i + 1} is ${name(slot) || `person ${i + 1}`}`).join("; ");
  const words = [opts.prompt.trim(), `${who}.`, opts.thisSlice?.trim() ? `Who is where: ${opts.thisSlice.trim()}` : "", "Replace only these people; everyone else stays exactly as in the clip."].filter(Boolean);
  const max = typeof props.prompt?.maxLength === "number" ? props.prompt.maxLength : null;
  while (max !== null && words.length > 1 && words.join("\n").length > max) words.pop();
  if ("prompt" in props) input.prompt = words.join("\n");
  assertRecastVideoRequest(input, opts.banned);
  return input;
}

/** Motion-control schemas take one appearance still plus one motion clip. A second still is the one facial element. */
function applyRecastMotionFields(
  input: { [key: string]: Json },
  props: Record<string, JsonSchema>,
  slots: ImageSlot[],
  resolution: string,
): void {
  // Recast puts the source's own sound back itself (a voice stem or the whole track, as chosen), so the model is asked for
  // picture only: its "keep the source's sound" switch, by either name, is off, and no sound is ever sent to it.
  if ("keep_original_sound" in props) assignSchemaScalar(input, props, "keep_original_sound", false);
  if ("keep_audio" in props) assignSchemaScalar(input, props, "keep_audio", false);
  if (!("character_orientation" in props)) return;
  const identity = slots.filter((row) => row.role === "identity");
  const subjects = new Set(identity.map((slot) => slot.characterSource ?? slot.url));
  if (subjects.size > 1 || identity.length > ("elements" in props ? 2 : 1)) {
    throw invalidInput("This motion model accepts one appearance subject.", "Choose a model that accepts every cast still in Settings.");
  }
  const first = identity[0]?.url;
  const second = identity[1]?.url;
  if (first) {
    if ("image_url" in props) input.image_url = first;
    else if ("image" in props) input.image = first;
  }
  if ("elements" in props) {
    if (second) input.elements = [{ frontal_image_url: second, reference_image_urls: [second] }];
    else delete input.elements;
  }
  assignSchemaScalar(input, props, "character_orientation", "video");
  if ("mode" in props && input.mode === undefined) {
    assignSchemaScalar(input, props, "mode", resolution === "1080p" || resolution === "4k" ? "pro" : "std");
    if (input.mode === undefined) assignSchemaScalar(input, props, "mode", "standard");
  }
}
