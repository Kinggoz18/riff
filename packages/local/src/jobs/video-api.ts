import { onPickProvider, reachablePick } from "../settings/pick-provider.js";
import { SameInputsError } from "./same-inputs.js";
import { saveSceneMoves } from "../blocking/moves-store.js";
import { productCheck, projectInputs, attachProjectCast, pictureStandsForCast } from "./project-inputs.js";
import { enqueuePieceRedo } from "./piece-redo.js";
import { plannedPiecesFrom, pieceTimeoutMultiplier, queuedIdentityPayload } from "../person-track/freeze.js";
import { reviewVideoInputs } from "./input-review.js";
import { contextScope } from "./project-inputs.js";
import { faceRecoveryForJob } from "./face-recovery.js";
import { probeUpload } from "./intake.js";
import { noRoomHint, styleCamera,
  isLookPresetId,
  overrideRoleValue,
  effectiveOverride,
  parseModelOverride,
  withModelOverride,
  assertReferenceCombination,
  assertRosterAllows,
  videoReferenceRoom,
  sendsFramesAlone,
  framesShowCast,
  fitReferenceSlots,
  orderReferenceSlots,
  referenceLegend,
  applyLook,
  compileShot,
  extractDialogue,
  freezeCompile,
  parseShotSpec,
  specHash,
  specFromForm,
  makeLayoutRef,
  describeStandIns,
  describeTimeline,
  describeBeats,
  layoutCast,
  startingSceneForShot,
  assertVideoPayload,
  cameraCap,
  cameraPhrase,
  playbookFor,
  COMPILE_LEGEND_RESERVE,
  hideCastNames,
  referenceHandles,
  shotPromptRoom,
  emptyVideoPayload,
  fitPrompt,
  fitDurationToModel,
  CLIP_PICTURE_RULES,
  takeRuleLines,
  shortModelName,
  stepInputProblem,
  GENERATE_PROMPT_MAX,
  VIDEO_PROMPT_MAX,
  hasVeoReferenceImages,
  invalidInput,
  iso,
  isRiffError,
  isStartFrameType,
  loadRoleModel,
  modelIdKey,
  newId,
  wouldExceed,
  parseReferenceUses,
  pickResolutions,
  picksForTier,
  prefixLooks,
  START_FRAME_MAX_BYTES,
  systemClock,
  videoContentKey,
  videoIdempotencyKey,
  videoRoleForQuality,
  videoSettingsForModel,
  type Clock,
  type HashFactory,
  type LayoutRef,
  type Job,
  type JobQueue,
  type ReferenceUse,
  type CatalogModel,
  type ImageSlot,
  type Repository,
  type Storage,
  type VideoMode,
  type VideoPayload,
  type VideoQuality,
  type VideoResult,
  FALLBACK_MAX_SEC,
} from "@riff/core";
import { hasOthers, hasSomebody, parseSceneSpec, parseWorld as parseProjectWorld, photorealWithStyle, shotCraft, styleInAction, withCastBodies, type BodySource } from "@riff/core";
import { matchingReferenceSnapshot, resolveStylePhrase, resolveStylePresetId } from "./style-api.js";
import { clientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { ModelRoles, SettingsStore } from "../settings/settings-store.js";
import type { GateStore } from "../ledger/gates.js";
import type { Ledger } from "../ledger/reservations.js";
import type { AgentLog } from "../ledger/agent-log.js";
import { loadRoutingPolicy } from "../settings/routing-policy.js";
import { readRatesCache } from "../usage/rates-cache.js";
import { planAutoRoute, type AutoRoute } from "./route-auto.js";
import { logShadowRoute, routerHelpersFrom, routerInputFor } from "./route-shadow.js";
import { freezeReferenceUses } from "./library-api.js";

async function avatarLooks(_repository: Repository, _uses: ReferenceUse[]): Promise<string[]> {
  return [];
}

export async function lastImageForShot(opts: {
  repository: Repository;
  shotId: string | null | undefined;
}): Promise<string | null> {
  if (!opts.shotId) return null;
  const shot = await opts.repository.getShot(opts.shotId);
  if (shot?.endImageAssetId) return shot.endImageAssetId;
  if (!shot?.latestGenerationId) return null;
  const gen = await opts.repository.getGeneration(shot.latestGenerationId);
  if (!gen) return null;
  const params = gen.params as { useAs?: unknown; mode?: unknown; lastAssetId?: unknown; lastImageAssetId?: unknown };
  if (typeof params.lastImageAssetId === "string" && params.lastImageAssetId) return params.lastImageAssetId;
  if (gen.kind === "image" && (params.useAs === "last" || params.mode === "last")) {
    if (typeof params.lastAssetId === "string" && params.lastAssetId) return params.lastAssetId;
    return gen.outputAssetId;
  }
  return null;
}


/**
 * Room the reference legend will take on this model: the legend for the pictures that will go (fitted to the model, names
 * hidden), so the compile leaves exactly that much free. Never less than the old fixed reserve.
 */
/** Each avatar's cover picture as an identity picture, within `room`, skipping any already sent. */
export async function avatarFaceUses(repository: Repository, ownerId: string, avatarIds: readonly string[], sent: readonly ReferenceUse[], room: number): Promise<ReferenceUse[]> {
  const out: ReferenceUse[] = [];
  for (const id of [...new Set(avatarIds)]) {
    if (out.length >= room) break;
    const avatar = await repository.getAvatar(id);
    const cover = avatar?.ownerId === ownerId ? [...avatar.views].sort((a, b) => a.position - b.position)[0]?.assetId : undefined;
    if (!cover || sent.some((use) => use.source.id === cover) || out.some((use) => use.source.id === cover)) continue;
    out.push({ source: { type: "asset", id: cover }, role: "identity", strength: 1, character: avatar!.name });
  }
  return out;
}

/**
 * What a clip's prompt gains after the compiler has fitted it: the picture legend, and the growth of the words themselves
 * when each cast name is swapped for its picture's label (`words`). A shot that names three people twenty times grows by a
 * few hundred characters in that swap; left out of the reserve, the compiler filled room the prompt did not have.
 */
export function legendReserve(model: CatalogModel, modelId: string, uses: readonly ReferenceUse[], withClip: boolean, words = ""): number {
  const slots: ImageSlot[] = uses.map((use, i) => ({ url: `ref-${i}`, role: use.role, strength: use.strength, ...(use.character ? { character: use.character } : {}), ...(use.characterSource ? { characterSource: use.characterSource } : {}) }));
  const ordered = orderReferenceSlots(slots);
  const sent = fitReferenceSlots(ordered, videoReferenceRoom(model, withClip)).map(i => ordered[i]!);
  const names = uses.flatMap((use) => (use.role !== "object" && use.character?.trim() ? [use.character.trim()] : []));
  const swapped = words && names.length ? hideCastNames(words, referenceHandles(model.schema, sent, model.description, undefined, modelId), names) : words;
  const growth = Math.max(0, swapped.length - words.length);
  if (!sent.length) return COMPILE_LEGEND_RESERVE + growth;
  return Math.max(COMPILE_LEGEND_RESERVE, referenceLegend(model.schema, sent, model.description, undefined, modelId, true).length + 2) + growth;
}

export type EnqueueVideoBody = {
  /** A run of Planner shots drawn as this one clip with cuts. */
  shotGroup?: VideoPayload["shotGroup"];
  /** This job only: a model other than the Settings pick. HD and reshoot of it reuse the pick. */
  modelOverride?: unknown;
  reviewKey?: string;
  strictOutput?: boolean;
  sequenceClip?: VideoPayload["sequenceClip"];
  shotCut?: "hard" | "continue";
  mode?: string;
  prompt?: string;
  durationSec?: number;
  aspectRatio?: string;
  resolution?: string;
  startImageAssetId?: string | null;
  lastImageAssetId?: string | null;
  groupId?: string;
  quality?: string;
  draftJobId?: string;
  draftSha256?: string;
  reshoot?: string | null;
  retry?: boolean;
  /** Which take of its run this is, where the shot before it was made again for its check: retakes are counted along a run. */
  qaTake?: number | null;
  rejectedFaceModels?: string[];
  motionGuide?: VideoPayload["motionGuide"];
  cameraPresetId?: string | null;
  stylePresetId?: string | null;
  lookPresetId?: string | null;
  /** A shot spec (shot type, camera, sound, avoid). Only what the person set. */
  spec?: unknown;
  /** Looks up project memory for the compile without tying the take to the project. */
  memoryProjectId?: string | null;
  /** Create: tie this take to the open project, so it gets the project's place, pinned cast and rules for what it leaves open. */
  useProject?: boolean;
  /** Send the user's words with no Riff additions. Camera, look and style still apply. */
  sendAsWritten?: boolean;
  /** The project or shot asks for photoreal. */
  photoreal?: boolean;
  references?: VideoPayload["references"];
  generateAudio?: boolean;
  projectId?: string | null;
  shotId?: string | null;
  thenShotId?: string | null;
  joinAfter?: boolean;
  chainKey?: string;
  /** Avatars a clip starting from a frame leaves out. Their face pictures go beside the frame when the model takes both. */
  faceAnchors?: string[];
  seed?: number | null;
  /** Make a new take even when an identical one exists. */
  newTake?: boolean;
  /** HD only: re-render on the final model, or upscale the approved draft. Default follows the draft's size. */
  hdMode?: "rerender" | "upscale-draft";
  /** Block the shot: a 3D layout clip sets camera, positions and timing. The scene is given, or made from `spec` (or the form) when left out. */
  layout?: { sceneSpec?: unknown; presetId?: string | null; shortSide?: number };
};

/** The scene for a blocked shot: the one given, else a starting scene made from the shot's own settings. */
export function layoutRefFromBody(body: EnqueueVideoBody, hash: HashFactory, inherited?: LayoutRef, sizeRange?: readonly [number, number] | null, cast: ReadonlyArray<BodySource & { id: string }> = []): LayoutRef | null {
  if (!body.layout) return null;
  const presetId = body.layout.presetId ?? body.cameraPresetId ?? null;
  const aspect = (body.aspectRatio as never) ?? "16:9";
  const shotSpec = body.spec ? parseShotSpec(body.spec, { durationSec: body.durationSec, aspect }) : null;
  // The scene given, else the one saved on the shot, else a starting scene made from the shot's own settings.
  const scene = body.layout.sceneSpec !== undefined
    ? body.layout.sceneSpec
    : shotSpec?.scene ?? startingSceneForShot(shotSpec ?? specFromForm({ prompt: String(body.prompt ?? ""), durationSec: body.durationSec, aspect, cameraPresetId: presetId }));
  // A model that lists a size range for its guide video gets a clip inside it.
  const wanted = body.layout.shortSide ?? 540;
  const shortSide = sizeRange ? Math.min(sizeRange[1], Math.max(wanted, sizeRange[0])) : wanted;
  // A cast member's stand-in has the body their avatar calls for (a robot's height, four legs, a plain block), not the human figure by default.
  const parsedScene = cast.length ? parseSceneSpec(scene) : null;
  const made = makeLayoutRef((parsedScene?.ok ? withCastBodies(parsedScene.spec, cast) : scene) as never, hash(), { presetId, shortSide });
  // The same scene on the same renderer is the same clip: a reshoot keeps it instead of drawing again.
  return inherited && inherited.specHash === made.specHash && inherited.rendererVersion === made.rendererVersion && inherited.shortSide === made.shortSide ? { ...made, assetId: inherited.assetId } : made;
}

function parseMode(raw: string | undefined): VideoMode {
  if (raw === "image" || raw === "style") return raw;
  return "text";
}

function filledRoles(settings: SettingsStore): ModelRoles {
  const roles = settings.getModelRoles();
  if (roles.videoPreview && roles.videoFinal) return roles;
  const extras = Object.fromEntries(Object.entries(roles).filter(([, v]) => v)) as Partial<ModelRoles>;
  return { ...picksForTier("medium"), ...extras };
}

function rejectedIdsOf(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((id): id is string => typeof id === "string" && Boolean(id.trim())).map((id) => modelIdKey(id));
}

const UPSCALE_FROM_HEIGHT = 720;
const HD_TARGET_HEIGHT = 1080;

/**
 * Finish the approved draft by upscaling it, or re-render it on the final model.
 * A draft of 720 to 1079 lines defaults to the upscale (about a fifth of the price, and it is the clip that was approved);
 * a smaller draft is soft after a 2.25x upscale, so it defaults to a re-render. An explicit choice is honoured or refused with a reason.
 */
export async function chooseHdMode(opts: {
  requested?: string;
  draftAssetId: string;
  chunked: boolean;
  repository: Repository;
  roles: ModelRoles;
  secrets: SecretBox;
  /** A photoreal take whose final model cannot make native 1080p is finished by restoration, not a re-render that would redraw faces. */
  photoreal?: boolean;
  finalNative1080?: boolean;
}): Promise<"rerender" | "upscale-draft"> {
  const asked = opts.requested === "upscale-draft" || opts.requested === "rerender" ? opts.requested : null;
  if (asked === "rerender") return "rerender";
  // A size label counts the short side ("720p" is 1280x720 or 720x1280), so a portrait draft is measured the same way.
  const draft = await opts.repository.getAsset(opts.draftAssetId);
  const height = draft?.width && draft.height ? Math.min(draft.width, draft.height) : draft?.height ?? null;
  const fallback = (message: string, hint: string): "rerender" => {
    if (asked) throw invalidInput(message, hint);
    return "rerender";
  };
  const restore = !asked && opts.photoreal === true && opts.finalNative1080 === false && height !== null;
  if (!asked && !restore && (height === null || height < UPSCALE_FROM_HEIGHT)) return "rerender";
  if (height !== null && height >= HD_TARGET_HEIGHT) return fallback("This draft is already at this size.", "Re-render in HD, or use the draft as it is.");
  if (opts.chunked) return fallback("This draft was made in pieces and cannot be finished by upscaling.", "Re-render in HD.");
  let upscale: ReturnType<typeof clientForRole>;
  try {
    upscale = clientForRole({ roles: opts.roles, role: "upscale", getKey: (kind) => opts.secrets.getText(kind) });
  } catch {
    return fallback("Finishing this take needs the upscale model's key.", "Add the key in Settings, or re-render in HD.");
  }
  // The upscale model's own clip limits (length, size, dimensions) against this draft: one it does not take is re-rendered
  // instead, or refused when upscaling was asked for by name, before anything is queued.
  let stuck: string | null = null;
  try {
    stuck = draft?.durationSec ? stepInputProblem(await loadRoleModel(upscale.client, upscale.pick), { clip: { durationSec: draft.durationSec, bytes: draft.bytes, width: draft.width, height: draft.height } }) : null;
  } catch { stuck = null; }
  if (stuck) return fallback(`${shortModelName(upscale.pick.id)} ${stuck}.`, "Re-render in HD, or choose another upscale model in Settings.");
  return "upscale-draft";
}

async function findIdenticalTake(opts: { ownerId: string; payload: VideoPayload; seedSet: boolean; queue: JobQueue; repository: Repository; hash: HashFactory }): Promise<Job<VideoPayload> | null> {
  const want = videoContentKey(opts.payload, opts.hash(), { seedSet: opts.seedSet });
  const page = await opts.queue.list({ ownerId: opts.ownerId, kind: ["video"], status: ["succeeded"] }, { limit: 200 });
  for (const job of page.items as Job<VideoPayload>[]) {
    const prior = job.payload;
    if (prior.quality !== "draft" || prior.reshoot || prior.sequenceClip || prior.shotId) continue;
    if (videoContentKey(prior, opts.hash(), { seedSet: opts.seedSet }) !== want) continue;
    const assetId = (job.result as VideoResult | null)?.assetId;
    if (!assetId || !(await opts.repository.getAsset(assetId))) continue;
    return job;
  }
  return null;
}

/** A Planner shot keeps its planned length and is made at one its model takes; a layout sets its own length. */
const fitsLength = (payload: { shotId?: string | null; layout?: unknown }) => Boolean(payload.shotId) && !payload.layout;

export async function enqueueVideoJob(opts: {
  storage?: Storage;
  dataDir?: string;
  referenceSnapshot?: import("@riff/core").ReferenceSnapshot;
  ownerId: string;
  body: EnqueueVideoBody;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  gates: GateStore;
  ledger?: Ledger;
  /** When set, the router's would-be choice is logged for the job. */
  log?: AgentLog;
  /** Internal: the router has already chosen the models for this call. */
  autoRouted?: AutoRoute;
  hash: HashFactory;
  clock?: Clock;
  sequence?: import("@riff/core").SequenceContext;
  hdRun?: import("@riff/core").HdRun;
  continuationStartAssetId?: string;
  beforeEnqueue?: (payload: VideoPayload, review: Awaited<ReturnType<typeof reviewVideoInputs>>) => Promise<void>;
}): Promise<Job<VideoPayload>> {
  const clock = opts.clock ?? systemClock;
  const groupId = typeof opts.body.groupId === "string" ? opts.body.groupId.trim() : "";
  if (!groupId || groupId.length > 80) throw invalidInput("The session is not valid.", "Reload the page.");
  const redoSourceId = opts.body.reshoot ?? (opts.body.chainKey?.startsWith("resume:") ? opts.body.chainKey.slice(7) : undefined);
  if (redoSourceId && !opts.body.rejectedFaceModels?.length) {
    const generation = await opts.repository.getGeneration(redoSourceId);
    const prior = await opts.queue.get(generation?.jobId ?? redoSourceId);
    if (prior?.kind === "video") { const resumed = await enqueuePieceRedo({ prior, ownerId: opts.ownerId, queue: opts.queue, groupId, gates: opts.gates }); if (resumed) return resumed as Job<VideoPayload>; }
  }
  const quality: VideoQuality = opts.body.quality === "final" ? "final" : "draft";
  // The film's style pack, for the route: a drawn style's cast pictures are not real faces. The take's own pick wins, else its project's.
  const routeProject = "stylePresetId" in opts.body || !(opts.body.projectId ?? opts.body.memoryProjectId) ? null : await opts.repository.getProject((opts.body.projectId ?? opts.body.memoryProjectId)!);
  const routeStyle = "stylePresetId" in opts.body ? (typeof opts.body.stylePresetId === "string" ? opts.body.stylePresetId : null) : routeProject && routeProject.ownerId === opts.ownerId ? parseProjectWorld(routeProject.world).memory?.look.stylePackId ?? null : null;
  // A blocked shot has its own route: only models that take a guide video. A pick the person made stands; no key or no model stops here, before any spend.
  // Remakes, scoped renders and retries take it too: without it they fell to the Settings model, which ignores the layout.
  if (quality === "draft" && opts.body.layout && !opts.autoRouted && opts.body.modelOverride === undefined) {
    const wanted = layoutRefFromBody(opts.body, opts.hash)!;
    const planned = await planAutoRoute({ body: { ...opts.body, stylePresetId: routeStyle, layoutClip: { durationSec: wanted.sceneSpec.durationSec, cuts: wanted.sceneSpec.cuts } }, roles: filledRoles(opts.settings), secrets: opts.secrets, dataDir: opts.dataDir });
    if (!planned || !("decision" in planned)) throw invalidInput("No available model takes a layout clip for this shot.", "Add a key for a model that takes a guide video, or turn blocking off.");
    // A layout model that refused these faces is not asked again, and no model outside the layout routes is tried instead.
    if (rejectedIdsOf(opts.body.rejectedFaceModels).includes(modelIdKey(planned.override.id))) {
      throw invalidInput("The layout model refused the faces in this shot.", "Change the cast pictures, or turn blocking off for this shot.");
    }
    const sized = typeof opts.body.resolution === "string" && opts.body.resolution ? {} : planned.resolution ? { resolution: planned.resolution } : {};
    return await enqueueVideoJob({ ...opts, autoRouted: planned, body: { ...opts.body, modelOverride: planned.override, ...sized } });
  }
  let autoFallbackNote: string | null = null;
  // A planned shot is routed every time it is made: its route is said on the shot, and is what it is priced on. Any other take
  // that is tried again stays on the model it was asked for.
  if (
    quality === "draft" && !opts.autoRouted && opts.settings.getRoutingMode() === "auto" && opts.body.modelOverride === undefined &&
    !opts.body.reshoot && !(opts.body.retry && !opts.body.shotId) && !opts.body.chainKey && !opts.body.rejectedFaceModels?.length
  ) {
    const planned = await planAutoRoute({ body: { ...opts.body, stylePresetId: routeStyle }, roles: filledRoles(opts.settings), secrets: opts.secrets, dataDir: opts.dataDir });
    const auto = planned && "decision" in planned ? planned : null;
    if (planned && "fallbackNote" in planned) {
      autoFallbackNote = planned.fallbackNote;
      opts.log?.append({ jobId: null, projectId: typeof opts.body.projectId === "string" ? opts.body.projectId : null, actor: "runner", action: "router_fallback", detail: { reason: planned.fallbackNote } });
    }
    if (auto) {
      try {
        const sized = typeof opts.body.resolution === "string" && opts.body.resolution ? {} : auto.resolution ? { resolution: auto.resolution } : {};
        return await enqueueVideoJob({ ...opts, autoRouted: auto, body: { ...opts.body, modelOverride: auto.override, ...sized } });
      } catch (error) {
        // A pick the live model cannot take is not the user's fault: keep today's behavior for this job.
        if (!isRiffError(error) || !["invalid_input", "unsupported", "not_found"].includes(error.code)) throw error;
        opts.log?.append({ jobId: null, projectId: typeof opts.body.projectId === "string" ? opts.body.projectId : null, actor: "runner", action: "router_fallback", detail: { rule: auto.decision.rule, pick: `${auto.override.provider}:${auto.override.id}`, reason: error.message } });
      }
    }
  }
  const settingsRoles = filledRoles(opts.settings);
  const role = videoRoleForQuality(quality === "final" ? "final" : "draft");
  const inheritFrom = quality === "final" ? opts.body.draftJobId : opts.body.reshoot;
  const inheritJob = inheritFrom ? await opts.queue.get((await opts.repository.getGeneration(inheritFrom))?.jobId ?? inheritFrom) : null;
  const inheritedPayload = inheritJob?.ownerId === opts.ownerId && inheritJob.kind === "video" ? (inheritJob.payload as VideoPayload) : null;
  // A routed draft finishes on the model the router froze for it, not on whatever Settings say today.
  const inheritedRouted = inheritedPayload?.routed;
  const requestedOverride = reachablePick(opts.settings, role,
    parseModelOverride(opts.body.modelOverride) ??
    (quality === "final" && inheritedRouted ? parseModelOverride(inheritedRouted.final) : inheritedPayload ? parseModelOverride(inheritedPayload.modelOverride) : null));
  // A model on the service's other provider takes the whole job there: its price, its checks and what follows it.
  const moved = onPickProvider(opts, role, requestedOverride);
  if (moved) return await enqueueVideoJob(moved);
  // Where both are offered a pick is kept even when it is that provider's own default: HD and a reshoot follow it there.
  const modelOverride = requestedOverride && opts.settings.offersBoth() ? requestedOverride : effectiveOverride(settingsRoles, role, requestedOverride);
  const roles = withModelOverride(settingsRoles, role, modelOverride);
  // Where a service chooses the models, only its roster's run: a pick it never listed, or has since turned off, is refused.
  assertRosterAllows(opts.settings.getModelRoster(), role, roles[role]);
  const resolved = clientForRole({
    roles,
    role,
    getKey: (kind) => opts.secrets.getText(kind),
  });
  const client = resolved.client;
  let pick = resolved.pick;
  let model = await loadRoleModel(client, pick);
  const rejectedFaceModels = rejectedIdsOf(opts.body.rejectedFaceModels);
  let faceNote: string | null = null;
  let preRouteReason: string | null = null;
  const requestedModel = pick.version ? `${pick.id}:${pick.version}` : pick.id;
  let picks = pickResolutions(model.caps);
  let resolution =
    quality === "final"
      ? picks.finalResolution
      : typeof opts.body.resolution === "string" && opts.body.resolution
        ? opts.body.resolution
        : picks.draftResolution;

  let payload: VideoPayload;
  let retrySourceId: string | null = null;
  let draftSha256: string | null = typeof opts.body.draftSha256 === "string" ? opts.body.draftSha256 : null;
  if (quality === "final") {
    const draftId = typeof opts.body.draftJobId === "string" ? opts.body.draftJobId : "";
    if (!draftId) throw invalidInput("Make it HD is bound to the draft.", "Run a draft first.");
    const draft = await opts.queue.get(draftId);
    if (draft?.ownerId === opts.ownerId && draft.kind === "edit") throw invalidInput("An improved take keeps its own size.", "Upscale it in the Editor, or make HD of the take it came from.");
    if (!draft || draft.ownerId !== opts.ownerId || draft.kind !== "video") {
      throw invalidInput("That draft was not found.", "Run a new draft, then try HD again.");
    }
    const result = draft.result as VideoResult | null;
    if (draft.status !== "succeeded" || !result?.artifactSha256) {
      throw invalidInput("That draft is not ready.", "Wait for the draft, then try HD again.");
    }
    if (draftSha256 && draftSha256 !== result.artifactSha256) {
      throw invalidInput("This draft changed. Run a new draft, then try HD again.", "");
    }
    draftSha256 = result.artifactSha256;
    const frozen = assertVideoPayload(draft.payload);
    picks = pickResolutions(model.caps);
    resolution = inheritedRouted?.final.resolution ?? picks.finalResolution;
    const planned = plannedPiecesFrom(frozen, draft.checkpoint);
    const hdMode = await chooseHdMode({ requested: opts.body.hdMode, draftAssetId: result.assetId, chunked: Boolean(planned.piecePlan), repository: opts.repository, roles, secrets: opts.secrets, photoreal: frozen.compile?.look?.photoreal ?? opts.body.photoreal === true, finalNative1080: picks.finalResolution === "1080p" });
    if (hdMode === "upscale-draft") resolution = "1080p";
    payload = assertVideoPayload({
      ...frozen,
      hdMode,
      ...(frozen.sequenceClip ? { sequenceClip: { id: frozen.sequenceClip.id, generationId: result.generationId } } : {}),
      referenceSnapshot: result.referenceSnapshot ?? frozen.referenceSnapshot,
      ...(frozen.layout ? { layout: { ...frozen.layout, assetId: frozen.layout.assetId ?? (draft.checkpoint as { layoutAssetId?: string } | null)?.layoutAssetId ?? null } } : {}),
      quality: "final",
      modelOverride: modelOverride ?? undefined,
      faceModel: undefined,
      routingError: undefined,
      pieceResumeFrom: undefined,
      piecePlan: planned.piecePlan,
      identityMap: planned.identityMap,
      seed: frozen.seed ?? planned.seed,
      resolution,
      model: pick.version ? `${pick.id}:${pick.version}` : pick.id,
      draftSha256,
      thenShotId: "thenShotId" in opts.body ? opts.body.thenShotId ?? null : frozen.thenShotId,
      ...(opts.hdRun ? { hdRun: opts.hdRun } : {}),
      ...(opts.continuationStartAssetId ? { startImageAssetId: opts.continuationStartAssetId, mode: "image" } : {}),
      reshoot: null,
      qaTake: null,
      ...(faceNote ? { faceNote } : {}),
      requestedModel,
      ...(rejectedFaceModels.length ? { rejectedFaceModels } : {}),
    });
  } else {
    const sourceGen = opts.body.reshoot ? await opts.repository.getGeneration(opts.body.reshoot) : null;
    const source = opts.body.reshoot ? await opts.queue.get(sourceGen?.jobId ?? opts.body.reshoot) : null;
    retrySourceId = source && source.ownerId === opts.ownerId ? source.id : null;
    if (source?.ownerId === opts.ownerId && source.error?.code === "likeness_rejected" && rejectedFaceModels.length && opts.storage) {
      const recovery = await faceRecoveryForJob({ job: source, roles, roster: opts.settings.getModelRoster(), getKey: kind => opts.secrets.getText(kind), repository: opts.repository, storage: opts.storage });
      if (!recovery) throw invalidInput("No different face model is available.", "Edit the inputs.");
      pick = recovery.pick;
      model = await loadRoleModel(client, pick);
      rejectedFaceModels.push(...recovery.rejectedIds);
      faceNote = recovery.note;
    }
    const inheritedCandidate =
      opts.referenceSnapshot ??
      (source && source.ownerId === opts.ownerId
        ? ((source.result as VideoResult | null)?.referenceSnapshot ??
            (source.payload as VideoPayload).referenceSnapshot)
        : undefined);
    const typed = typeof opts.body.prompt === "string" ? opts.body.prompt.trim() : "";
    if (!typed) throw invalidInput("Describe the shot first.", "");
    // Route first, then compose: a Planner shot's model is settled by what it sends (a start frame, pictures, real faces) before
    // its words, length and pictures are fitted, so they are fitted to the model the clip is really made on. The review after
    // composing still has the last word.
    // Whether the clip's first or last frame shows everyone in it, so a model that takes no pictures of people can make it. A
    // planned shot knows who is in its opening; any other take is shown by the picture the person started it from.
    const plannedShot = typeof opts.body.shotId === "string" ? await opts.repository.getShot(opts.body.shotId) : null;
    const castInFrames = !opts.body.layout && (plannedShot
      ? framesShowCast(plannedShot.spec?.subjects, typeof opts.body.lastImageAssetId === "string" || Boolean(await lastImageForShot({ repository: opts.repository, shotId: plannedShot.id })))
      : pictureStandsForCast({ startImageAssetId: opts.body.startImageAssetId, references: parseReferenceUses(opts.body.references ?? []), selectedIds: parseShotSpec(opts.body.spec ?? {}).subjects.flatMap((subject) => subject.castId ? [subject.castId] : []) }));
    if (opts.body.shotId && !opts.body.layout && !inheritedPayload && !faceNote && opts.storage) {
      try {
        const early = await reviewVideoInputs({ fitLength: true, inspectMedia: false, input: { quality: "draft", stylePresetId: routeStyle, ...(castInFrames ? { framesShowCast: true } : {}), references: parseReferenceUses(opts.body.references ?? []), startImageAssetId: typeof opts.body.startImageAssetId === "string" ? opts.body.startImageAssetId : null, lastImageAssetId: typeof opts.body.lastImageAssetId === "string" ? opts.body.lastImageAssetId : null, rejectedFaceModels },
          roles, repository: opts.repository, storage: opts.storage, dataDir: opts.dataDir ?? "", ownerId: opts.ownerId, getKey: kind => opts.secrets.getText(kind), roster: opts.settings.getModelRoster() });
        if (early.model !== pick.id) {
          pick = { provider: early.provider, id: early.model, version: early.version ?? null };
          model = await loadRoleModel(client, pick);
          preRouteReason = early.routeReason ?? null;
          faceNote = early.faceNote ?? faceNote;
        }
      } catch (error) {
        // No model takes these inputs: the review after composing says so on the job, as before.
        if (!isRiffError(error) || !["invalid_input", "unsupported", "not_found"].includes(error.code)) throw error;
      }
    }
    // A blocked take freezes its scene. Its clip carries the camera, framing, length and aspect, so those come from the scene.
    const inheritedLayout = inheritedPayload?.layout ? { ...inheritedPayload.layout, assetId: inheritedPayload.layout.assetId ?? (inheritJob?.checkpoint as { layoutAssetId?: string } | null)?.layoutAssetId ?? null } : undefined;
    // A new layout draws people the way its scene says (the Stand-ins picker), else the way the model's playbook says; a frozen
    // one keeps its own.
    const layoutProject = opts.body.layout && (opts.body.projectId ?? opts.body.memoryProjectId) ? await opts.repository.getProject((opts.body.projectId ?? opts.body.memoryProjectId)!) : null;
    const layoutCastList = layoutProject && layoutProject.ownerId === opts.ownerId ? parseProjectWorld(layoutProject.world).memory?.cast ?? [] : [];
    const fresh = layoutRefFromBody(opts.body, opts.hash, inheritedLayout, model.caps.sourceClip.pxRange, layoutCastList);
    const standIn = fresh && !inheritedLayout ? fresh.sceneSpec.standIn ?? playbookFor(pick.id).standIn : "figure";
    const layout = fresh && standIn !== "figure" && !fresh.standIn ? { ...fresh, standIn } : fresh ?? (opts.body.layout === undefined ? inheritedLayout ?? null : null);
    // A blocked shot that already has a picture: on a route that takes pictures beside the layout clip, the picture goes with it
    // as a scene reference, inside the model's picture room; the clip still sets the camera and the motion. Elsewhere a layout
    // and a start frame still cannot go together.
    const layoutPicture = layout && typeof opts.body.startImageAssetId === "string" && opts.body.startImageAssetId && !opts.body.lastImageAssetId && !opts.body.motionGuide?.clipAssetId && videoReferenceRoom(model, true) > 0 ? opts.body.startImageAssetId : null;
    if (layout && !layoutPicture && (opts.body.startImageAssetId || opts.body.lastImageAssetId || opts.body.motionGuide?.clipAssetId)) throw invalidInput("A layout can't be combined with a start frame, an end frame or a motion clip yet.", "Remove it, or turn blocking off.");
    // A Planner shot may be a whole scripted scene. It is shortened to the model-sized room the planner and the screen use, leaving
    // room for what Riff adds; the shot keeps its full text.
    const promptCap = cameraCap(model.caps.promptMax, opts.body.shotId ? VIDEO_PROMPT_MAX : GENERATE_PROMPT_MAX);
    const shotRoom = shotPromptRoom(model.caps.promptMax, pick.id);
    const prompt = opts.body.shotId && typed.length > shotRoom ? fitPrompt(typed, shotRoom) : typed;
    if (prompt.length > promptCap) throw invalidInput("The prompt is too long.", `This model takes ${promptCap} characters. Shorten it and try again.`);
    const wanted =
      typeof opts.body.durationSec === "number" && opts.body.durationSec > 0
        ? opts.body.durationSec
        : model.caps.output.min ?? model.caps.output.durations[0] ?? 4;
    // A Planner shot keeps the length it was planned with, but the clip is made at one the model takes: a 2 s shot on a model that
    // starts at 4 s is made at 4 s, and the Editor trims it. Create keeps asking for exactly what was typed.
    const durationSec = layout ? layout.sceneSpec.durationSec : opts.body.shotId ? fitDurationToModel(wanted, model.caps.output) : wanted;
    const startImageAssetId = !layoutPicture && typeof opts.body.startImageAssetId === "string" ? opts.body.startImageAssetId : null;
    if (opts.body.mode === "image" && !startImageAssetId && !layoutPicture) throw invalidInput("Add a start frame, or switch to text.", "");
    if (startImageAssetId) {
      const asset = await opts.repository.getAsset(startImageAssetId);
      if (!asset) throw invalidInput("The start frame was not found.", "Upload it again.");
    }
    const motionGuide = opts.body.motionGuide ?? null;
    if (motionGuide?.clipAssetId) {
      const clip = await opts.repository.getAsset(motionGuide.clipAssetId);
      if (!clip || clip.kind !== "video") throw invalidInput("The motion clip was not found.", "Upload it again.");
    }
    const shotId = typeof opts.body.shotId === "string" ? opts.body.shotId : null;
    let lastImageAssetId = typeof opts.body.lastImageAssetId === "string" ? opts.body.lastImageAssetId : null;
    // An end picture is never sent beside a layout clip: the clip sets where everyone ends.
    if (!lastImageAssetId && !layout) lastImageAssetId = await lastImageForShot({ repository: opts.repository, shotId });
    if (lastImageAssetId) {
      const asset = await opts.repository.getAsset(lastImageAssetId);
      if (!asset) throw invalidInput("The last frame was not found.", "Upload it again.");
    }
    const cameraRaw = typeof opts.body.cameraPresetId === "string" ? opts.body.cameraPresetId : null;
    // With a layout clip the move is in the picture, so no camera phrase is added to the words.
    const cameraAsked = !layout && cameraPhrase(cameraRaw) ? cameraRaw : null;
    // What this take is to its project: a plan's shot, a take tied to it on purpose, or a take on its own.
    const scope = contextScope(opts.body);
    const projectData = !inheritedPayload ? await projectInputs({ scope, repository: opts.repository, ownerId: opts.ownerId, projectId: opts.body.projectId ?? opts.body.memoryProjectId, text: typed, references: [...parseReferenceUses(opts.body.references ?? []), ...(layoutPicture ? [{ source: { type: "asset" as const, id: layoutPicture }, role: "scene" as const, strength: 1 }] : [])] }) : { memory: null, references: parseReferenceUses(opts.body.references ?? inheritedPayload.references) };
    const styleRaw = "stylePresetId" in opts.body ? (typeof opts.body.stylePresetId === "string" ? opts.body.stylePresetId : null) : projectData.memory?.look.stylePackId ?? null;
    const stylePresetId = await resolveStylePresetId({ id: styleRaw, repository: opts.repository });
    // A film of flat artwork is not sent a move through depth: the nearest flat move goes in its place.
    const cameraPresetId = styleCamera(stylePresetId ?? styleRaw, cameraAsked);
    if (opts.body.mode === "style" && !stylePresetId) throw invalidInput("Choose a style pack on Look.", "");
    const stylePhraseText = await resolveStylePhrase({ id: stylePresetId, repository: opts.repository });
    // The film's style decides what each step adds: a drawn style takes no lens or film-stock look.
    // A shot cut between angles is told how its kind of film moves in this style.
    const told = parseShotSpec(opts.body.spec ?? {}), empty = !told.subjects.length && Boolean(told.angles?.length) && !told.angles!.some((angle) => hasSomebody(angle, []));
    const words = String(opts.body.prompt ?? "");
    const style = styleInAction(stylePresetId, shotCraft(told), words, empty, hasOthers(words, told.subjects.map((subject) => subject.label), told.sound?.dialogue));
    const lookId = !style.lensLooks ? null : "lookPresetId" in opts.body ? (isLookPresetId(opts.body.lookPresetId) ? opts.body.lookPresetId! : null) : (inheritedPayload?.lookPresetId ?? projectData.memory?.look.lookPresetId ?? null);
    const cap = promptCap;
    const oneOff = await freezeReferenceUses({ repository: opts.repository, uses: projectData.references, cap: Number.MAX_SAFE_INTEGER });
    const framesAlone = sendsFramesAlone(model, { ...(startImageAssetId ? { startUrl: startImageAssetId } : {}), ...(castInFrames ? { framesShowCast: true } : {}), ...(motionGuide?.clipAssetId ? { guideUrl: motionGuide.clipAssetId } : {}) });
    const castRoom = framesAlone ? Number.MAX_SAFE_INTEGER : videoReferenceRoom(model, Boolean(layout));
    const castInputs = attachProjectCast(projectData.memory, typed, oneOff, castRoom, parseShotSpec(opts.body.spec ?? {}).subjects.flatMap(subject => subject.castId ? [subject.castId] : []), scope !== "own");
    if (castInputs.blocked) throw invalidInput(castInputs.blocked, noRoomHint(castRoom, Boolean(startImageAssetId)));
    // A clip that starts from a frame leaves its avatars out (the frame carries their look), so over a run of continue shots the
    // faces drift a little each time. When the model takes reference pictures beside its start frame, each avatar's own face
    // picture goes too, as a plain picture, so every link in the run is checked against the same face.
    const faceUses = startImageAssetId && model.caps.imageIn && (model.caps.referenceImageMax ?? 0) > 0
      ? await avatarFaceUses(opts.repository, opts.ownerId, opts.body.faceAnchors ?? [], castInputs.references, (model.caps.referenceImageMax ?? 0) - castInputs.references.length)
      : [];
    const rawUses = [...castInputs.references, ...faceUses];
    assertReferenceCombination(rawUses, { style: opts.body.stylePresetId || opts.body.mode === "style", start: startImageAssetId });
    const inheritedRejected =
      source && source.ownerId === opts.ownerId
        ? rejectedIdsOf((source.payload as { rejectedFaceModels?: unknown }).rejectedFaceModels)
        : [];
    picks = pickResolutions(model.caps);
    if (!(typeof opts.body.resolution === "string" && opts.body.resolution)) resolution = picks.draftResolution;
    // What Riff adds to the words. A frozen take (HD, reshoot of a take) keeps its saved result and never compiles again.
    const looksPrefixed = prefixLooks(await avatarLooks(opts.repository, rawUses), prompt);
    const withoutAdditions = applyLook(looksPrefixed, cameraPresetId, stylePhraseText, cap, lookId);
    let compiled: ReturnType<typeof freezeCompile> | undefined = inheritedPayload?.compile;
    let specHashValue: string | undefined = inheritedPayload?.specHash;
    let compiledText = looksPrefixed;
    if (!inheritedPayload) {
      const spec = parseShotSpec(opts.body.spec ?? {}, { durationSec, aspect: (opts.body.aspectRatio as never) ?? "16:9" });
      // Quoted lines in a Planner shot's words become dialogue. A model with sound gets them in the prompt; one without sends them to the Voice track.
      if (opts.body.shotId && !spec.sound?.dialogue?.length) {
        const lines = extractDialogue(typed);
        if (lines.length) spec.sound = { ...spec.sound, dialogue: lines.map(row => ({ who: row.who || "Speaker", line: row.line })) };
      }

      const lookPrefix = looksPrefixed.slice(0, Math.max(0, looksPrefixed.length - prompt.trim().length)).trim();
      const clipRules = !opts.body.shotId && !layout && !opts.sequence && rawUses.length > 0 ? takeRuleLines({ words: typed, full: 0, backs: [], object: rawUses.some((use) => use.role === "object"), identity: rawUses.some((use) => use.role === "identity"), still: false, attached: true }) : [];
      const result = compileShot({
        userText: prompt,
        prefix: lookPrefix,
        // Frames alone carry the cast, so no one is left out for want of a picture field.
        refCap: framesAlone ? null : model.caps.referenceImageMax,
        spec,
        modelId: pick.id,
        features: { negativeField: model.caps.negativeField, audioField: model.caps.nativeAudio || model.caps.alwaysAudio },
        memory: projectData.memory,
        scope,
        // A clip made in Create with pictures attached holds to the same rules about things as a still: several pictures are
        // what a model blends. A clip from words alone is left as written; a Planner shot starts from a picture held to them.
        rules: clipRules,
        // A take that sets its own look gets none of the project's look notes.
        projectLook: scope === "project" || !("stylePresetId" in opts.body || "lookPresetId" in opts.body || opts.body.photoreal !== undefined),
        named: rawUses.flatMap(use => use.character ? [use.character] : []),
        hasStartFrame: Boolean(startImageAssetId),
        hasObjectPicture: rawUses.some(use => use.role === "object"),
        hasLayoutGuide: Boolean(layout),
        ...(layout ? { layoutSubjects: describeStandIns({ ...layout.sceneSpec, notes: "" }), layoutTimeline: describeTimeline(layout.sceneSpec, { beats: false }), layoutBeats: describeBeats(layout.sceneSpec), layoutNotes: layout.sceneSpec.notes, layoutCast: layoutCast(layout.sceneSpec), styled: !!stylePresetId && stylePresetId !== "realistic" } : {}),
        photoreal: photorealWithStyle(opts.body.photoreal ?? projectData.memory?.look.photoreal, stylePresetId),
        styleWords: stylePhraseText ?? undefined,
        style,
        sendAsWritten: opts.body.sendAsWritten === true,
        audioOn: opts.body.generateAudio === true || model.caps.alwaysAudio,
        room: Math.max(0, cap - withoutAdditions.length - legendReserve(model, pick.id, await freezeReferenceUses({ repository: opts.repository, uses: rawUses, cap: Number.MAX_SAFE_INTEGER }), Boolean(layout), withoutAdditions)),
      });
      if (result.blocked) throw invalidInput(result.blocked, "Remove a pinned person, or choose a model that takes more pictures.");
      // Every new take freezes what the critic checks it against, so adherence and realism are always scored.
      compiled = freezeCompile(result, { spec, rules: [...(scope !== "own" ? projectData.memory?.rules ?? [] : []).filter((r) => r.pin === "always").map((r) => r.text), ...(layout ? ["Do not show grey stand-in shapes or clay material"] : []),
        // The clip is checked for what its picture rules ask: the same questions a still is asked, as rules the critic scores.
        ...(clipRules.length && opts.body.sendAsWritten !== true ? CLIP_PICTURE_RULES : [])], realism: true, ...productCheck(rawUses, projectData.memory) });
      compiled.look = { stylePackId: stylePresetId, lookPresetId: lookId, photoreal: photorealWithStyle(opts.body.photoreal ?? projectData.memory?.look.photoreal, stylePresetId), notes: projectData.memory?.look.notes ?? "" };
      specHashValue = specHash(spec, opts.hash());
      compiledText = result.prompt;
    }
    const sent = compiledText === looksPrefixed ? withoutAdditions : applyLook(compiledText, cameraPresetId, stylePhraseText, cap, lookId);
    const references = await freezeReferenceUses({
      repository: opts.repository,
      uses: rawUses,
      cap: Number.MAX_SAFE_INTEGER,
    });
    const inherited = await matchingReferenceSnapshot({ snapshot: inheritedCandidate, references, stylePresetId, ownerId: opts.ownerId, repository: opts.repository });
    const seed =
      typeof opts.body.seed === "number" && Number.isInteger(opts.body.seed) && opts.body.seed >= 0
        ? opts.body.seed
        : Math.abs(clock.now()) % 2_147_483_647;
    payload = assertVideoPayload({
      ...emptyVideoPayload(),
      ...(opts.body.sequenceClip ? { sequenceClip: opts.body.sequenceClip } : {}),
      mode: parseMode(layoutPicture ? "text" : opts.body.mode),
      prompt: sent,
      ...(compiled ? { compile: compiled } : {}),
      ...(specHashValue ? { specHash: specHashValue } : {}),
      ...(!inheritedPayload ? { userText: typed } : inheritedPayload.userText ? { userText: inheritedPayload.userText } : {}),
      ...(inherited ? { referenceSnapshot: inherited } : {}),
      model: pick.version ? `${pick.id}:${pick.version}` : pick.id,
      durationSec,
      aspectRatio: layout ? layout.sceneSpec.aspect : opts.body.aspectRatio ?? "16:9",
      ...(layout ? { layout } : {}),
      resolution,
      startImageAssetId,
      lastImageAssetId,
      seed,
      cameraPresetId,
      stylePresetId,
      ...(lookId ? { lookPresetId: lookId } : {}),
      quality,
      reshoot: opts.body.retry ? newId("job", clock) : opts.body.reshoot === undefined ? null : opts.body.reshoot,
      motionGuide,
      // A model that always makes sound made this clip with sound, whatever was asked: the cut then uses it and lays no second voice.
      generateAudio: opts.body.generateAudio === true || model.caps.alwaysAudio,
      ...(castInFrames ? { framesShowCast: true } : {}),
      draftSha256: null,
      references,
      projectId: typeof opts.body.projectId === "string" ? opts.body.projectId : null,
      shotId,
      ...(opts.body.joinAfter === false || inheritedPayload?.joinAfter === false ? { joinAfter: false } : {}),
      ...(opts.body.shotGroup ?? inheritedPayload?.shotGroup ? { shotGroup: opts.body.shotGroup ?? inheritedPayload!.shotGroup! } : {}),
      thenShotId: typeof opts.body.thenShotId === "string" ? opts.body.thenShotId : null,
      qaTake: opts.body.qaTake ?? null,
      ...(opts.body.shotCut ? { shotCut: opts.body.shotCut } : {}),
      ...(opts.sequence ? { sequence: { ...opts.sequence, references } } : {}),
      ...(faceNote || opts.autoRouted || autoFallbackNote ? { faceNote: faceNote ?? opts.autoRouted?.note ?? autoFallbackNote ?? undefined } : {}),
      requestedModel,
      ...(modelOverride ? { modelOverride } : {}),
      ...(opts.autoRouted ? { routed: opts.autoRouted.frozen } : inheritedRouted ? { routed: inheritedRouted } : {}),
      ...([...inheritedRejected, ...rejectedFaceModels].length
        ? { rejectedFaceModels: [...new Set([...inheritedRejected, ...rejectedFaceModels])] }
        : {}),
    });
  }
  for (const id of [payload.motionGuide?.clipAssetId]) {
    if (!id || !opts.repository) continue;
    const asset = await opts.repository.getAsset(id);
    // The model's own clip window decides; Riff's 30 s only when it publishes none.
    const window = model.caps.sourceClip.max ?? model.caps.sourceClip.totalMax ?? FALLBACK_MAX_SEC;
    if (asset?.ownerId === opts.ownerId && (asset.durationSec ?? 0) > window) throw invalidInput(`This model takes motion clips up to ${window} seconds.`, "Trim the clip before generating.");
  }
  try {
    // A Planner shot is routed by its inputs first and its length fitted to the routed model after (the Editor trims the clip).
    const review = await reviewVideoInputs({ strictOutput: opts.body.strictOutput === true, allowSplit: false, fitLength: fitsLength(payload), input: payload, roles, repository: opts.repository, storage: opts.storage!, dataDir: opts.dataDir ?? "", ownerId: opts.ownerId, getKey: kind => opts.secrets.getText(kind), roster: opts.settings.getModelRoster() });
    payload = assertVideoPayload({ ...payload, durationSec: review.durationSec, resolution: review.resolution, aspectRatio: review.aspectRatio,
      model: review.model, faceModel: { provider: review.provider, id: review.model, version: review.version }, routingError: undefined, faceNote: review.faceNote ?? payload.faceNote, ...(review.routeReason ?? preRouteReason ? { routeReason: review.routeReason ?? preRouteReason } : {}) });
    if (model.id !== review.model) model = await loadRoleModel(client, payload.faceModel!);
    // Sound follows the model the clip is really made on: asked for, or always made by it.
    if (quality === "draft") payload = assertVideoPayload({ ...payload, generateAudio: opts.body.generateAudio === true || model.caps.alwaysAudio });
    payload = assertVideoPayload({ ...payload, ...videoSettingsForModel(payload.model, payload, hasVeoReferenceImages(payload), model.schema), durationSec: review.durationSec });
    // The clip sets the length and the picture shape; the review may only check them.
    if (payload.layout) payload = assertVideoPayload({ ...payload, durationSec: payload.layout.sceneSpec.durationSec, aspectRatio: payload.layout.sceneSpec.aspect });
    await opts.beforeEnqueue?.(payload, review);
  } catch (error) {
    if (!isRiffError(error) || !["invalid_input", "unsupported"].includes(error.code)) throw error;
    payload = assertVideoPayload({ ...payload, faceModel: { ...pick }, routingError: { message: error.message, hint: error.hint } });
  }
  if (!opts.body.newTake && !opts.body.reshoot && !opts.body.retry && !opts.body.chainKey && !opts.sequence && !opts.hdRun && quality === "draft" && !payload.shotId && !payload.sequenceClip) {
    const same = await findIdenticalTake({ ownerId: opts.ownerId, payload, seedSet: typeof opts.body.seed === "number", queue: opts.queue, repository: opts.repository, hash: opts.hash });
    if (same) throw new SameInputsError(same);
  }
  if (opts.body.retry && opts.ledger && retrySourceId) {
    await opts.ledger.reserve({
      jobId: retrySourceId,
      projectId: payload.projectId,
      kind: "retry",
      caps: opts.settings.getBudget(),
    });
  }
  if (quality === "draft" && payload.sequenceClip) {
    const sequence = payload.projectId ? await opts.repository.getSequence(opts.ownerId, payload.projectId) : null;
    const clip = sequence?.clips.find(clip => clip.id === payload.sequenceClip!.id);
    if (!clip || clip.generationId !== payload.sequenceClip.generationId) throw invalidInput("This take changed.", "Reload the edit before reshooting.");
  }
  // Several drafts of a Planner shot at once (Settings, Quality). Only where no next shot continues from this one, since a
  // continue shot starts from the kept take's last frame; never on a reshoot, a retry or an edit take.
  const takes = quality === "draft" && payload.shotId && !payload.thenShotId && !payload.sequenceClip && !opts.body.reshoot && !opts.body.retry && !opts.hdRun && !payload.takeSet && !payload.shotGroup
    ? opts.settings.getQa().draftTakes : 1;
  if (takes > 1) {
    // The whole set fits the project's call cap, or none of it is made.
    const caps = opts.settings.getBudget();
    const projectUsed = opts.ledger && payload.projectId ? await opts.ledger.openCount({ projectId: payload.projectId, kind: "call" }) : 0;
    if (wouldExceed({ add: takes, jobUsed: 0, projectUsed, jobCap: Number.MAX_SAFE_INTEGER, projectCap: caps.perProjectCalls })) {
      throw invalidInput(`${takes} takes of this shot would pass the project's call cap.`, opts.settings.deployment.budget === "settings" ? "Raise the cap in Settings, or ask for fewer takes." : "Ask for fewer takes, or duplicate the project to go on.");
    }
    payload = assertVideoPayload({ ...payload, takeSet: { id: newId("generation", clock).replace(/^[a-z]+_/, "takes_"), index: 1, count: takes } });
  }
  const job = await opts.queue.enqueue<VideoPayload>({
    ownerId: opts.ownerId,
    kind: "video",
    payload: queuedIdentityPayload(payload),
    groupId,
    idempotencyKey:
      typeof opts.body.chainKey === "string" && opts.body.chainKey
        ? opts.body.chainKey
        : `${videoIdempotencyKey(queuedIdentityPayload(payload), opts.hash(), groupId)}${opts.body.newTake ? `:new:${payload.seed ?? 0}` : ""}`,
    // The same request again after it failed or was cancelled tries again. Chain keys keep their own retry numbering.
    freshIfDead: !(typeof opts.body.chainKey === "string" && opts.body.chainKey),
    timeoutMs: 15 * 60 * 1000 * pieceTimeoutMultiplier(payload.durationSec),
    maxAttempts: 3,
  });
  if (quality === "final" && draftSha256) {
    await opts.gates.approve(job.id, "hd", draftSha256);
  }
  // The other takes: the same frozen request with its own seed. They never carry on to a next shot or join the cut on their own.
  for (let index = 2; index <= takes; index++) {
    const extra = assertVideoPayload({ ...payload, seed: ((payload.seed ?? 0) + index * 7919) % 2_147_483_647, thenShotId: null, joinAfter: false, takeSet: { ...payload.takeSet!, index } });
    await opts.queue.enqueue<VideoPayload>({
      ownerId: opts.ownerId,
      kind: "video",
      payload: queuedIdentityPayload(extra),
      groupId,
      idempotencyKey: `${job.idempotencyKey ?? job.id}:take:${index}`,
      freshIfDead: true,
      timeoutMs: 15 * 60 * 1000 * pieceTimeoutMultiplier(extra.durationSec),
      maxAttempts: 3,
    });
  }
  // A take made from a scene keeps the scene's own moves for later drafts. Never blocks or fails the take.
  if (payload.layout?.sceneSpec.moves?.length && opts.dataDir) void saveSceneMoves(opts.dataDir, payload.layout.sceneSpec).catch(() => undefined);
  if (opts.log && opts.autoRouted) {
    const d = opts.autoRouted.decision;
    opts.log.append({
      jobId: job.id,
      projectId: payload.projectId,
      actor: "runner",
      action: "router_decision",
      detail: { mode: "auto", rule: d.rule, draft: d.draft?.key ?? null, final: d.final?.key ?? null, skipDraft: d.skipDraft, estimateUsd: d.estimate.finalUsd, reasons: d.reasons, blocked: null },
    });
  } else if (opts.log && quality === "draft" && opts.dataDir && opts.settings.getRoutingMode() === "settings") {
    try {
      const { policy } = loadRoutingPolicy(opts.dataDir);
      logShadowRoute({
        log: opts.log,
        jobId: job.id,
        projectId: payload.projectId,
        input: routerInputFor({ payload, settings: opts.settings, secrets: opts.secrets, roles, policy, override: modelOverride ? overrideRoleValue(modelOverride) : null }),
        policy,
        helpers: routerHelpersFrom(readRatesCache(opts.dataDir)?.rates ?? {}),
        actual: { draft: `${payload.faceModel?.provider ?? ""}:${payload.faceModel?.id ?? payload.model}`, final: roles.videoFinal },
      });
    } catch {
      /* Shadow routing never blocks a job. */
    }
  }
  return job;
}

export async function saveStartFrame(opts: {
  ownerId: string;
  file: { type: string; size: number; stream: () => AsyncIterable<Uint8Array> };
  repository: Repository;
  storage: Storage;
  clock?: Clock;
}): Promise<{ assetId: string }> {
  if (!isStartFrameType(opts.file.type)) {
    throw invalidInput("Use a PNG, JPEG, or WebP under 20 MB.", "Try another image.");
  }
  if (opts.file.size > START_FRAME_MAX_BYTES) {
    throw invalidInput("Use a PNG, JPEG, or WebP under 20 MB.", "Try another image.");
  }
  const intake = await probeUpload(opts.file, START_FRAME_MAX_BYTES, "image");
  const clock = opts.clock ?? systemClock;
  const id = newId("asset", clock);
  const ext = opts.file.type === "image/png" ? "png" : opts.file.type === "image/webp" ? "webp" : "jpg";
  const storageKey = `assets/${opts.ownerId.toLowerCase()}/${id.toLowerCase()}/original.${ext}`;
  try {
    const info = await opts.storage.put(storageKey, intake.stream(), {
      contentType: opts.file.type,
      contentLength: opts.file.size,
    });
    await opts.repository.saveAsset({
      id,
      ownerId: opts.ownerId,
      kind: "image",
      source: "upload",
      storageKey: info.key,
      contentType: info.contentType,
      bytes: info.bytes,
      width: intake.probe.width,
      height: intake.probe.height,
      durationSec: intake.probe.durationSec,
      posterKey: null,
      createdAt: iso(clock.now()),
    });
  } catch (e) {
    await intake.cleanup();
    await opts.storage.delete(storageKey).catch(() => undefined);
    if (isRiffError(e)) throw e;
    throw invalidInput("The start frame could not be saved.", "Try another image.");
  }
  await intake.cleanup();
  return { assetId: id };
}

export function publicJob(job: Job): {
  id: string;
  status: Job["status"];
  payload: unknown;
  progress: Job["progress"];
  result: unknown;
  error: Job["error"];
  cancelRequested: boolean;
  createdAt: string;
} {
  return {
    id: job.id,
    status: job.status,
    payload: job.payload,
    progress: job.progress,
    result: job.result,
    error: job.error,
    cancelRequested: job.cancelRequested,
    createdAt: job.createdAt,
  };
}
