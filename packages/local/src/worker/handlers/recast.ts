import { cutVideoPiece } from "../../person-track/cuts.js";
import { bindQueuedVideoPieces } from "../../jobs/input-review.js";
import { recastCastLooks } from "../../jobs/recast-looks.js";
import { recastTakeRoom } from "../../person-track/requests.js";
import { hydrateIdentityMap } from "../../person-track/freeze.js";
import { attachRecastOccupancy } from "../../person-track/occupancy.js";
import { renderVideoPieces } from "./video-pieces.js";
import { mediaHaveFaces } from "../../face-track/inputs.js";
import { prepareReferences, snapshotReferences, withoutReferenceLegend } from "./reference-snapshot.js";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import {
  longestClipSec,
  assertInputFits,
  recastSourceRefusal,
  REPLICATE_CLIP_LIMITS,
  RECAST_VIDEO_MODEL,
  recastUsesLine,
  runningProviderNames,
  recastModelOf,
  assertRecastPayload,
  parseScore, pieceShots, recastReplacementReview, recastReplacementPrompt, scoreObject, worstShotReview,
  assertRecastVideoRequest,
  recastGuideFingerprint,
  compactIdentityMap,
  recastPairing,
  recastRoomIssue,
  videoInputSecondsBilled,
  assertVideoModel,
  resolveVideoModel,
  constrainVideoInput,
  assignIdentityImages,
  bindReferencePrompt,
  assertReferenceSemantics,
  buildDepthInput,
  buildRecastVideoInput,
  recastAspectFromSize,
  recastPrepareLongSide,
  recastSegmentPrompt,
  buildSegmentInput,
  buildStemInput,
  buildUpscaleInput,
  ensureFaceCapable,
  ensureWeightCapable,
  rosterModels,
  inputProps,
  iso,
  liveProviderAllowed,
  loadRoleModel,
  newId,
  pickResolutions,
  progressCopy,
  readPaidCheckpoint,
  RiffError,
  isRiffError,
  runPaid,
  runPipeline,
  type Artifact,
  type ArtifactKind,
  type ClaimedJob,
  type Clock,
  type HashFactory,
  type JobQueue,
  type PaidArtifact,
  type PaidCheckpoint,
  type PipelineCheckpoint,
  type RecastCheckpoint,
  type RecastPayload,
  type RecastResult,
  type IdentityMap,
  type Repository,
  type RolePick,
  type StageDef,
  type Storage,
  type UsageMeter,
  type ImageSlot,
  type ModelRole,
  type Json,
  type VisualNeed,
  visualRoute,
} from "@riff/core";
import { listedCallCost, paidWithEstimate, recordCharge } from "../../usage/record.js";
import { clientForRole as defaultClientForRole } from "../../provider/for-role.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import { extractPercentFrames } from "../../ffmpeg/stills.js";
import { extractPoster, probeMedia } from "../../ffmpeg/poster.js";
import { assertVideoOutput } from "../../ffmpeg/validate.js";
import { assertSamePreparedGeometry, decodeStereoFloat, embedGuideVocals, extractOriginalAudio, muxChosenAudio, pitchVocals, prepareClip } from "../../ffmpeg/recast.js";
import { enqueueQaJob } from "../../jobs/qa-api.js";
import { findOwnedRecastDraft } from "../../jobs/recast-api.js";
import { jobTmpDir, putObjectFile, readFileChunks, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { compositeKeepBackgroundVideo } from "../../recast/composite.js";
import { maskPeople } from "../../recast/mask-people.js";
import { checkGuideFingerprint } from "../../recast/mask-check.js";
import {
  assertPeopleMasked,
  cleanPeopleMask,
  countInstances,
  maskCoverage,
  materializePeopleMask,
  samplePeopleMasks,
  readGray,
  writeGray,
  writeSolidMask,
} from "../../recast/mask-stats.js";
import { buildRecastPrompt, recastHasOtherForm, recastModeLine, RECAST_DESCRIBE_PROMPT } from "../../recast/prompt.js";
import { overlayMesh } from "../../recast/mesh.js";
import { trackPrepared, type FaceTrackResult } from "../../recast/track.js";
import { describeVision } from "../../vision/describe.js";
import { assetLink, resolveReferenceSlots } from "./input-urls.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type RecastHandlerDeps = {
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  artifacts: import("@riff/core").ArtifactStore;
  repository: Repository;
  usage: UsageMeter;
  ledger: Ledger;
  log: AgentLog;
  gates?: import("../../ledger/gates.js").GateStore;
  dataDir: string;
  clock: Clock;
  hash: HashFactory;
  clientFor?: typeof defaultClientForRole;
  sleep?: typeof sleep;
};

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(CANCELLED());
      return;
    }
    const t = setTimeout(resolve, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(CANCELLED());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function asCheckpoint(raw: unknown): RecastCheckpoint {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as RecastCheckpoint;
}

function jsonValue<T>(value: T): T {
  return JSON.parse(JSON.stringify(value ?? {})) as T;
}

type Inner = {
  ingest: () => Promise<Array<{ sha256: string }>>;
  audio: () => Promise<Array<{ sha256: string }>>;
  prepare: () => Promise<Array<{ sha256: string }>>;
  landmarks: () => Promise<Array<{ sha256: string }>>;
  depth: () => Promise<Array<{ sha256: string }>>;
  segment: () => Promise<Array<{ sha256: string }>>;
  composite: () => Promise<Array<{ sha256: string }>>;
  describe: () => Promise<Array<{ sha256: string }>>;
  prompt: () => Promise<Array<{ sha256: string }>>;
  draft: () => Promise<Array<{ sha256: string }>>;
  mesh: () => Promise<Array<{ sha256: string }>>;
  guide: () => Promise<Array<{ sha256: string }>>;
};

export function createRecastHandler(getDeps: () => RecastHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    let payload = assertRecastPayload(job.payload);
    payload.identityMap ??= payload.referenceSnapshot?.identityMap;
    payload.faceModel ??= asCheckpoint(job.checkpoint).videoModel;
    // A take runs on the Recast model it was given, and only on one of the Recast models. A take saved before the setting
    // existed has none, and was made on Kling Omni on Replicate.
    if (payload.quality !== "export" && payload.faceModel && !recastModelOf(payload.faceModel)) throw new RiffError("invalid_input", "This take's video model is not one Recast runs on.", "Start a new take: it uses the Recast model chosen in Settings.");
    if (payload.quality !== "export") payload.faceModel ??= { provider: "replicate", id: RECAST_VIDEO_MODEL, version: null };
    const oneStep = recastModelOf(payload.faceModel)?.direct === true;
    if (payload.routingError) throw new RiffError("invalid_input", payload.routingError.message, payload.routingError.hint);
    const deps = getDeps();
    if (liveProviderAllowed()) deps.artifacts.requireRemote();
    const tmp = jobTmpDir(deps.dataDir, job.id);
    await mkdir(tmp, { recursive: true });
    try {
      const source = await deps.repository.getAsset(payload.sourceAssetId);
      if (!source) throw new RiffError("invalid_input", "The source clip was not found.", "Upload it again.");
      const sourcePath = join(tmp, "source.mp4");
      await writeObjectFile(deps.storage, source.storageKey, sourcePath);
      if (payload.quality !== "export") {
        payload = assertRecastPayload(await bindQueuedVideoPieces({
          payload, checkpoint: job.checkpoint, jobId: job.id,
          input: { ...payload, recast: true, quality: payload.quality === "final" ? "final" : "draft", model: payload.faceModel?.id, sourceAssetId: payload.sourceAssetId, references: payload.references },
          roles: deps.settings.getModelRoles(), repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, ownerId: job.ownerId, getKey: kind => deps.secrets.getText(kind),
        }));
        if (payload.identityMap) payload = assertRecastPayload({ ...payload, referenceSnapshot: { ...(payload.referenceSnapshot ?? { references: payload.references, prompt: payload.prompt, legend: "" }), identityMap: payload.identityMap } });
        if (payload.piecePlan) {
          const previous = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
          const hb = await ctx.heartbeat({
            checkpoint: jsonValue({
              ...previous,
              piecePlan: payload.piecePlan,
              identityMap: payload.identityMap ? compactIdentityMap(payload.identityMap) : undefined,
              // Who became whom, said on the take from the moment it is known, before the video call.
              pairing: (previous as { pairing?: string[] }).pairing ?? (payload.identityMap ? recastPairing(payload.identityMap) : undefined),
              seed: payload.seed,
            }),
          });
          if (hb.cancelRequested) throw CANCELLED();
          // Riff's own lines come first and in full, so the direction must fit the room they leave on this model.
          // Checked once, when the take first knows its people and cuts, before any paid step. A reshoot of a piece and
          // an HD pass carry words that were already taken.
          if (!(previous as { pairing?: string[] }).pairing && payload.identityMap && payload.quality === "draft" && !oneStep && !payload.pieceResumeFrom && payload.faceModel) {
            const first = (deps.clientFor ?? defaultClientForRole)({ roles: { ...deps.settings.getModelRoles(), videoPreview: `${payload.faceModel.provider}:${payload.faceModel.id}` }, role: "videoPreview", getKey: (kind) => deps.secrets.getText(kind) });
            const { room } = await recastTakeRoom({ map: payload.identityMap, plan: payload.piecePlan, references: payload.referenceSnapshot?.references ?? payload.references, model: await loadRoleModel(first.client, payload.faceModel), pick: payload.faceModel,
              motionGuide: payload.motionGuide, mode: payload.mode, replaceRole: payload.replaceRole, lookLines: await recastCastLooks(deps.repository, payload.references), otherForm: recastHasOtherForm(payload.identityMap), tmp, dataDir: deps.dataDir, repository: deps.repository, storage: deps.storage, signal });
            const issue = recastRoomIssue(room, payload.prompt.trim().length);
            if (issue) throw new RiffError("invalid_input", issue.message, issue.hint);
          }
        }
      }
      const chunked = payload.piecePlan && payload.identityMap && payload.quality !== "export";

      async function beat(update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) {
        const hb = await ctx.heartbeat(
          update?.checkpoint !== undefined ? { ...update, checkpoint: jsonValue(update.checkpoint) } : update,
        );
        if (hb.cancelRequested) throw CANCELLED();
      }

      const label = (etaSec: number | null, fraction: number) =>
        beat({ progress: { fraction, label: progressCopy({ kind: "recast", quality: payload.quality, etaSec }), etaSec } });

      const boot = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
      let originalAudioSha256: string | null = boot.originalAudioSha256 ?? null;
      let vocalsSha256: string | null = boot.vocalsSha256 ?? null;
      let preparedSha256: string | null = boot.preparedSha256 ?? null;
      let depthSha256: string | null = boot.depthSha256 ?? null;
      let maskSha256: string | null = boot.maskSha256 ?? null;
      let compositeSha256: string | null = boot.compositeSha256 ?? null;
      let peopleMaskPath = join(tmp, "people-mask.png");
      let occupancyMaskPath: string | null = null;
      let maskCoverageValue = 0;
      let maskInstances = 0;
      let lastTrack: FaceTrackResult | null = null;
      let meshSha256: string | null = boot.meshSha256 ?? null;
      let guideSha256: string | null = boot.guideSha256 ?? null;
      let guideFingerprint: string | null = boot.guideFingerprint ?? null;
      let checkPassed = boot.checkPassed === true;
      let landmarksSha256: string | null = boot.landmarksSha256 ?? null;
      let segmentRepair: string | null = null;
      const failFrame: RecastResult["failFrame"] = null;
      const fixes: RecastResult["fixes"] = [];
      let builtPrompt = payload.prompt;
      let lastMaskedFrames: string[] = [];
      let draftSha256: string | null = payload.draftSha256;
      let generationId: string | null = null;
      let assetId: string | null = null;
      let resolution: string | null = payload.resolution;
      const preparedPath = join(tmp, "prepared.mp4");
      const depthPath = join(tmp, "depth.mp4");
      const compositePath = join(tmp, "composite.mp4");
      const meshPath = join(tmp, "mesh.mp4");
      const guidePath = join(tmp, "guide.mp4");
      const vocalsPath = join(tmp, "vocals.wav");
      const pitchedPath = join(tmp, "vocals-pitched.wav");
      const originalPath = join(tmp, "original.m4a");
      const identitySlots: ImageSlot[] = await resolveReferenceSlots({
        repository: deps.repository,
        storage: deps.storage,
        uses: payload.referenceSnapshot?.references ?? payload.references,
        cap: Number.MAX_SAFE_INTEGER,
      });
      const identityNeed: VisualNeed = { identity: identitySlots, requested: true };
      const sourceFaceNeed = async () => {
        try {
          lastTrack ??= await trackPrepared({ preparedPath, dataDir: deps.dataDir, tmp });
          identityNeed.hasPhotorealFace = lastTrack.faceCount > 0;
        } catch {
          // Unavailable local inference must not stop the call.
        }
      };

      const fingerprintNow = () =>
        recastGuideFingerprint(
          {
            prepared: preparedSha256,
            depth: depthSha256,
            mask: maskSha256,
            landmarks: landmarksSha256,
            composite: compositeSha256,
            mesh: meshSha256,
            guide: guideSha256,
          },
          deps.hash(),
        );

      const persistGuide = async (extra: RecastCheckpoint = {}) => {
        await beat({
          checkpoint: {
            ...asCheckpoint((await deps.queue.get(job.id))?.checkpoint),
            originalAudioSha256,
            vocalsSha256,
            preparedSha256,
            depthSha256,
            maskSha256,
            landmarksSha256,
            compositeSha256,
            meshSha256,
            guideSha256,
            guideFingerprint,
            checkPassed,
            ...extra,
          },
        });
      };

      const preflight = async () => {
        identityNeed.hasPhotorealFace = await mediaHaveFaces({ assetIds: [payload.sourceAssetId], repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, ownerId: job.ownerId, tmp });
        const probe = await probeMedia(sourcePath);
        const roles = deps.settings.getModelRoles();
        const resolveClient = deps.clientFor ?? defaultClientForRole;
        const { client, pick } = resolveClient({
          roles: { ...roles, ...(payload.faceModel ? { [payload.quality === "final" ? "videoFinal" : "videoPreview"]: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
          role: payload.quality === "final" ? "videoFinal" : "videoPreview",
          getKey: (kind) => deps.secrets.getText(kind),
        });
        if (payload.quality === "draft" && payload.piecePlan && payload.references.some(use => use.role === "identity") && !asCheckpoint(job.checkpoint).stages?.length) {
          const minimumCalls = payload.piecePlan.pieces.length * 2 + 3 + (payload.motionGuide === "fast" ? 0 : 1);
          if (minimumCalls > deps.settings.getBudget().perJobCalls) throw new RiffError("budget", `This draft needs at least ${minimumCalls} calls including replacement checks.`, "Raise the per-job call cap in Settings before starting this draft.");
        }
        const chosen = payload.faceModel ?? pick;
        const model = await loadRoleModel(client, chosen);
        const longSide = recastPrepareLongSide(probe.width, probe.height, model.caps.sourceClip.pxRange?.[0]);
        const srcMax = Math.max(probe.width ?? 0, probe.height ?? 0) || 1;
        const scale = model.caps.sourceClip.pxRange?.[0] ? longSide / srcMax : Math.min(1, longSide / srcMax);
        const need = {
          visual: { ...identityNeed, guideUrl: "https://input.invalid/guide.mp4" },
          quality: payload.quality === "final" ? "final" as const : "draft" as const,
          durationSec: payload.durationSec,
          allowSplit: Boolean(payload.piecePlan),
          requireSeed: false,
          sources: [{
            durationSec: probe.videoDurationSec ?? probe.durationSec ?? payload.durationSec,
            bytes: source.bytes,
            width: probe.width ? Math.round(probe.width * scale) : probe.width,
            height: probe.height ? Math.round(probe.height * scale) : probe.height,
            fps: probe.fps,
          }],
        };
        if (payload.faceModel) assertVideoModel(model, chosen, need, `${recastUsesLine(runningProviderNames(), payload.faceModel)}Change the source clip or cast inputs before trying again.`);
        else {
          const route = await resolveVideoModel({ client, pick: chosen, model, need, rejectedIds: payload.rejectedFaceModels, offered: rosterModels(deps.settings.getModelRoster(), payload.quality === "final" ? "videoFinal" : "videoPreview") });
          payload.faceModel = route.pick;
          payload.faceNote = route.note;
        }
        const prior = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
        await beat({
          checkpoint: {
            ...prior,
            videoModel: payload.faceModel
              ? { provider: payload.faceModel.provider, id: payload.faceModel.id, version: payload.faceModel.version ?? null }
              : null,
            faceModel: payload.faceModel?.id ?? null,
            faceProvider: payload.faceModel?.provider ?? null,
            faceNote: payload.faceNote ?? null,
          },
        });
      };

      const ingest = async (): Promise<Array<{ sha256: string }>> => {
        await label(120, 0.08);
        const art = await deps.artifacts.put(readFileChunks(sourcePath), {
          kind: "video",
          contentType: source.contentType || "video/mp4",
          inputs: { sourceAssetId: payload.sourceAssetId, stage: "intake" },
          jobId: job.id,
          projectId: payload.projectId,
        });
        return [{ sha256: art.sha256 }];
      };

      const audio = async (): Promise<Array<{ sha256: string }>> => {
        await label(90, 0.25);
        const probe = await probeMedia(sourcePath);
        // A clip made without sound has no voice to split or keep: nothing is saved or paid for here, the guide carries the
        // picture alone, and the draft and export stay silent in either audio choice.
        if (!probe.hasAudio) return [];
        await extractOriginalAudio(sourcePath, originalPath, signal);
        const original = await deps.artifacts.put(readFileChunks(originalPath), {
          kind: "audio",
          contentType: "audio/mp4",
          inputs: { sourceAssetId: payload.sourceAssetId, mix: "original" },
          jobId: job.id,
          projectId: payload.projectId,
        });
        originalAudioSha256 = original.sha256;
        const floatPath = join(tmp, "mix-float.wav");
        await decodeStereoFloat(originalPath, floatPath, signal);
        const stemmed = await splitStems(deps, job, payload, ctx, floatPath, tmp, signal);
        if (!stemmed) throw new RiffError("invalid_input", "The vocal split did not return a stem.", "Reshoot.");
        const stemProbe = await probeMedia(stemmed);
        if (!stemProbe.hasAudio) throw new RiffError("invalid_input", "The vocal split did not return a stem.", "Reshoot.");
        await copyFile(stemmed, vocalsPath);
        await pitchVocals(vocalsPath, pitchedPath, signal);
        const vocals = await deps.artifacts.put(readFileChunks(vocalsPath), {
          kind: "audio",
          contentType: "audio/wav",
          inputs: { sourceAssetId: payload.sourceAssetId, mix: "vocals", parents: [original.sha256] },
          jobId: job.id,
          projectId: payload.projectId,
          parents: [original.sha256],
        });
        vocalsSha256 = vocals.sha256;
        await beat({ checkpoint: { ...asCheckpoint((await deps.queue.get(job.id))?.checkpoint), originalAudioSha256, vocalsSha256 } });
        const again = await deps.artifacts.get(original.sha256);
        if (!again || again.sha256 !== original.sha256) {
          throw new RiffError("internal", "The original mix was rewritten.", "Reshoot.");
        }
        return [{ sha256: original.sha256 }, { sha256: vocals.sha256 }];
      };

      const prepare = async (): Promise<Array<{ sha256: string }>> => {
        await label(60, 0.55);
        const probe = await probeMedia(sourcePath);
        const roles = deps.settings.getModelRoles();
        const resolveClient = deps.clientFor ?? defaultClientForRole;
        const { client, pick } = resolveClient({
          roles: { ...roles, ...(payload.faceModel ? { videoPreview: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
          role: "videoPreview",
          getKey: (kind) => deps.secrets.getText(kind),
        });
        const model = await loadRoleModel(client, payload.faceModel ?? pick);
        const longSide = recastPrepareLongSide(probe.width, probe.height, model.caps.sourceClip.pxRange?.[0]);
        await prepareClip(sourcePath, preparedPath, { signal, longSide, allowUpscale: Boolean(model.caps.sourceClip.pxRange?.[0]) });
        const prepared = await deps.artifacts.put(readFileChunks(preparedPath), {
          kind: "video",
          contentType: "video/mp4",
          inputs: { sourceAssetId: payload.sourceAssetId, fps: 24, longSide },
          jobId: job.id,
          projectId: payload.projectId,
        });
        preparedSha256 = prepared.sha256;
        await beat({
          checkpoint: { ...asCheckpoint((await deps.queue.get(job.id))?.checkpoint), originalAudioSha256, vocalsSha256, preparedSha256 },
        });
        return [{ sha256: prepared.sha256 }];
      };

      const landmarks = async (): Promise<Array<{ sha256: string }>> => {
        await label(40, 0.7);
        lastTrack = await trackPrepared({ preparedPath, dataDir: deps.dataDir, tmp });
        const art = await deps.artifacts.put(readFileChunks(lastTrack.landmarksPath), {
          kind: "landmarks",
          contentType: "application/json",
          inputs: {
            sourceAssetId: payload.sourceAssetId,
            motionGuide: payload.motionGuide,
            faceCount: lastTrack.faceCount,
            samples: lastTrack.samples.length,
          },
          jobId: job.id,
          projectId: payload.projectId,
        });
        landmarksSha256 = art.sha256;
        await persistGuide();
        return [{ sha256: art.sha256 }];
      };

      const mesh = async (): Promise<Array<{ sha256: string }>> => {
        await label(22, 0.84);
        const src = existsSync(compositePath) ? compositePath : depthPath;
        if ((lastTrack?.faceCount ?? 0) === 0) await copyFile(src, meshPath);
        else await overlayMesh({ videoPath: src, samples: lastTrack?.samples ?? [], outputPath: meshPath, tmp });
        if (liveProviderAllowed()) await assertSamePreparedGeometry(preparedPath, meshPath);
        const art = await deps.artifacts.put(readFileChunks(meshPath), {
          kind: "mesh",
          contentType: "video/mp4",
          inputs: { sourceAssetId: payload.sourceAssetId, faces: lastTrack?.faceCount ?? 0 },
          jobId: job.id,
          projectId: payload.projectId,
          parents: [compositeSha256, depthSha256].filter((x): x is string => Boolean(x)),
        });
        meshSha256 = art.sha256;
        await persistGuide();
        return [{ sha256: art.sha256 }];
      };

      const prepVideoInput = async (role: "depth" | "segment", clipPath = preparedPath): Promise<Json> => {
        const { client, pick } = (deps.clientFor ?? defaultClientForRole)({ roles: deps.settings.getModelRoles(), role, getKey: kind => deps.secrets.getText(kind) });
        const schema = (await loadRoleModel(client, pick)).schema;
        const videoUrl = await linkTmp(deps, job, clipPath, role === "segment" ? "segment-in.mp4" : "depth-in.mp4", "video/mp4");
        const mapped = payload.identityMap?.characters.filter((character) => payload.identityMap!.bindings.some((binding) => binding.characterKey === character.key)) ?? [];
        return role === "segment" ? buildSegmentInput(schema, { videoUrl, prompt: recastSegmentPrompt(mapped) }) : buildDepthInput(schema, { videoUrl });
      };

      const depth = async (): Promise<Array<{ sha256: string }>> => {
        await label(40, 0.62);
        const { art } = await paidArtifact(deps, job, payload, ctx, signal, {
          role: "depth",
          kind: "depth",
          contentType: "video/mp4",
          input: await prepVideoInput("depth"),
          dest: depthPath,
        });
        if (liveProviderAllowed()) await assertSamePreparedGeometry(preparedPath, depthPath);
        depthSha256 = art.sha256;
        await persistGuide();
        return [{ sha256: art.sha256 }];
      };

      const runSegment = async (clipPath: string, dest: string) => {
        const { art } = await paidArtifact(deps, job, payload, ctx, signal, {
          role: "segment",
          kind: "mask",
          contentType: "image/png",
          input: await prepVideoInput("segment", clipPath),
          dest,
        });
        return art;
      };

      const applyMaskFile = async (downloadedPath: string) => {
        occupancyMaskPath = downloadedPath;
        const materialized = await materializePeopleMask({
          downloadedPath,
          stillPath: peopleMaskPath,
          framesDir: join(tmp, "mask-frames"),
        });
        peopleMaskPath = materialized.stillPath;
        const gray = await readGray(peopleMaskPath);
        const cleaned = cleanPeopleMask(gray.pixels, gray.width, gray.height);
        await writeGray(peopleMaskPath, gray.width, gray.height, cleaned.pixels);
        maskCoverageValue = maskCoverage(cleaned.pixels);
        maskInstances = countInstances(cleaned.pixels, gray.width, gray.height);
        return cleaned.area;
      };

      const segment = async (): Promise<Array<{ sha256: string }>> => {
        await label(35, 0.72);
        const dest = join(tmp, "mask-out.png");
        let art = await runSegment(existsSync(depthPath) ? depthPath : preparedPath, dest);
        let area = await applyMaskFile(dest);
        if (area === 0 || maskCoverageValue < 0.05 || maskCoverageValue > 0.85) {
          segmentRepair = "rgb";
          checkPassed = false;
          art = await runSegment(preparedPath, dest);
          area = await applyMaskFile(dest);
        }
        if (area === 0) throw new RiffError("invalid_input", "The people mask was empty.", "Edit the inputs or pick another motion guide.");
        maskSha256 = art.sha256;
        await persistGuide();
        return [{ sha256: art.sha256 }];
      };

      const composite = async (): Promise<Array<{ sha256: string }>> => {
        await label(25, 0.82);
        await compositeKeepBackgroundVideo({
          originalPath: preparedPath,
          depthPath,
          maskPath: occupancyMaskPath ?? peopleMaskPath,
          outputPath: compositePath,
        });
        if (liveProviderAllowed()) await assertSamePreparedGeometry(preparedPath, compositePath);
        const art = await deps.artifacts.put(readFileChunks(compositePath), {
          kind: "composite",
          contentType: "video/mp4",
          inputs: {
            sourceAssetId: payload.sourceAssetId,
            depth: depthSha256,
            mask: maskSha256,
            coverage: maskCoverageValue,
            instances: maskInstances,
            repair: segmentRepair,
          },
          jobId: job.id,
          projectId: payload.projectId,
          parents: [depthSha256, maskSha256].filter((x): x is string => Boolean(x)),
        });
        compositeSha256 = art.sha256;
        await persistGuide();
        return [{ sha256: art.sha256 }];
      };

      const describe = async (): Promise<Array<{ sha256: string }>> => {
        await label(20, 0.86);
        const frameDir = join(tmp, "desc-frames");
        const frames = await extractPercentFrames({ inputPath: preparedPath, outputDir: frameDir });
        if (!existsSync(peopleMaskPath)) {
          const size = await probeMedia(preparedPath);
          await writeSolidMask(peopleMaskPath, size.width ?? 64, size.height ?? 64, 255);
        }
        lastMaskedFrames = [];
        const masks = await samplePeopleMasks({ sourcePath: preparedPath, maskPath: occupancyMaskPath ?? peopleMaskPath, outputDir: join(tmp, "desc-masks") });
        for (const [index, frame] of frames.entries()) {
          const mask = masks[index]!;
          const masked = join(tmp, `masked-${frame.split("/").pop()}`);
          await maskPeople(frame, mask, masked);
          await assertPeopleMasked(masked, mask, tmp);
          lastMaskedFrames.push(masked);
        }
        await beat({ checkpoint: { ...asCheckpoint((await deps.queue.get(job.id))?.checkpoint), predictionId: "", predictionRole: "describe" } });
        const vision = await describeVision(
          {
            jobId: job.id,
            ownerId: job.ownerId,
            projectId: payload.projectId,
            role: "describe",
            prompt: RECAST_DESCRIBE_PROMPT,
            framePaths: lastMaskedFrames,
            referenceUrls: [],
            timeoutMs: job.timeoutMs,
            startedAt: job.startedAt ? Date.parse(job.startedAt) : deps.clock.now(),
            queue: deps.queue,
            settings: deps.settings,
            secrets: deps.secrets,
            storage: deps.storage,
            usage: deps.usage,
            ledger: deps.ledger,
            log: deps.log,
            clock: deps.clock,
            heartbeat: async (update) => {
              if (update?.checkpoint) {
                const prev = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
                return ctx.heartbeat({
                  ...update,
                  checkpoint: jsonValue({ ...prev, ...update.checkpoint, predictionRole: "describe" }),
                });
              }
              return ctx.heartbeat(update);
            },
            sleep: deps.sleep ?? sleep,
            progressLabel: progressCopy({ kind: "recast", quality: payload.quality, etaSec: 20 }),
            clientFor: deps.clientFor,
          },
          signal,
        );
        const scene = await deps.artifacts.put(new TextEncoder().encode(vision.text), {
          kind: "scene",
          contentType: "application/json",
          inputs: { masked: true, unmaskedPerson: false, frames: lastMaskedFrames.map((p) => p.split("/").pop() ?? p) },
          jobId: job.id,
          projectId: payload.projectId,
        });
        const looks = await castLooks();
        builtPrompt = buildRecastPrompt(
          payload.prompt.trim() || vision.text,
          looks,
          recastModeLine(payload.mode, payload.replaceRole, { otherForm: recastHasOtherForm(payload.identityMap) }),
          { vocals: Boolean(vocalsSha256) },
        );
        return [{ sha256: scene.sha256 }];
      };

      const castLooks = () => recastCastLooks(deps.repository, payload.references);

      const prompt = async (): Promise<Array<{ sha256: string }>> => {
        await label(15, 0.9);
        const art = await deps.artifacts.put(new TextEncoder().encode(builtPrompt), {
          kind: "prompt",
          contentType: "text/plain",
          inputs: { prompt: builtPrompt },
          jobId: job.id,
          projectId: payload.projectId,
        });
        return [{ sha256: art.sha256 }];
      };

      const sourceSeconds = async () => {
        const probe = await probeMedia(sourcePath);
        return probe.videoDurationSec ?? probe.durationSec ?? payload.durationSec;
      };

      const restoreMix = async (videoFile: string, outputFile: string) =>
        muxChosenAudio({
          videoPath: videoFile,
          originalPath,
          vocalsPath,
          audioExport: payload.audioExport,
          outputPath: outputFile,
          sourceSec: await sourceSeconds(),
          signal,
        });

      const guide = async (): Promise<Array<{ sha256: string }>> => {
        await label(14, 0.88);
        // A one-step model does the replacement itself: its "guide" is the prepared clip, with the same pitched voice in it,
        // so the sound handling and everything after this step are the same as for Riff's own Recast.
        const visual = oneStep ? preparedPath : existsSync(meshPath) ? meshPath : existsSync(compositePath) ? compositePath : depthPath;
        // A source with sound always has its voice saved by now; a silent source has none, and its guide is the picture alone.
        if (!existsSync(visual) || (vocalsSha256 && !existsSync(pitchedPath))) {
          throw new RiffError("internal", "The motion guide could not be built.", "Reshoot.");
        }
        if (vocalsSha256) await embedGuideVocals({ videoPath: visual, vocalsPath: pitchedPath, outputPath: guidePath, signal });
        else await copyFile(visual, guidePath);
        const art = await deps.artifacts.put(readFileChunks(guidePath), {
          kind: "video",
          contentType: "video/mp4",
          inputs: { guide: true, motionGuide: payload.motionGuide, parents: [preparedSha256, depthSha256, meshSha256, compositeSha256].filter((x): x is string => Boolean(x)) },
          jobId: job.id,
          projectId: payload.projectId,
          parents: [preparedSha256, depthSha256, meshSha256, compositeSha256].filter((x): x is string => Boolean(x)),
        });
        guideSha256 = art.sha256;
        checkPassed = false;
        guideFingerprint = fingerprintNow();
        await persistGuide({ checkPassed: false });
        return [{ sha256: art.sha256 }];
      };

      const requireGuidePass = async () => {
        const current = fingerprintNow();
        const stored = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
        if (!checkGuideFingerprint(stored.guideFingerprint ?? guideFingerprint, current, stored.checkPassed === true || checkPassed)) {
          throw new RiffError("invalid_input", "The motion guide changed.", "Run the check again.");
        }
      };

      const submitGuide = async (role: "videoPreview" | "videoFinal", dest: string, sentPrompt: string, usedResolution: string) => {
        if (!existsSync(guidePath)) throw new RiffError("internal", "The motion guide could not be built.", "Reshoot.");
        const guideUrl = await linkTmp(deps, job, guidePath, "guide.mp4", "video/mp4");
        const guideProbe = await probeMedia(guidePath);
        const video = {
          prompt: sentPrompt,
          resolution: usedResolution,
          durationSec: payload.durationSec,
          width: guideProbe.width ?? undefined,
          height: guideProbe.height ?? undefined,
          guideUrl,
          motionGuide: payload.motionGuide,
          slots: identitySlots,
          mode: payload.mode,
          replaceRole: payload.replaceRole,
        };
        const resolveClient = deps.clientFor ?? defaultClientForRole;
        const { client, pick } = resolveClient({
          roles: { ...deps.settings.getModelRoles(), ...(payload.faceModel ? { [role]: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
          role,
          getKey: (kind) => deps.secrets.getText(kind),
        });
        const model = await loadRoleModel(client, payload.faceModel ?? pick);
        const input = buildRecastVideoInput(model.schema, { ...video, modelId: (payload.faceModel ?? pick).id, direct: oneStep });
        return paidArtifact(deps, job, payload, ctx, signal, {
          role,
          kind: "video",
          contentType: "video/mp4",
          input,
          dest,
          need: identityNeed,
          video,
        });
      };

      const draft = async (): Promise<Array<{ sha256: string }>> => {
        await sourceFaceNeed();
        await requireGuidePass();
        await label(12, 0.92);
        const resolveClient = deps.clientFor ?? defaultClientForRole;
        const resolved = resolveClient({
          roles: { ...deps.settings.getModelRoles(), ...(payload.faceModel ? { videoPreview: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
          role: "videoPreview",
          getKey: (kind) => deps.secrets.getText(kind),
        });
        const model = await loadRoleModel(resolved.client, payload.faceModel ?? resolved.pick);
        const picks = pickResolutions(model.caps);
        resolution = picks.draftResolution;
        const { art, pick: used } = await submitGuide("videoPreview", join(tmp, "draft-out.mp4"), (builtPrompt || payload.prompt).trim() || "Recast this clip.", resolution);
        draftSha256 = art.sha256;
        const clipPath = await restoreMix(join(tmp, "draft-out.mp4"), join(tmp, "draft-mix.mp4"));
        const saved = await saveClipAsset(deps, job, payload, clipPath, art, "draft", used, resolution);
        generationId = saved.generationId;
        assetId = saved.assetId;
        if (payload.references.some((use) => use.role === "identity")) {
          await enqueueQaJob({
            ownerId: job.ownerId,
            queue: deps.queue,
            generationId: saved.generationId,
            assetId: saved.assetId,
            shotId: null,
            take: payload.qaTake ?? 1,
            sourceJobId: job.id,
            groupId: job.groupId,
          });
        }
        return [{ sha256: art.sha256 }];
      };

      const maskCheckStage = (): StageDef<Inner> => ({
        name: "mask-check",
        maxRetries: 0,
        run: async () => {
          guideFingerprint = fingerprintNow();
          await beat({ checkpoint: { ...asCheckpoint((await deps.queue.get(job.id))?.checkpoint), guideSha256, guideFingerprint } });
          return guideSha256 ? [{ sha256: guideSha256 }] : meshSha256 ? [{ sha256: meshSha256 }] : compositeSha256 ? [{ sha256: compositeSha256 }] : [];
        },
        check: async () => {
          checkPassed = true;
          guideFingerprint = fingerprintNow();
          await persistGuide({ checkPassed: true });
          return { ok: true };
        },
      });

      if (payload.quality !== "export") await preflight();
      const fast = payload.motionGuide === "fast";
      const defs: Array<StageDef<Inner>> = [
        { name: "intake", maxRetries: 0, run: (inner) => inner.ingest() },
        { name: "audio", maxRetries: 0, run: (inner) => inner.audio() },
        { name: "prepare", maxRetries: 0, run: (inner) => inner.prepare() },
      ];
      // The steps that build a motion guide (depth, masks, composite, face mesh) and the scene description are skipped for a
      // one-step model, which works from the clip itself (`RecastModel.direct`). Every other step runs as it always does.
      if (!oneStep) defs.push({ name: "depth", maxRetries: 0, run: (inner) => inner.depth() });
      if (!oneStep && !fast) {
        defs.push(
          { name: "segment", maxRetries: 0, run: (inner) => inner.segment() },
          { name: "composite", maxRetries: 0, run: (inner) => inner.composite() },
        );
      }
      if (!oneStep && (fast || payload.motionGuide === "advanced-face")) {
        defs.push({ name: "landmarks", maxRetries: 0, run: (inner) => inner.landmarks() });
        defs.push({ name: "mesh", maxRetries: 0, run: (inner) => inner.mesh() });
      }
      defs.push({ name: "guide", maxRetries: 0, run: (inner) => inner.guide() });
      defs.push(maskCheckStage());
      if (!oneStep) defs.push({ name: "describe", maxRetries: 0, run: (inner) => inner.describe() });
      defs.push({ name: "prompt", maxRetries: 0, run: (inner) => inner.prompt() });
      if (payload.quality === "draft" && !chunked) defs.push({ name: "draft", maxRetries: 0, run: (inner) => inner.draft() });

      const recastFields = () => ({
        preparedSha256,
        originalAudioSha256,
        vocalsSha256,
        guideSha256,
        guideFingerprint,
      });

      const loadDraftGuide = async () => {
        const mix = await materializeRecastMix({ deps, job, payload, tmp, sourcePath, signal });
        originalAudioSha256 = mix.originalAudioSha256 ?? originalAudioSha256;
        vocalsSha256 = mix.vocalsSha256 ?? vocalsSha256;
        const draft = payload.draftSha256
          ? await findOwnedRecastDraft({ queue: deps.queue, ownerId: job.ownerId, draftSha256: payload.draftSha256 })
          : null;
        const result = (draft?.result as RecastResult | null) ?? null;
        const cp = asCheckpoint(draft?.checkpoint);
        preparedSha256 = cp.preparedSha256 ?? result?.preparedSha256 ?? preparedSha256;
        depthSha256 = cp.depthSha256 ?? depthSha256;
        maskSha256 = cp.maskSha256 ?? maskSha256;
        landmarksSha256 = cp.landmarksSha256 ?? landmarksSha256;
        compositeSha256 = cp.compositeSha256 ?? compositeSha256;
        meshSha256 = cp.meshSha256 ?? meshSha256;
        const sha = result?.guideSha256 ?? cp.guideSha256 ?? null;
        if (!sha) throw new RiffError("invalid_input", "This draft has no saved guide.", "Run a new draft, then try HD again.");
        const art = await deps.artifacts.get(sha);
        if (!art) throw new RiffError("invalid_input", "This draft has no saved guide.", "Run a new draft, then try HD again.");
        await writeObjectFile(deps.storage, art.storageKey, guidePath);
        guideSha256 = sha;
        guideFingerprint = result?.guideFingerprint ?? cp.guideFingerprint ?? fingerprintNow();
        checkPassed = cp.checkPassed === true;
        builtPrompt = (result?.prompt && result.prompt.trim()) || payload.prompt.trim() || builtPrompt;
        await persistGuide();
        await requireGuidePass();
      };

      const finishChunked = async (quality: "draft" | "final") => {
        if (!payload.piecePlan || !payload.identityMap) throw new RiffError("internal", "The piece plan was missing.", "Reshoot.");
        await requireGuidePass();
        if (quality === "final" && (!payload.draftSha256 || !deps.gates?.valid(job.id, "hd", payload.draftSha256))) {
          throw new RiffError("invalid_input", "This draft changed. Run a new draft, then try HD again.", "");
        }
        const role = quality === "final" ? "videoFinal" : "videoPreview";
        const resolved = (deps.clientFor ?? defaultClientForRole)({
          roles: { ...deps.settings.getModelRoles(), ...(payload.faceModel ? { [role]: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
          role,
          getKey: (kind) => deps.secrets.getText(kind),
        });
        const pick = payload.faceModel ?? resolved.pick;
        const model = await loadRoleModel(resolved.client, pick);
        const guideProbe = await probeMedia(guidePath);
        const output = await renderVideoPieces({
          deps, job, ctx, signal, map: payload.identityMap, resumeFrom: payload.pieceResumeFrom, plan: payload.piecePlan, acceptedPieces: payload.acceptedPieces,
          references: payload.referenceSnapshot?.references ?? payload.references,
          prompt: (builtPrompt || payload.prompt).trim() || "Recast this clip.",
          seed: payload.seed ?? null, resolution: payload.resolution, aspectRatio: recastAspectFromSize(guideProbe.width, guideProbe.height), quality,
          recast: true, motionGuide: payload.motionGuide, guidePath, model, pick, client: resolved.client, projectId: payload.projectId, tmp,
          lookLines: await castLooks(), sceneIsRiffs: !payload.prompt.trim(),
          reviewReplacement: quality === "draft" && payload.references.some(use => use.role === "identity") ? async (path, piece, sha) => {
            // Each shot inside the piece is looked at on its own, so a piece whose first shot is right and third is wrong says
            // which one failed. A piece with no cut inside it is one look, as before.
            const referenceSlots = await resolveReferenceSlots({ repository: deps.repository, storage: deps.storage, uses: payload.identityMap!.characters.filter(character => payload.identityMap!.bindings.some(binding => binding.characterKey === character.key)).flatMap(character => character.references), cap: 100 });
            const reviews: Array<{ fromSec: number; toSec: number; review: ReturnType<typeof recastReplacementReview> }> = [];
            const shots = pieceShots(piece);
            for (const [at, shot] of shots.entries()) {
              const whole = shots.length === 1;
              const made = whole ? path : join(tmp, `appearance-${piece.index}-shot-${at}.mp4`);
              if (!whole) await cutVideoPiece(path, made, shot.fromSec, shot.toSec - shot.fromSec, signal);
              const outputFrames = await extractPercentFrames({ inputPath: made, outputDir: join(tmp, `appearance-${piece.index}-${at}`) });
              const sourceWindow = join(tmp, `appearance-source-${piece.index}-${at}.mp4`);
              await cutVideoPiece(sourcePath, sourceWindow, piece.startSec + shot.fromSec, shot.toSec - shot.fromSec, signal);
              const sourceFrames = await extractPercentFrames({ inputPath: sourceWindow, outputDir: join(tmp, `appearance-source-frames-${piece.index}-${at}`) });
              const framePaths = [...outputFrames, ...sourceFrames];
              const frameLabels = [...outputFrames.map((_, i) => `Generated output sample ${i + 1}`), ...sourceFrames.map((_, i) => `Original source sample ${i + 1}: presence and original clothing only`)];
              try {
                const vision = await describeVision({ jobId: job.id, ownerId: job.ownerId, projectId: payload.projectId, role: "qaVision", prompt: `${recastReplacementPrompt(payload.mode, payload.replaceRole)}\n${payload.prompt}`, framePaths, frameLabels, referenceSlots, keepAllImages: true, timeoutMs: 60_000, startedAt: deps.clock.now(), queue: deps.queue, settings: deps.settings, secrets: deps.secrets, storage: deps.storage, usage: deps.usage, ledger: deps.ledger, log: deps.log, clock: deps.clock, heartbeat: beat, sleep: deps.sleep ?? sleep, clientFor: deps.clientFor, checkpointKey: `replacement-${piece.index}-${sha}${whole ? "" : `-shot-${at}`}`, progressLabel: "Checking the replacement" }, signal);
                const score = parseScore(vision.text);
                const others = Number(scoreObject(vision.text, ["others"])?.others);
                reviews.push({ ...shot, review: recastReplacementReview("error" in score ? null : score.identity, deps.settings.getQa().floor, "error" in score ? 0 : score.motion, Number.isFinite(others) ? others : null) });
              } catch (error) {
                if (signal.aborted || (error instanceof RiffError && ["budget", "cancelled"].includes(error.code))) throw error;
                reviews.push({ ...shot, review: recastReplacementReview(null) });
              }
            }
            return worstShotReview(reviews);
          } : undefined,
          mode: payload.mode, replaceRole: payload.replaceRole,
        });
        const raw = join(tmp, "chunked-result.mp4");
        await writeObjectFile(deps.storage, output.art.storageKey, raw);
        const mixed = output.qualityHold
          ? await muxChosenAudio({
              videoPath: output.previewPath ?? raw,
              originalPath,
              vocalsPath,
              audioExport: payload.audioExport,
              outputPath: join(tmp, "chunked-hold-mix.mp4"),
              sourceSec: output.durationSec ?? payload.durationSec,
              audioStartSec: output.pieceStartSec ?? 0,
              signal,
            })
          : await restoreMix(raw, join(tmp, "chunked-mix.mp4"));
        const previous = (await deps.queue.get(job.id))?.checkpoint as { outputIds?: { assetId: string; generationId: string } } | null;
        const outputIds = previous?.outputIds ?? { assetId: newId("asset", deps.clock), generationId: newId("generation", deps.clock) };
        await ctx.heartbeat({ checkpoint: jsonValue({ ...previous, outputIds, guideSha256, guideFingerprint }) });
        const saved = await saveClipAsset(deps, job, payload, mixed, output.art, quality, pick, payload.resolution, outputIds, output.qualityHold ? output.durationSec ?? undefined : undefined, output.qualityHold ? output.pieceStartSec ?? 0 : undefined);
        generationId = saved.generationId;
        assetId = saved.assetId;
        if (quality === "draft" && !output.qualityHold) draftSha256 = output.art.sha256;
        if (quality === "draft" && !output.qualityHold && payload.references.some((use) => use.role === "identity")) {
          await enqueueQaJob({
            ownerId: job.ownerId,
            queue: deps.queue,
            generationId: saved.generationId,
            assetId: saved.assetId,
            shotId: null,
            take: payload.qaTake ?? 1,
            sourceJobId: job.id,
            groupId: job.groupId,
          });
        }
        return { art: output.art, saved, pick, qualityHold: output.qualityHold ?? null, qualityWarnings: output.qualityWarnings ?? [] };
      };

      if (payload.quality === "final") {
        if (!payload.draftSha256 || !deps.gates?.valid(job.id, "hd", payload.draftSha256)) {
          throw new RiffError("invalid_input", "This draft changed. Run a new draft, then try HD again.", "");
        }
        await loadDraftGuide();
        await sourceFaceNeed();
        const resolveClient = deps.clientFor ?? defaultClientForRole;
        const { client, pick } = resolveClient({
          roles: { ...deps.settings.getModelRoles(), ...(payload.faceModel ? { videoFinal: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
          role: "videoFinal",
          getKey: (kind) => deps.secrets.getText(kind),
        });
        const model = await loadRoleModel(client, payload.faceModel ?? pick);
        const picks = pickResolutions(model.caps);
        resolution = picks.finalResolution;
        if (chunked) {
          const out = await finishChunked("final");
          if (out.qualityHold) {
            return {
              draftSha256: payload.draftSha256,
              finalSha256: null,
              ...recastFields(),
              generationId: out.saved.generationId,
              assetId: out.saved.assetId,
              resolution,
              needsYou: true,
              failFrame: null,
              fixes: [],
              prompt: builtPrompt,
              qualityHold: out.qualityHold,
              ...await referenceResult(deps.queue, job.id),
            } satisfies RecastResult;
          }
          return {
            draftSha256: payload.draftSha256,
            finalSha256: out.art.sha256,
            ...recastFields(),
            generationId: out.saved.generationId,
            assetId: out.saved.assetId,
            resolution,
            needsYou: false,
            failFrame: null,
            fixes: [],
            prompt: builtPrompt,
            ...await referenceResult(deps.queue, job.id),
          } satisfies RecastResult;
        }
        let paidOut = await submitGuide("videoFinal", join(tmp, "hd-out.mp4"), (builtPrompt || payload.prompt).trim() || "Recast this clip.", resolution);
        if (picks.needsUpscale) {
          const videoUrl = await linkTmp(deps, job, join(tmp, "hd-out.mp4"), "hd-in.mp4", "video/mp4");
          const upResolved = resolveClient({
            roles: deps.settings.getModelRoles(),
            role: "upscale",
            getKey: (kind) => deps.secrets.getText(kind),
          });
          const upModel = await loadRoleModel(upResolved.client, upResolved.pick);
          const upInput = buildUpscaleInput(upModel.schema, { videoUrl, targetResolution: "1080p" });
          paidOut = await paidArtifact(deps, job, payload, ctx, signal, {
            role: "upscale",
            kind: "video",
            contentType: "video/mp4",
            input: upInput,
            dest: join(tmp, "hd-out.mp4"),
          });
          resolution = "1080p";
        }
        const hdPath = await restoreMix(join(tmp, "hd-out.mp4"), join(tmp, "hd-mix.mp4"));
        const saved = await saveClipAsset(deps, job, payload, hdPath, paidOut.art, "final", paidOut.pick, resolution);
        return {
          draftSha256: payload.draftSha256,
          finalSha256: paidOut.art.sha256,
          ...recastFields(),
          generationId: saved.generationId,
          assetId: saved.assetId,
          resolution,
          needsYou: false,
          failFrame: null,
          fixes: [],
          prompt: ((await deps.queue.get(job.id))?.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot?.prompt ?? builtPrompt,
          ...await referenceResult(deps.queue, job.id),
        } satisfies RecastResult;
      }

      if (payload.quality === "export") {
        if (!payload.draftSha256) throw new RiffError("invalid_input", "Export needs a finished clip.", "Run a draft first.");
        const clip = await deps.artifacts.get(payload.draftSha256);
        if (!clip) throw new RiffError("invalid_input", "Export needs a finished clip.", "Run a draft first.");
        const videoPath = join(tmp, "export-in.mp4");
        await writeObjectFile(deps.storage, clip.storageKey, videoPath);
        const mix = await materializeRecastMix({ deps, job, payload, tmp, sourcePath, signal });
        originalAudioSha256 = mix.originalAudioSha256 ?? originalAudioSha256;
        vocalsSha256 = mix.vocalsSha256 ?? vocalsSha256;
        const outPath = await restoreMix(videoPath, join(tmp, "export-out.mp4"));
        const exported = await deps.artifacts.put(readFileChunks(outPath), {
          kind: "video",
          contentType: "video/mp4",
          inputs: { export: true, audio: payload.audioExport, source: payload.draftSha256 },
          jobId: job.id,
          projectId: payload.projectId,
          quality: "final",
        });
        const saved = await saveClipAsset(deps, job, payload, outPath, exported, "export", null, resolution);
        return {
          draftSha256: payload.draftSha256,
          finalSha256: exported.sha256,
          ...recastFields(),
          generationId: saved.generationId,
          assetId: saved.assetId,
          resolution,
          needsYou: false,
          failFrame: null,
          fixes: [],
          prompt: ((await deps.queue.get(job.id))?.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot?.prompt ?? builtPrompt,
          ...await referenceResult(deps.queue, job.id),
        } satisfies RecastResult;
      }

      // Completed stages are skipped on recovery; rebuild their files from durable artifacts.
      if (boot.stages?.length) {
        const restore = async (sha: string | null | undefined, path: string) => {
          if (!sha) return;
          const art = await deps.artifacts.get(sha);
          if (!art) throw new RiffError("invalid_input", "A saved Recast file was not found.", "Start a new draft.");
          await writeObjectFile(deps.storage, art.storageKey, path);
        };
        for (const [sha, path] of [
          [preparedSha256, preparedPath], [depthSha256, depthPath],
          [compositeSha256, compositePath], [meshSha256, meshPath], [guideSha256, guidePath],
          [originalAudioSha256, originalPath], [vocalsSha256, vocalsPath],
        ] as const) await restore(sha, path);
        if (vocalsSha256 && !existsSync(pitchedPath)) await pitchVocals(vocalsPath, pitchedPath, signal);
        if (maskSha256) {
          const maskFile = join(tmp, "mask-out.png");
          await restore(maskSha256, maskFile);
          await applyMaskFile(maskFile);
        }
        if (landmarksSha256) {
          const landmarksPath = join(tmp, "landmarks.json");
          await restore(landmarksSha256, landmarksPath);
          lastTrack = { ...JSON.parse(await readFile(landmarksPath, "utf8")), landmarksPath } as FaceTrackResult;
        }
        const promptSha = boot.stages.find((stage) => stage.name === "prompt" && stage.state === "done")?.artifacts[0];
        if (promptSha) {
          const path = join(tmp, "prompt.txt");
          await restore(promptSha, path);
          builtPrompt = await readFile(path, "utf8");
        }
      }
      const snaps = await runPipeline(defs, {
        inner: { ingest, audio, prepare, landmarks, depth, segment, composite, describe, prompt, draft, mesh, guide },
        jobId: job.id,
        signal,
        checkpoint: async (): Promise<PipelineCheckpoint | null> => {
          const current = await deps.queue.get(job.id);
          const cp = asCheckpoint(current?.checkpoint);
          if (cp.stages?.length) return { stages: cp.stages as PipelineCheckpoint["stages"] };
          return null;
        },
        saveCheckpoint: async (pipe) => {
          const current = await deps.queue.get(job.id);
          const prev = asCheckpoint(current?.checkpoint);
          await beat({ checkpoint: { ...prev, stages: pipe.stages } });
        },
        log: async (entry) => {
          deps.log.append({
            jobId: job.id,
            projectId: payload.projectId,
            actor: "runner",
            action: entry.action,
            stage: entry.stage,
            detail: entry.detail ?? {},
          });
        },
        reserveRetry: async () => {
          await deps.ledger.reserve({
            jobId: job.id,
            projectId: payload.projectId,
            kind: "retry",
            caps: deps.settings.getBudget(),
          });
        },
      });

      const blocked = snaps.find((s) => s.state === "needs_you");
      let qualityHold: RecastResult["qualityHold"] = null;
      let qualityWarnings: RecastResult["qualityWarnings"] = [];
      if (!blocked && chunked && payload.quality === "draft") {
        if (occupancyMaskPath && payload.identityMap) {
          try {
            const hydrated = await hydrateIdentityMap(payload.identityMap, deps.dataDir);
            const attached = await attachRecastOccupancy({ map: hydrated, maskPath: occupancyMaskPath, dataDir: deps.dataDir, tmp, signal });
            const compact = compactIdentityMap(attached);
            payload = assertRecastPayload({
              ...payload,
              identityMap: attached,
              referenceSnapshot: {
                ...(payload.referenceSnapshot ?? { references: payload.references, prompt: payload.prompt, legend: "" }),
                identityMap: compact,
              },
            });
            const previous = asCheckpoint((await deps.queue.get(job.id))?.checkpoint) as RecastCheckpoint & { identityMap?: IdentityMap; referenceSnapshot?: import("@riff/core").ReferenceSnapshot };
            await beat({
              checkpoint: {
                ...previous,
                identityMap: compact,
                referenceSnapshot: { ...(previous.referenceSnapshot ?? payload.referenceSnapshot), identityMap: compact },
              },
            });
          } catch {
            // Face tracks stay; occupancy remains unknown rather than inventing an exit.
          }
        }
        const out = await finishChunked("draft");
        qualityHold = out.qualityHold ?? null;
        qualityWarnings = out.qualityWarnings;
        if (!qualityHold) draftSha256 = out.art.sha256;
      }
      await label(null, 1);
      const result: RecastResult = {
        draftSha256,
        finalSha256: null,
        ...recastFields(),
        generationId,
        assetId,
        resolution,
        needsYou: Boolean(blocked) || Boolean(qualityHold),
        failFrame,
        fixes,
        prompt: ((await deps.queue.get(job.id))?.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot?.prompt ?? builtPrompt,
        qualityHold,
        qualityWarnings,
        ...await referenceResult(deps.queue, job.id),
      };
      return jsonValue(result);
    } catch (error) {
      // The model's own refusal of the source clip (a shot longer than it takes, a length it does not take), said plainly
      // and pointing to the Editor. A refused run is not billed: its hold is given back like any failed run.
      if (isRiffError(error, "provider_rejected")) {
        const plain = recastSourceRefusal(error.message, payload.faceModel ? REPLICATE_CLIP_LIMITS[payload.faceModel.id]?.shotMax ?? null : null);
        if (plain) throw new RiffError("provider_rejected", plain.message, plain.hint, { cause: error });
      }
      throw error;
    } finally {
      await removeDir(tmp);
    }
  };
}

async function splitStems(
  deps: RecastHandlerDeps,
  job: ClaimedJob,
  payload: RecastPayload,
  ctx: WorkerCtx,
  originalPath: string,
  tmp: string,
  signal: AbortSignal,
): Promise<string | null> {
  const resolveClient = deps.clientFor ?? defaultClientForRole;
  const { client, pick } = resolveClient({
    roles: deps.settings.getModelRoles(),
    role: "stemSplit",
    getKey: (kind) => deps.secrets.getText(kind),
  });
  const model = await loadRoleModel(client, pick);
  const stemKey = `tmp/${job.id.toLowerCase()}/mix-float.wav`;
  await putObjectFile(deps.storage, stemKey, originalPath, "audio/wav");
  const audioUrl = await assetLink({ storage: deps.storage, storageKey: stemKey, assetId: "original" });
  const input = buildStemInput(model.schema, { audioUrl });
  const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();
  let lastPath: string | null = null;
  const paid = await runPaid(
    { jobId: job.id, projectId: payload.projectId, role: "stemSplit", inputs: input },
    {
      timeoutMs: job.timeoutMs,
      startedAt,
      now: () => deps.clock.now(),
      sleep: deps.sleep ?? sleep,
      submit: (requestId) =>
        client.submit({ version: model.versionId ?? pick.id, model: pick.id, input: input as Record<string, unknown>, idempotencyKey: requestId }, signal),
      get: (id, jobUrls, getSignal) => client.getPrediction(id, getSignal ?? signal, jobUrls),
      cancel: (id, jobUrls, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), jobUrls),
      streamOutputs: async (urls) => {
        const arts: Artifact[] = [];
        for (const url of urls.slice(0, 1)) {
          const got = await client.streamUrl(url, signal);
          arts.push(
            await deps.artifacts.put(got.body, {
              kind: "audio",
              contentType: got.contentType || "audio/mpeg",
              inputs: input,
              jobId: job.id,
              projectId: payload.projectId,
            }),
          );
        }
        if (arts[0]) {
          lastPath = join(tmp, "stems-out.wav");
          await writeObjectFile(deps.storage, arts[0].storageKey, lastPath);
        }
        const paid: PaidArtifact[] = arts.map((a) => ({ key: a.storageKey, bytes: a.bytes, contentType: a.contentType }));
        return paid;
      },
      reserve: async () => {
        const row = await deps.ledger.reserve({
          jobId: job.id,
          projectId: payload.projectId,
          caps: deps.settings.getBudget(),
          provider: pick.provider,
          upToMicroUsd: listedCallCost({ pick, modelRates: model.rates, units: 1 }),
        });
        return { id: row.id };
      },
      settle: async (callId, cost, predictionId) => {
        await deps.ledger.settle(callId, cost, predictionId);
      },
      release: async (callId) => {
        await deps.ledger.release(callId);
      },
      checkpoint: async () => {
        const current = await deps.queue.get(job.id);
        const cp = asCheckpoint(current?.checkpoint);
        if (cp.predictionRole && cp.predictionRole !== "stemSplit") return null;
        if (cp.predictionRole === "stemSplit" || cp.requestId || cp.predictionId) return readPaidCheckpoint(cp);
        return null;
      },
      saveCheckpoint: async (cp: PaidCheckpoint) => {
        const current = await deps.queue.get(job.id);
        const prev = asCheckpoint(current?.checkpoint);
        await ctx.heartbeat({ checkpoint: jsonValue({ ...prev, ...cp, predictionRole: "stemSplit" }) });
      },
      log: async (entry) => {
        deps.log.append({
          jobId: job.id,
          projectId: payload.projectId,
          actor: "runner",
          action: entry.action,
          stage: entry.stage ?? "audio",
          detail: entry.detail ?? {},
        });
      },
    },
    signal,
  );
  await recordCharge(
    deps.usage,
    paidWithEstimate({
      userId: job.ownerId,
      jobId: job.id,
      role: "stemSplit",
      pick,
      result: paid,
      modelRates: model.rates,
      units: 1,
      unit: "request",
    }),
  );
  return lastPath;
}

async function linkTmp(
  deps: RecastHandlerDeps,
  job: ClaimedJob,
  path: string,
  name: string,
  contentType: string,
): Promise<string> {
  const key = `tmp/${job.id.toLowerCase()}/${name}`;
  await putObjectFile(deps.storage, key, path, contentType);
  return assetLink({ storage: deps.storage, storageKey: key, assetId: name });
}

async function paidArtifact(
  deps: RecastHandlerDeps,
  job: ClaimedJob,
  payload: RecastPayload,
  ctx: WorkerCtx,
  signal: AbortSignal,
  opts: {
    role: ModelRole;
    kind: ArtifactKind;
    contentType: string;
    input: Json;
    dest: string;
    need?: VisualNeed;
    video?: Parameters<typeof buildRecastVideoInput>[1];
  },
): Promise<{ art: Artifact; pick: RolePick }> {
  const resolveClient = deps.clientFor ?? defaultClientForRole;
  const resolved = resolveClient({
    roles: { ...deps.settings.getModelRoles(), ...((opts.role === "videoPreview" || opts.role === "videoFinal") && payload.faceModel ? { [opts.role]: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
    role: opts.role,
    getKey: (kind) => deps.secrets.getText(kind),
  });
  const client = resolved.client;
  let pick = (opts.role === "videoPreview" || opts.role === "videoFinal") ? payload.faceModel ?? resolved.pick : resolved.pick;
  let model = await loadRoleModel(client, pick);
  const need = opts.need ?? { identity: [] };
  const checkpointSnapshot = ((await deps.queue.get(job.id))?.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot;
  let savedSnapshot = checkpointSnapshot ?? payload.referenceSnapshot;
  const priorLegend = savedSnapshot?.legend;
  if (payload.rejectedFaceModels?.length) savedSnapshot = undefined;
  need.splitStyle = savedSnapshot?.splitStyle;
  let frozenRefs: import("@riff/core").ReferenceUse[] = [];
  if (opts.need) {
    const prepared = await prepareReferences({ repository: deps.repository, storage: deps.storage, uses: checkpointSnapshot?.references ?? (payload.quality === "final" ? payload.referenceSnapshot?.references : undefined) ?? payload.references, cap: 100, snapshot: savedSnapshot, allowEmpty: true });
    need.identity = prepared.slots;
    frozenRefs = prepared.references;
    savedSnapshot = prepared.snapshot;
    need.splitStyle = savedSnapshot?.splitStyle;
  }
  const videoRole = opts.role === "videoPreview" || opts.role === "videoFinal";
  const offered = rosterModels(deps.settings.getModelRoster(), opts.role);
  const routed = videoRole && payload.faceModel
    ? (assertVideoModel(model, pick, { visual: need, quality: payload.quality === "final" ? "final" : "draft", durationSec: opts.video?.durationSec, allowSplit: Boolean(payload.piecePlan), requireSeed: false }), { pick, model, note: null })
    : await ensureFaceCapable({ role: opts.role, client, pick, model, need, rejectedIds: payload.rejectedFaceModels, offered });
  pick = routed.pick;
  model = routed.model;
  if (payload.faceNote || routed.note) {
    deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", detail: { message: payload.faceNote ?? routed.note } });
  }
  const weighted = videoRole ? { pick, model } : await ensureWeightCapable({ role: opts.role, client, pick, model, need, rejectedIds: payload.rejectedFaceModels, offered });
  pick = weighted.pick;
  model = weighted.model;
  if (opts.role === "videoPreview" || opts.role === "videoFinal") {
    const prior = (await deps.queue.get(job.id))?.checkpoint as Record<string, unknown> | null;
    await ctx.heartbeat({ checkpoint: jsonValue({ ...prior, faceModel: pick.id, faceProvider: pick.provider, faceNote: payload.faceNote ?? routed.note ?? null }) });
  }
  if (!("style_reference_images" in inputProps(model.schema))) need.splitStyle = false;
  const semantics = assertReferenceSemantics(model.schema, need.identity);
  need.identity = semantics.slots;
  if (semantics.note) {
    deps.log.append({
      jobId: job.id,
      projectId: payload.projectId,
      actor: "runner",
      action: "note",
      detail: { message: semantics.note },
    });
  }
  let input: Record<string, Json>;
  if (opts.video) {
    input = buildRecastVideoInput(model.schema, {
      ...opts.video,
      modelId: pick.id,
      slots: need.identity,
      splitStyle: savedSnapshot?.splitStyle,
      legend: savedSnapshot?.legend,
    }) as Record<string, Json>;
  } else {
    input = { ...(opts.input as Record<string, Json>) };
    if (need.identity.length) assignIdentityImages(input, inputProps(model.schema), need.identity, savedSnapshot?.splitStyle);
  }
  if (typeof input.prompt === "string") input.prompt = withoutReferenceLegend(input.prompt, priorLegend);
  if (need.identity.length) {
    const snapshot = snapshotReferences(model, frozenRefs, need.identity, savedSnapshot?.prompt ?? String(input.prompt ?? ""), savedSnapshot);
    input.prompt = snapshot.prompt;
    bindReferencePrompt(input, model.schema, need.identity, 4000, snapshot.legend);
    snapshot.prompt = String(input.prompt);
    const previous = (await deps.queue.get(job.id))?.checkpoint as Record<string, unknown> | null;
    await ctx.heartbeat({ checkpoint: jsonValue({ ...previous, referenceSnapshot: snapshot }) });
  }
  input = constrainVideoInput(pick.id, input, model.schema) as Record<string, Json>;
  if (videoRole) assertRecastVideoRequest(input);
  const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();
  let art: Artifact | null = null;
  assertInputFits(model.schema, input);
  const isVideo = opts.role === "videoPreview" || opts.role === "videoFinal";
  // One price for the hold before the call and the estimate after it: the seconds the input asks for, and the source's.
  const callPrice = {
    pick,
    modelRates: model.rates,
    ...(isVideo ? { resolution: opts.video?.resolution ?? payload.resolution, inputDurationSec: payload.durationSec, billsInput: videoInputSecondsBilled(model.schema) } : {}),
    units: isVideo ? Number(input.duration ?? input.seconds ?? payload.durationSec) : 1,
  };
  const paid = await runPaid(
    { jobId: job.id, projectId: payload.projectId, role: opts.role, inputs: input },
    {
      timeoutMs: job.timeoutMs,
      startedAt,
      now: () => deps.clock.now(),
      sleep: deps.sleep ?? sleep,
      submit: (requestId) =>
        client.submit(
          {
            version: model.versionId ?? pick.id,
            model: pick.id,
            route:
              opts.role === "videoPreview" ||
              opts.role === "videoFinal" ||
              opts.role === "depth" ||
              opts.role === "segment" ||
              visualRoute(need) === "visual"
                ? "visual"
                : "standard",
            input: input as Record<string, unknown>,
            idempotencyKey: requestId,
            ...(videoRole ? { outputShape: { durationSec: opts.video?.durationSec ?? payload.durationSec } } : {}),
          },
          signal,
        ),
      get: (id, jobUrls, getSignal) => client.getPrediction(id, getSignal ?? signal, jobUrls),
      cancel: (id, jobUrls, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), jobUrls),
      streamOutputs: async (urls) => {
        const arts: Artifact[] = [];
        for (const url of urls.slice(0, 1)) {
          const got = await client.streamUrl(url, signal);
          arts.push(
            await deps.artifacts.put(got.body, {
              kind: opts.kind,
              contentType: got.contentType || opts.contentType,
              inputs: input,
              jobId: job.id,
              projectId: payload.projectId,
            }),
          );
        }
        art = arts[0] ?? null;
        if (art) await writeObjectFile(deps.storage, art.storageKey, opts.dest);
        return arts.map((a) => ({ key: a.storageKey, bytes: a.bytes, contentType: a.contentType }));
      },
      reserve: async () => {
        const row = await deps.ledger.reserve({
          jobId: job.id,
          projectId: payload.projectId,
          caps: deps.settings.getBudget(),
          provider: pick.provider,
          upToMicroUsd: listedCallCost(callPrice),
        });
        return { id: row.id };
      },
      settle: async (callId, cost, predictionId) => {
        await deps.ledger.settle(callId, cost, predictionId);
      },
      release: async (callId) => {
        await deps.ledger.release(callId);
      },
      checkpoint: async () => {
        const current = await deps.queue.get(job.id);
        const cp = asCheckpoint(current?.checkpoint);
        if (cp.predictionRole && cp.predictionRole !== opts.role) return null;
        if (cp.predictionRole === opts.role || cp.requestId || cp.predictionId) return readPaidCheckpoint(cp);
        return null;
      },
      saveCheckpoint: async (cp: PaidCheckpoint) => {
        const current = await deps.queue.get(job.id);
        const prev = asCheckpoint(current?.checkpoint);
        await ctx.heartbeat({ checkpoint: jsonValue({ ...prev, ...cp, predictionRole: opts.role }) });
      },
      log: async (entry) => {
        deps.log.append({
          jobId: job.id,
          projectId: payload.projectId,
          actor: "runner",
          action: entry.action,
          stage: entry.stage ?? opts.role,
          detail: entry.detail ?? {},
        });
      },
    },
    signal,
  );
  await recordCharge(
    deps.usage,
    paidWithEstimate({
      userId: job.ownerId,
      jobId: job.id,
      role: opts.role,
      result: paid,
      ...callPrice,
      modelRates: model.rates,
      unit: isVideo ? "second" : "request",
    }),
  );
  if (!art) throw new RiffError("internal", "The model did not return a file.", "Reshoot.");
  return { art, pick };
}

async function materializeRecastMix(opts: {
  deps: RecastHandlerDeps;
  job: ClaimedJob;
  payload: RecastPayload;
  tmp: string;
  sourcePath: string;
  signal: AbortSignal;
}): Promise<{ originalAudioSha256: string | null; vocalsSha256: string | null }> {
  const originalPath = join(opts.tmp, "original.m4a");
  const vocalsPath = join(opts.tmp, "vocals.wav");
  let originalAudioSha256: string | null = null;
  let vocalsSha256: string | null = null;
  if (opts.payload.draftSha256) {
    const draft = await findOwnedRecastDraft({
      queue: opts.deps.queue,
      ownerId: opts.job.ownerId,
      draftSha256: opts.payload.draftSha256,
    });
    const result = (draft?.result as RecastResult | null) ?? null;
    originalAudioSha256 = result?.originalAudioSha256 ?? null;
    vocalsSha256 = result?.vocalsSha256 ?? null;
    if (originalAudioSha256 && !existsSync(originalPath)) {
      const art = await opts.deps.artifacts.get(originalAudioSha256);
      if (art) await writeObjectFile(opts.deps.storage, art.storageKey, originalPath);
    }
    if (vocalsSha256 && !existsSync(vocalsPath)) {
      const art = await opts.deps.artifacts.get(vocalsSha256);
      if (art) await writeObjectFile(opts.deps.storage, art.storageKey, vocalsPath);
    }
  }
  if (!existsSync(originalPath)) {
    const probe = await probeMedia(opts.sourcePath);
    if (probe.hasAudio) await extractOriginalAudio(opts.sourcePath, originalPath, opts.signal);
  }
  if (!existsSync(vocalsPath) && existsSync(originalPath)) {
    await pitchVocals(originalPath, vocalsPath, opts.signal);
  }
  return { originalAudioSha256, vocalsSha256 };
}

function modelRef(pick: RolePick | null, fallback: string): string {
  return pick?.id || fallback;
}

async function saveClipAsset(
  deps: RecastHandlerDeps,
  job: ClaimedJob,
  payload: RecastPayload,
  clipPath: string,
  art: Artifact,
  quality: "draft" | "final" | "export",
  pick: RolePick | null,
  usedResolution: string | null,
  reserved?: { assetId: string; generationId: string },
  expectedSec?: number,
  previewStartSec?: number,
): Promise<{ generationId: string; assetId: string }> {
  const probe = await probeMedia(clipPath);
  assertVideoOutput(probe, {
    contentType: art.contentType,
    durationSec: expectedSec ?? payload.durationSec,
    maxDurationSec: longestClipSec(null, expectedSec ?? payload.durationSec),
  });
  const assetId = reserved?.assetId ?? newId("asset", deps.clock);
  const assetKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.mp4`;
  const stored = await putObjectFile(deps.storage, assetKey, clipPath, art.contentType || "video/mp4");
  let posterKey: string | null = null;
  const posterPath = `${clipPath}.poster.png`;
  try {
    if (await extractPoster(clipPath, posterPath)) {
      posterKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/poster.png`;
      await putObjectFile(deps.storage, posterKey, posterPath, "image/png");
    }
  } catch { posterKey = null; }
  await deps.repository.saveAsset({
    id: assetId,
    ownerId: job.ownerId,
    ...(previewStartSec !== undefined && expectedSec !== undefined ? { name: `Recast partial · source ${previewStartSec.toFixed(2)}–${(previewStartSec + expectedSec).toFixed(2)} s` } : {}),
    kind: "video",
    source: "generated",
    storageKey: stored.key,
    contentType: stored.contentType,
    bytes: stored.bytes,
    width: probe.width,
    height: probe.height,
    durationSec: probe.durationSec,
    posterKey,
    createdAt: iso(deps.clock.now()),
  });
  const generationId = reserved?.generationId ?? newId("generation", deps.clock);
  await deps.repository.saveGeneration({
    id: generationId,
    ownerId: job.ownerId,
    kind: "video",
    prompt: payload.prompt,
    model: modelRef(pick, quality === "export" ? "export" : payload.prompt),
    params: {
      resolution: usedResolution || payload.resolution,
      quality,
      mode: payload.mode,
      motionGuide: payload.motionGuide,
      audioExport: payload.audioExport,
      ...(previewStartSec !== undefined && expectedSec !== undefined ? { partial: true, sourceStartSec: previewStartSec, sourceEndSec: previewStartSec + expectedSec } : {}),
    },
    references: payload.references,
    jobId: job.id,
    outputAssetId: assetId,
    seed: null,
    sourceAssetId: payload.sourceAssetId,
    recastMode: payload.mode,
    motionGuide: payload.motionGuide,
    draftSha256: art.sha256,
    createdAt: iso(deps.clock.now()),
  });
  return { generationId, assetId };
}

async function referenceResult(queue: JobQueue, id: string): Promise<{ referenceSnapshot?: import("@riff/core").ReferenceSnapshot }> {
  const snapshot = ((await queue.get(id))?.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot;
  return snapshot ? { referenceSnapshot: snapshot } : {};
}
