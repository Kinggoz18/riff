import { bindQueuedVideoPieces } from "../../jobs/input-review.js";
import { lastFrameNeeds, lastFrameUnclear } from "../../vision/last-frame.js";
import { sendSavedVoices } from "../../voice/send-voices.js";
import { renderVideoPieces, pieceTotals, type PieceCheckpoint } from "./video-pieces.js";
import { crowdedPictures, framesHaveFaces } from "../../face-track/inputs.js";
import { prepareReferences, bindPreparedReferences, hideNamesIn, withoutReferenceLegend } from "./reference-snapshot.js";
import { mkdir, readFile } from "node:fs/promises";
import { ensureLayoutAsset } from "../../blocking/stage.js";
import { join } from "node:path";
import { facesIn,
  assertInputFits,
  applyLook,
  videoReferenceRoom, withShotsAsTold, referencesWithEndFrame, sendsFramesAlone, picturesBeforeReferences, lookFromLastFrame, productFromFirstFrame,
  compactIdentityMap,
  assertVideoPayload,
  assertVideoModel,
  buildUpscaleInput,
  ENLARGED_TO,
  assertReferenceSemantics,
  buildVideoInput,
  cameraCap,
  GENERATE_PROMPT_MAX,
  prefixLooks,
  iso,
  inputProps,
  liveProviderAllowed,
  ensureFaceCapable,
  rosterModels,
  capHint,
  loadRoleModel,
  longestClipSec,
  splitModelRef,
  newId,
  pickResolutions,
  readPaidCheckpoint,
  RiffError,
  runPaid,
  runPipeline,
  VIDEO_PROMPT_MAX,
  videoRoleForQuality,
  visualRoute,
  videoSettingsForModel,
  videoInputSecondsBilled,
  type Artifact,
  type ClaimedJob,
  type Clock,
  type HashFactory,
  type JobQueue,
  type PaidArtifact,
  type PaidCheckpoint,
  type PipelineCheckpoint,
  type Repository,
  type StageDef,
  type Storage,
  type UsageMeter,
  type VideoCheckpoint,
  type VideoResult,
  heldAngles,
  heldDrawings,
  shotCraft,
  styleProfile,
} from "@riff/core";
import { listedCallCost, paidWithEstimate, recordCharge } from "../../usage/record.js";
import { clientForRole as defaultClientForRole } from "../../provider/for-role.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import type { GateStore } from "../../ledger/gates.js";
import { extractLastFrame, extractPoster, probeMedia, type ProbeInfo } from "../../ffmpeg/poster.js";
import { extractChainFrame } from "../../ffmpeg/chain-frame.js";
import { holdDrawings } from "../../ffmpeg/drawings.js";
import { assertVideoOutput } from "../../ffmpeg/validate.js";
import { jobTmpDir, putObjectFile, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { enqueueChainedShot } from "../../jobs/chain-api.js";
import { staleRun, stoppedRun } from "../../jobs/stale-run.js";
import { enqueueQaJob } from "../../jobs/qa-api.js";
import { enqueueTagJob } from "../../jobs/tag-api.js";
import { mergeStylePackUse, resolveStylePhrase, stylePackReferenceUse } from "../../jobs/style-api.js";
import { assetLink, resolveAvatarLooks } from "./input-urls.js";
import { savedAs } from "../saved-as.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type VideoHandlerDeps = {
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  artifacts: import("@riff/core").ArtifactStore;
  repository: Repository;
  usage: UsageMeter;
  gates: GateStore;
  ledger: Ledger;
  log: AgentLog;
  dataDir: string;
  clock: Clock;
  hash: HashFactory;
  clientFor?: typeof defaultClientForRole;
  sleep?: typeof sleep;
  /** The saved voices of the cast: each speaker's goes with their talking takes. */
  voices?: import("../../voice/voice-store.js").VoiceStore;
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

function asCheckpoint(raw: unknown): VideoCheckpoint {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return raw as VideoCheckpoint;
}

function paidForRole(raw: unknown, role: string): PaidCheckpoint | null {
  const cp = asCheckpoint(raw);
  if (cp.predictionRole && cp.predictionRole !== role) return null;
  if (cp.predictionRole === role || cp.requestId || cp.predictionId) return readPaidCheckpoint(cp);
  return null;
}

async function stillUrl(deps: VideoHandlerDeps, assetId: string | null, label: string): Promise<string | undefined> {
  if (!assetId) return undefined;
  const asset = await deps.repository.getAsset(assetId);
  if (!asset) throw new RiffError("invalid_input", `${label} was not found.`, "Upload it again.");
  return assetLink({ storage: deps.storage, storageKey: asset.storageKey, assetId });
}

type Inner = {
  render: () => Promise<Array<{ sha256: string }>>;
  upscale: () => Promise<Array<{ sha256: string }>>;
};

export function createVideoHandler(getDeps: () => VideoHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    let payload = assertVideoPayload(job.payload);
    payload.identityMap ??= payload.referenceSnapshot?.identityMap;
    payload.faceModel ??= asCheckpoint(job.checkpoint).videoModel;
    if (payload.routingError) throw new RiffError("invalid_input", payload.routingError.message, payload.routingError.hint);
    const deps = getDeps();
    if (liveProviderAllowed()) deps.artifacts.requireRemote();
    const tmp = jobTmpDir(deps.dataDir, job.id);
    await mkdir(tmp, { recursive: true });
    try {
      payload = assertVideoPayload(await bindQueuedVideoPieces({
        payload, checkpoint: job.checkpoint, jobId: job.id,
        input: { ...payload, quality: payload.quality, model: payload.faceModel?.id, motionGuide: payload.motionGuide, sourceAssetId: payload.motionGuide?.clipAssetId },
        roles: deps.settings.getModelRoles(), repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, ownerId: job.ownerId, getKey: kind => deps.secrets.getText(kind),
      }));
      if (payload.piecePlan) {
        const previous = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
        const hb = await ctx.heartbeat({ checkpoint: { ...previous, piecePlan: payload.piecePlan, identityMap: payload.identityMap ? compactIdentityMap(payload.identityMap) : undefined, seed: payload.seed } });
        if (hb.cancelRequested) throw CANCELLED();
      }
      const role = videoRoleForQuality(payload.quality === "final" ? "final" : "draft");
      const resolveClient = deps.clientFor ?? defaultClientForRole;
      const resolved = resolveClient({
        roles: { ...deps.settings.getModelRoles(), ...(payload.faceModel ? { [role]: `${payload.faceModel.provider}:${payload.faceModel.id}` } : {}) },
        role,
        getKey: (kind) => deps.secrets.getText(kind),
      });
      const client = resolved.client;
      let pick = payload.faceModel ?? (payload.model && (payload.faceNote || payload.rejectedFaceModels?.length) ? { ...resolved.pick, ...splitModelRef(payload.model) } : resolved.pick);
      let model = await loadRoleModel(client, pick);
      const startUrl = await stillUrl(deps, payload.startImageAssetId, "The start frame");
      const lastUrl = await stillUrl(deps, payload.lastImageAssetId, "The last frame");
      // A blocked take draws its layout clip once, before any paid call. The draft's clip is reused for HD and reshoots of the same scene.
      let layoutAssetId: string | null = null;
      if (payload.layout) {
        const made = await ensureLayoutAsset({ layout: payload.layout, ownerId: job.ownerId, existingAssetId: asCheckpoint(job.checkpoint).layoutAssetId ?? null, repository: deps.repository, storage: deps.storage, clock: deps.clock, tmp, signal });
        layoutAssetId = made.assetId;
        if (made.drawn || asCheckpoint(job.checkpoint).layoutAssetId !== made.assetId) {
          const prior = (await deps.queue.get(job.id))?.checkpoint as Record<string, unknown> | null;
          await ctx.heartbeat({ checkpoint: { ...prior, layoutAssetId: made.assetId } });
        }
      }
      const guideUrl = await stillUrl(deps, layoutAssetId ?? payload.motionGuide?.clipAssetId ?? null, layoutAssetId ? "The layout clip" : "The motion clip");
      const packUse = await stylePackReferenceUse({
        id: payload.stylePresetId,
        ownerId: job.ownerId,
        repository: deps.repository,
      });
      const checkpointSnapshot = (job.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot;
      const uses = payload.quality === "final" && payload.referenceSnapshot ? payload.referenceSnapshot.references : checkpointSnapshot?.references ?? mergeStylePackUse(payload.references, packUse);
      const candidateSnapshot = checkpointSnapshot ?? payload.referenceSnapshot;
      // A draft gets as many pictures as its model takes, chosen fairly across the cast; HD and reshoots keep the draft's.
      // A model that takes a first and a last frame but no reference pictures beside them is sent the two frames alone: they
      // already show who is in the shot. Sent all of them, the clip was refused by the model.
      // So is a planned shot on a model that takes no reference pictures at all: its frames show its cast (`sendsFramesAlone`).
      const besideFrames = startUrl && lastUrl ? referencesWithEndFrame(model) : null;
      const framesOnly = besideFrames === 0 || sendsFramesAlone(model, { startUrl, guideUrl, framesShowCast: payload.framesShowCast });
      const room = Math.min(payload.quality === "final" ? Infinity : videoReferenceRoom(model, Boolean(guideUrl)), besideFrames ?? Infinity);
      const preparedRefs = await prepareReferences({ repository: deps.repository, storage: deps.storage, uses: framesOnly ? [] : uses, cap: Number.isFinite(room) ? room : Number.MAX_SAFE_INTEGER, snapshot: payload.rejectedFaceModels?.length || besideFrames !== null || framesOnly ? undefined : candidateSnapshot, ...(framesOnly ? { allowEmpty: true } : {}), crowded: crowdedPictures({ repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, tmp }) });
      let savedSnapshot = preparedRefs.snapshot;
      const slots = preparedRefs.slots;
      const need = {
        // A drawn film's pictures are drawn in its style: not real faces, so not looked at for them.
        hasPhotorealFace: styleProfile(payload.stylePresetId).realFaces && await framesHaveFaces({ assetIds: [payload.startImageAssetId, payload.lastImageAssetId], repository: deps.repository, storage: deps.storage, dataDir: deps.dataDir, tmp }),
        ...(styleProfile(payload.stylePresetId).realFaces ? {} : { drawnCast: true }),
        identity: slots, splitStyle: savedSnapshot?.splitStyle,
        startUrl,
        lastUrl,
        guideUrl,
        requested: preparedRefs.references.length > 0 || Boolean(startUrl || lastUrl),
      };
      const routed = payload.faceModel
        ? (assertVideoModel(model, pick, { visual: need, quality: payload.quality, durationSec: payload.durationSec, allowSplit: Boolean(payload.piecePlan) }), { pick, model, note: null })
        : await ensureFaceCapable({ role, client, pick, model, need, rejectedIds: payload.rejectedFaceModels, offered: rosterModels(deps.settings.getModelRoster(), role) });
      pick = routed.pick;
      model = routed.model;
      if (payload.faceNote || routed.note) {
        deps.log.append({
          jobId: job.id,
          projectId: payload.projectId,
          actor: "runner",
          action: "note",
          detail: { message: payload.faceNote ?? routed.note },
        });
      }
      if (!("style_reference_images" in inputProps(model.schema))) {
        need.splitStyle = false;
        if (savedSnapshot) savedSnapshot = { ...savedSnapshot, splitStyle: false };
        preparedRefs.snapshot = savedSnapshot;
      }
      need.identity = slots;
      const weighted = { pick, model };
      pick = weighted.pick;
      model = weighted.model;
      payload = assertVideoPayload({ ...payload, ...videoSettingsForModel(pick.id, { ...payload, resolution: payload.resolution }, Boolean(need.identity.length), model.schema), ...(payload.piecePlan ? { durationSec: payload.durationSec } : {}) });
      const routingCheckpoint = (await deps.queue.get(job.id))?.checkpoint as Record<string, unknown> | null;
      await ctx.heartbeat({ checkpoint: { ...routingCheckpoint, videoModel: pick, faceModel: pick.id, faceProvider: pick.provider, faceNote: payload.faceNote ?? routed.note } });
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
      if (!payload.piecePlan && model.caps.durationMin !== null && payload.durationSec < model.caps.durationMin) {
        throw new RiffError("provider_rejected", "The model did not accept those settings.", "Pick a length and size it supports.");
      }
      if (!payload.piecePlan && model.caps.durationMax !== null && payload.durationSec > model.caps.durationMax) {
        throw new RiffError("provider_rejected", "The model did not accept those settings.", "Pick a length and size it supports.");
      }
      const cap = cameraCap(model.caps.promptMax, payload.shotId ? VIDEO_PROMPT_MAX : GENERATE_PROMPT_MAX);
      const looks = await resolveAvatarLooks({ repository: deps.repository, uses: payload.references });
      const styleText = await resolveStylePhrase({ id: payload.stylePresetId, repository: deps.repository });
      const sent = (payload.quality === "final" ? savedSnapshot?.prompt : (job.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot?.prompt) ?? applyLook(prefixLooks(looks, withoutReferenceLegend(payload.prompt, candidateSnapshot?.legend)), payload.cameraPresetId, styleText, cap, payload.lookPresetId ?? null);
      preparedRefs.slots = need.identity;
      const before = picturesBeforeReferences(model.schema, { start: Boolean(startUrl), end: Boolean(lastUrl) });
      const shown = (text: string) => (framesOnly ? productFromFirstFrame(lastUrl ? lookFromLastFrame(text) : text) : text);
      const hidden = await hideNamesIn({ repository: deps.repository, uses: preparedRefs.references, shotId: payload.shotId, model, slots: need.identity, before, prompt: withoutReferenceLegend(withoutReferenceLegend(shown(sent), candidateSnapshot?.legend), savedSnapshot?.legend) });
      // The lines Riff added, with names swapped for picture labels exactly as in the prompt, so the last step can find and
      // drop them if the swap and the legend made the prompt too long.
      const SPLIT = "\n\u241e\n";
      const addedLines = payload.compile?.droppable ?? payload.compile?.added ?? [];
      const droppable = addedLines.length ? (await hideNamesIn({ repository: deps.repository, uses: preparedRefs.references, shotId: payload.shotId, model, slots: need.identity, before, prompt: shown(addedLines.join(SPLIT)) })).split(SPLIT) : [];
      const bound = await bindPreparedReferences({ prepared: preparedRefs, repository: deps.repository, storage: deps.storage, model, need, prompt: hidden, hideNames: true, use: { faceless: facesIn(payload.compile?.check?.spec.angles)?.length === 0 },
        build: (slots, snapshot) => buildVideoInput(model.schema, { ...payload, referenceSnapshot: undefined, prompt: withoutReferenceLegend(hidden, savedSnapshot?.legend) }, { start: startUrl, last: lastUrl, guide: guideUrl, slots, legend: snapshot.legend, splitStyle: snapshot.splitStyle, promptCap: cap, droppable }),
      });
      const referenceSnapshot = bound.snapshot;
      let input = bound.input;
      // A take whose model makes the speech sends each speaker's saved voice, by what the model's schema takes.
      if (deps.voices && payload.generateAudio && input && typeof input === "object" && !Array.isArray(input)) {
        await sendSavedVoices({ ownerId: job.ownerId, jobId: job.id, projectId: payload.projectId, shotId: payload.shotId, role, input: input as { [key: string]: import("@riff/core").Json }, schema: model.schema, slots: bound.slots,
          client, pick, repository: deps.repository, storage: deps.storage, voices: deps.voices, queue: deps.queue, ledger: deps.ledger, settings: deps.settings, usage: deps.usage, log: deps.log, clock: deps.clock,
          sleep: deps.sleep ?? sleep, heartbeat: (update) => ctx.heartbeat(update), startedAt: job.startedAt ? Date.parse(job.startedAt) : deps.clock.now(), timeoutMs: job.timeoutMs, signal });
      }
      // A planned shot's list of angles goes as this model takes one. What is saved of the take keeps it as Riff writes it.
      if ((payload.compile?.check?.spec.angles?.length ?? 0) > 1 && !payload.compile?.asWritten) input = withShotsAsTold(input, { schema: model.schema, modelId: pick.id, seconds: payload.durationSec, added: droppable });
      need.identity = bound.slots;
      if (bound.note) deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", detail: { message: bound.note } });
      const prevSnapshot = (await deps.queue.get(job.id))?.checkpoint as Record<string, unknown> | null;
      // The cap this take was sent with, so a reshoot edits its words inside the same model's limit.
      await ctx.heartbeat({ checkpoint: { ...prevSnapshot, referenceSnapshot, promptCap: cap } });
      const picks = pickResolutions(model.caps);
      const finishDraft = payload.quality === "final" && payload.hdMode === "upscale-draft";
      const needsUpscale = payload.quality === "final" && (finishDraft || picks.needsUpscale);
      const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();
      let lastSha = "";
      let sourcePixels = 0;
      let lastCost = { costMicroUsd: 0 as number, costSource: "not_reported" as "reported" | "not_reported" };

      async function beat(update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) {
        const hb = await ctx.heartbeat(update);
        if (hb.cancelRequested) throw CANCELLED();
      }

      const render = async (): Promise<Array<{ sha256: string }>> => {
        if (payload.piecePlan && payload.identityMap) {
          const output = await renderVideoPieces({ deps, job, ctx, signal, map: payload.identityMap, resumeFrom: payload.pieceResumeFrom, plan: payload.piecePlan, references: referenceSnapshot.references,
            prompt: withoutReferenceLegend(referenceSnapshot.prompt, referenceSnapshot.legend), seed: payload.seed, resolution: payload.resolution, aspectRatio: payload.aspectRatio,
            quality: payload.quality, recast: false, model, pick, client, projectId: payload.projectId, tmp, start: startUrl, end: lastUrl });
          lastSha = output.art.sha256; lastCost = { costMicroUsd: output.costMicroUsd, costSource: output.costSource };
          return [{ sha256: lastSha }];
        }

        assertInputFits(model.schema, input);
        const result = await runPaid(
          { jobId: job.id, projectId: payload.projectId, role, inputs: input },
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
                  route: visualRoute(need),
                  input: input as Record<string, unknown>,
                  idempotencyKey: requestId,
                },
                signal,
              ),
            get: async (id, jobUrls, getSignal) => {
              const elapsed = Math.max(0, deps.clock.now() - startedAt);
              const fraction = Math.min(0.9, elapsed / 90_000);
              const etaSec = fraction >= 0.9 ? null : Math.max(0, Math.round((90_000 - elapsed) / 1000));
              await beat({ progress: { fraction, label: "Rendering", etaSec } });
              return client.getPrediction(id, getSignal ?? signal, jobUrls);
            },
            cancel: (id, jobUrls, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), jobUrls),
            streamOutputs: async (urls) => {
              await ctx.heartbeat({ progress: { fraction: 0.95, label: "Rendering", etaSec: null } });
              const arts: Artifact[] = [];
              for (const url of urls.slice(0, 1)) {
                const got = await client.streamUrl(url, signal);
                arts.push(
                  await deps.artifacts.put(got.body, {
                    kind: "video",
                    contentType: got.contentType || "video/mp4",
                    inputs: input,
                    jobId: job.id,
                    projectId: payload.projectId,
                    quality: payload.quality === "final" ? "final" : "draft",
                    parents: payload.draftSha256 ? [payload.draftSha256] : [],
                  }),
                );
              }
              lastSha = arts[0]?.sha256 ?? "";
              const paid: PaidArtifact[] = arts.map((a) => ({ key: a.storageKey, bytes: a.bytes, contentType: a.contentType }));
              return paid;
            },
            reserve: async () => {
              const row = await deps.ledger.reserve({
                jobId: job.id,
                projectId: payload.projectId,
                caps: deps.settings.getBudget(),
                provider: pick.provider,
                upToMicroUsd: listedCallCost({
                  pick,
                  modelRates: model.rates,
                  resolution: payload.resolution, generateAudio: payload.generateAudio,
                  inputDurationSec: payload.motionGuide ? (await deps.repository.getAsset(payload.motionGuide.clipAssetId))?.durationSec ?? 0 : 0,
                  billsInput: videoInputSecondsBilled(model.schema),
                  units: payload.durationSec,
                }),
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
              return paidForRole(current?.checkpoint, role);
            },
            saveCheckpoint: async (cp: PaidCheckpoint) => {
              const current = await deps.queue.get(job.id);
              const prev = asCheckpoint(current?.checkpoint);
              await beat({ checkpoint: { ...prev, ...cp, predictionRole: role } });
            },
            log: async (entry) => {
              deps.log.append({
                jobId: job.id,
                projectId: payload.projectId,
                actor: entry.actor === "user" ? "user" : "runner",
                action: entry.action,
                stage: entry.stage ?? null,
                detail: entry.detail ?? {},
              });
            },
          },
          signal,
        );
        lastCost = {
          costMicroUsd: lastCost.costMicroUsd + result.costMicroUsd,
          costSource: result.costSource === "reported" || lastCost.costSource === "reported" ? "reported" : "not_reported",
        };
        await recordCharge(
          deps.usage,
          paidWithEstimate({
            userId: job.ownerId,
            jobId: job.id,
            role,
            pick,
            result,
            modelRates: model.rates,
            resolution: payload.resolution, generateAudio: payload.generateAudio,
            inputDurationSec: payload.motionGuide ? (await deps.repository.getAsset(payload.motionGuide.clipAssetId))?.durationSec ?? 0 : 0,
            billsInput: videoInputSecondsBilled(model.schema),
            units: payload.durationSec,
            unit: "second",
          }),
        );
        if (!lastSha) throw new RiffError("internal", "The clip could not be saved.", "Reshoot.");
        return [{ sha256: lastSha }];
      };

      const upscale = async (): Promise<Array<{ sha256: string }>> => {
        if (!lastSha) throw new RiffError("internal", "The clip could not be saved.", "Reshoot.");
        const src = await deps.artifacts.get(lastSha);
        if (!src) throw new RiffError("internal", "The clip could not be saved.", "Reshoot.");
        const srcPath = join(tmp, "upscale-in.mp4");
        await writeObjectFile(deps.storage, src.storageKey, srcPath);
        const srcProbe = await probeMedia(srcPath);
        sourcePixels = (srcProbe.width ?? 0) * (srcProbe.height ?? 0);
        const upResolved = resolveClient({
          roles: deps.settings.getModelRoles(),
          role: "upscale",
          getKey: (kind) => deps.secrets.getText(kind),
        });
        const upClient = upResolved.client;
        const upPick = upResolved.pick;
        const upModel = await loadRoleModel(upClient, upPick);
        const videoUrl = await assetLink({ storage: deps.storage, storageKey: src.storageKey, assetId: "upscale-in" });
        const upInput = buildUpscaleInput(upModel.schema, { videoUrl, targetResolution: ENLARGED_TO });
        const result = await runPaid(
          { jobId: job.id, projectId: payload.projectId, role: "upscale", inputs: upInput },
          {
            timeoutMs: job.timeoutMs,
            startedAt,
            now: () => deps.clock.now(),
            sleep: deps.sleep ?? sleep,
            submit: (requestId) =>
              upClient.submit(
                {
                  version: upModel.versionId ?? upPick.id,
                  model: upPick.id,
                  route: "standard",
                  input: upInput as Record<string, unknown>,
                  idempotencyKey: requestId,
                  ...(payload.piecePlan ? { outputShape: { durationSec: payload.durationSec } } : {}),
                },
                signal,
              ),
            get: async (id, jobUrls, getSignal) => {
              await beat({ progress: { fraction: 0.96, label: "Rendering", etaSec: null } });
              return upClient.getPrediction(id, getSignal ?? signal, jobUrls);
            },
            cancel: (id, jobUrls, cancelSignal) => upClient.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), jobUrls),
            streamOutputs: async (urls) => {
              const arts: Artifact[] = [];
              for (const url of urls.slice(0, 1)) {
                const got = await upClient.streamUrl(url, signal);
                arts.push(
                  await deps.artifacts.put(got.body, {
                    kind: "video",
                    contentType: got.contentType || "video/mp4",
                    inputs: upInput,
                    jobId: job.id,
                    projectId: payload.projectId,
                    quality: "final",
                    parents: [lastSha, ...(payload.draftSha256 ? [payload.draftSha256] : [])],
                  }),
                );
              }
              lastSha = arts[0]?.sha256 ?? "";
              return arts.map((a) => ({ key: a.storageKey, bytes: a.bytes, contentType: a.contentType }));
            },
            reserve: async () => {
              const row = await deps.ledger.reserve({
                jobId: job.id,
                projectId: payload.projectId,
                caps: deps.settings.getBudget(),
                provider: upPick.provider,
                upToMicroUsd: listedCallCost({ pick: upPick, modelRates: upModel.rates, units: payload.durationSec, resolution: ENLARGED_TO }),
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
              return paidForRole(current?.checkpoint, "upscale");
            },
            saveCheckpoint: async (cp: PaidCheckpoint) => {
              const current = await deps.queue.get(job.id);
              const prev = asCheckpoint(current?.checkpoint);
              await beat({ checkpoint: { ...prev, ...cp, predictionRole: "upscale" } });
            },
            log: async (entry) => {
              deps.log.append({
                jobId: job.id,
                projectId: payload.projectId,
                actor: entry.actor === "user" ? "user" : "runner",
                action: entry.action,
                stage: entry.stage ?? "upscale",
                detail: entry.detail ?? {},
              });
            },
          },
          signal,
        );
        lastCost = {
          costMicroUsd: lastCost.costMicroUsd + result.costMicroUsd,
          costSource: result.costSource === "reported" || lastCost.costSource === "reported" ? "reported" : "not_reported",
        };
        await recordCharge(
          deps.usage,
          paidWithEstimate({
            userId: job.ownerId,
            jobId: job.id,
            role: "upscale",
            pick: upPick,
            result,
            modelRates: upModel.rates,
            units: payload.durationSec,
            unit: "second",
            resolution: ENLARGED_TO,
          }),
        );
        if (!lastSha) throw new RiffError("internal", "The clip could not be saved.", "Reshoot.");
        return [{ sha256: lastSha }];
      };

      // Finishing the approved draft skips the render: the upscale reads the draft itself, behind the same approval gate.
      if (finishDraft) lastSha = payload.draftSha256 ?? "";
      const renderStage: StageDef<Inner> = { name: "hd", gate: "hd", maxRetries: 0, run: (inner) => inner.render() };
      const upscaleStage: StageDef<Inner> = { name: "upscale", ...(finishDraft ? { gate: "hd" } : {}), maxRetries: 0, run: (inner) => inner.upscale() };
      const defs: Array<StageDef<Inner>> =
        payload.quality === "final"
          ? [
              { name: "draft", maxRetries: 0, run: async () => [{ sha256: payload.draftSha256 ?? "" }] },
              ...(finishDraft ? [upscaleStage] : needsUpscale ? [renderStage, upscaleStage] : [renderStage]),
            ]
          : [{ name: "draft", maxRetries: 0, run: (inner) => inner.render() }];

      const snaps = await runPipeline(defs, {
        inner: { render, upscale },
        jobId: job.id,
        signal,
        checkpoint: async (): Promise<PipelineCheckpoint | null> => {
          const current = await deps.queue.get(job.id);
          const cp = asCheckpoint(current?.checkpoint);
          if (cp.stages?.length) return { stages: cp.stages as PipelineCheckpoint["stages"] };
          if (payload.quality === "final" && payload.draftSha256) {
            return {
              stages: [
                { name: "draft", state: "done", attempt: 1, artifacts: [payload.draftSha256], reason: null },
                ...(finishDraft ? [] : [{ name: "hd", state: "pending" as const, attempt: 0, artifacts: [], reason: null }]),
                ...(needsUpscale ? [{ name: "upscale", state: "pending" as const, attempt: 0, artifacts: [], reason: null }] : []),
              ],
            };
          }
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
        gateValid: async (gate, sha256) => await deps.gates.valid(job.id, gate, sha256),
        reserveRetry: async () => {
          if (payload.piecePlan) return;
          await deps.ledger.reserve({
            jobId: job.id,
            projectId: payload.projectId,
            kind: "retry",
            caps: deps.settings.getBudget(),
          });
        },
      });

      const blocked = snaps.find((s) => s.state === "needs_you");
      if (blocked) {
        if (blocked.reason?.includes("bound to the draft")) {
          throw new RiffError("invalid_input", "This draft changed. Run a new draft, then try HD again.", "");
        }
        throw new RiffError("budget", blocked.reason ?? "This job hit the call cap.", capHint("job", deps.settings.deployment.budget));
      }

      const sha =
        [...snaps].reverse().find((s) => s.state === "done" && s.artifacts[0])?.artifacts[0] ?? lastSha;
      const artifact = sha ? await deps.artifacts.get(sha) : null;
      if (!artifact) throw new RiffError("internal", "The clip could not be saved.", "Reshoot.");

      let clipPath = join(tmp, "clip.mp4");
      await writeObjectFile(deps.storage, artifact.storageKey, clipPath);
      let probe: ProbeInfo;
      try {
        probe = await probeMedia(clipPath);
      } catch (e) {
        if (e instanceof RiffError) throw e;
        throw new RiffError("invalid_input", "This clip could not be read.", "Reshoot.");
      }
      assertVideoOutput(probe, {
        contentType: artifact.contentType,
        maxDurationSec: longestClipSec(model.caps.durationMax, payload.durationSec),
        durationSec: payload.durationSec,
        aspectRatio: payload.aspectRatio,
        generateAudio: payload.piecePlan ? false : payload.generateAudio,
      });
      if (needsUpscale) {
        const pixels = (probe.width ?? 0) * (probe.height ?? 0);
        if (!probe.width || !probe.height || pixels <= sourcePixels) {
          throw new RiffError("invalid_input", "The upscale did not return a larger clip.", "Reshoot.");
        }
      }
      // A drawn, painted, pixel or clay clip is finished at its style's own pace. The model's file stays in the job's artifacts as it came.
      const cutInto = payload.compile?.check?.spec.angles ?? [], whole = payload.piecePlan || payload.shotGroup ? null : heldDrawings(payload.stylePresetId, payload.cameraPresetId);
      const parts = payload.piecePlan || payload.shotGroup || whole !== null ? null : heldAngles(payload.stylePresetId, cutInto, probe.durationSec ?? payload.durationSec, Boolean(shotCraft(payload.compile?.check?.spec)?.fast));
      const perSecond = whole ?? parts?.perSecond ?? null;
      if (perSecond !== null && await holdDrawings(clipPath, join(tmp, "held.mp4"), perSecond, probe, signal, parts?.spans)) {
        clipPath = join(tmp, "held.mp4");
        deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", stage: "clip", detail: { message: `Held each drawing: ${perSecond} a second, as this style is animated.` } });
      }
      const outputIds = await savedAs(job, deps.queue, beat, () => ({ assetId: newId("asset", deps.clock), generationId: newId("generation", deps.clock), lastAssetId: newId("asset", deps.clock) }));
      const { assetId } = outputIds;
      const assetKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.mp4`;
      const stored = await putObjectFile(deps.storage, assetKey, clipPath, artifact.contentType || "video/mp4");
      const posterPath = join(tmp, "poster.png");
      let posterKey: string | null = null;
      try {
        if (await extractPoster(clipPath, posterPath)) {
          posterKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/poster.png`;
          await putObjectFile(deps.storage, posterKey, posterPath, "image/png");
        }
      } catch {
        posterKey = null;
      }
      await beat({ progress: { fraction: 1, label: "Rendering", etaSec: null } });
      await deps.repository.saveAsset({
        id: assetId,
        ownerId: job.ownerId,
        kind: "video",
        source: "generated",
        storageKey: stored.key,
        contentType: stored.contentType,
        bytes: stored.bytes,
        width: probe.width,
        height: probe.height,
        durationSec: probe.durationSec !== null && Number.isFinite(probe.durationSec) ? probe.durationSec : payload.durationSec,
        posterKey,
        createdAt: iso(deps.clock.now()),
      });
      let lastAssetId: string | null = null;
      let lastArtifactSha256: string | null = null;
      // How far before the end the chain frame sits, when a sharper frame than the very last one was used.
      let lastFrameOffsetMs = 0;
      const lastPath = join(tmp, "last.png");
      try {
        const chain = await extractChainFrame(clipPath, lastPath, join(tmp, "tail"), probe.fps ?? null);
        lastFrameOffsetMs = chain.ok ? chain.offsetMs : 0;
        if (chain.ok || await extractLastFrame(clipPath, lastPath)) {
          const lastId = outputIds.lastAssetId;
          const lastKey = `assets/${job.ownerId.toLowerCase()}/${lastId.toLowerCase()}/original.png`;
          const storedLast = await putObjectFile(deps.storage, lastKey, lastPath, "image/png");
          await deps.repository.saveAsset({
            id: lastId,
            ownerId: job.ownerId,
            kind: "image",
            source: "frame",
            storageKey: storedLast.key,
            contentType: storedLast.contentType,
            bytes: storedLast.bytes,
            width: probe.width,
            height: probe.height,
            durationSec: null,
            posterKey: storedLast.key,
            createdAt: iso(deps.clock.now()),
          });
          lastAssetId = lastId;
          try {
            const lastArt = await deps.artifacts.put(new Uint8Array(await readFile(lastPath)), {
              kind: "image",
              contentType: "image/png",
              inputs: { shotId: payload.shotId, from: "last-frame" },
              jobId: job.id,
              projectId: payload.projectId,
              quality: payload.quality,
            });
            lastArtifactSha256 = lastArt.sha256;
          } catch {
            lastArtifactSha256 = null;
          }
        }
      } catch {
        lastAssetId = null;
      }
      const { generationId } = outputIds;
      try {
        await deps.repository.saveGeneration({
          id: generationId,
          ownerId: job.ownerId,
          kind: "video",
          prompt: payload.prompt,
          model: pick.version ? `${pick.id}:${pick.version}` : pick.id,
          params: {
            durationSec: payload.durationSec,
            aspectRatio: payload.aspectRatio,
            resolution: payload.resolution,
            cameraPresetId: payload.cameraPresetId,
            stylePresetId: payload.stylePresetId,
            mode: payload.mode,
            quality: payload.quality,
            seed: payload.seed,
            motionGuide: payload.motionGuide,
            lastAssetId,
            lastArtifactSha256,
            ...(lastFrameOffsetMs > 0 ? { lastFrameOffsetMs } : {}),
            lastImageAssetId: payload.lastImageAssetId,
            projectId: payload.projectId,
            sequence: (payload.sequence ?? null) as unknown as import("@riff/core").Json,
            hdRun: (payload.hdRun ?? null) as unknown as import("@riff/core").Json,
          },
          references: payload.references,
          jobId: job.id,
          outputAssetId: assetId,
          seed: payload.seed,
          createdAt: iso(deps.clock.now()),
        });
      } catch {
        throw new RiffError("internal", "The clip was saved but could not be filed.", "It is in the job list. Download it from there.");
      }
      if (payload.sequenceClip && payload.projectId) {
        await deps.repository.completeSequenceTake(job.ownerId, payload.projectId, job.id, payload.sequenceClip.id, payload.sequenceClip.generationId, generationId);
      } else if (payload.shotGroup) {
        // One clip for a run of shots: each shot gets it, cut to its own part at the planned times.
        for (const [i, id] of payload.shotGroup.shotIds.entries()) {
          const trim = payload.shotGroup.trims[i]!;
          const shot = await deps.repository.getShot(id);
          if (shot) await deps.repository.updateShot(id, { latestGenerationId: generationId, trimInMs: trim.inMs, trimOutMs: trim.outMs, updatedAt: iso(deps.clock.now()) });
        }
      } else if (payload.shotId && !(payload.takeSet && payload.takeSet.index > 1)) {
        // An extra take never replaces the shot's clip by finishing first; the checks pick the keeper among the set.
        const shot = await deps.repository.getShot(payload.shotId);
        if (shot) {
          await deps.repository.updateShot(shot.id, { latestGenerationId: generationId, updatedAt: iso(deps.clock.now()) });
        }
      }
      // A draft with no pictures is checked too when the setting is on (the default): motion, realism, what was asked and the free measures.
      if (!payload.piecePlan && payload.quality === "draft" && (payload.references.length > 0 || deps.settings.getQa().checkEveryDraft)) {
        await enqueueQaJob({
          ownerId: job.ownerId,
          queue: deps.queue,
          generationId,
          assetId,
          shotId: payload.shotId,
          take: payload.qaTake ?? 1,
          sourceJobId: job.id,
          groupId: job.groupId,
        });
      }
      if (deps.settings.getAutoTagNewItems()) {
        await enqueueTagJob({
          ownerId: job.ownerId,
          queue: deps.queue,
          assetId,
          generationId,
          mediaKind: "video",
          groupId: job.groupId,
        });
      }
      /** A last frame that does not show everyone the next shot is made from it with: said on this shot, for this take. */
      const endsUnclearFor = async (nextId: string): Promise<boolean> => {
        if (payload.quality !== "draft" || !payload.shotId || !lastAssetId) return false;
        const [shot, next] = [await deps.repository.getShot(payload.shotId), await deps.repository.getShot(nextId)], project = shot && await deps.repository.getProject(shot.projectId);
        const needed = shot && next && project ? await lastFrameNeeds(deps, next, shot, project) : 0;
        if (!shot || !needed) return false;
        const unclear = await lastFrameUnclear({ job, needed, framePath: lastPath, projectId: payload.projectId, startedAt, signal, ...deps, sleep: deps.sleep ?? sleep, heartbeat: (update) => ctx.heartbeat(update) as never });
        if (unclear) await deps.repository.updateShot(shot.id, { specPart: { endsUnclear: generationId }, updatedAt: iso(deps.clock.now()) });
        return unclear === true;
      };
      // A run asked for long ago does not carry on by itself: its next shot waits for the person's Resume in Planner.
      if (payload.thenShotId && job.groupId && staleRun(job, deps.clock.now())) {
        deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", detail: { message: "This run was asked for over six hours ago, so it stops here. Choose Resume on the next shot in Planner to carry on.", shotId: payload.thenShotId } });
      } else if (payload.thenShotId && job.groupId && await stoppedRun(job, deps.repository)) {
        deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", detail: { message: "Stop was pressed while this clip was being made, so the run ends with it.", shotId: payload.thenShotId } });
      } else if (payload.thenShotId && job.groupId && await endsUnclearFor(payload.thenShotId)) {
        deps.log.append({ jobId: job.id, projectId: payload.projectId, actor: "runner", action: "note", detail: { message: "This clip ends without a clear view of everyone in the next shot, so that one is not made from it. It starts on a cut, from a picture of its own.", shotId: payload.thenShotId } });
      } else if (payload.thenShotId && job.groupId && !await stoppedRun(job, deps.repository)) { // Asked again: Stop may have been pressed while the frame was looked at.
        await enqueueChainedShot({ storage: deps.storage, dataDir: deps.dataDir,
          ownerId: job.ownerId,
          groupId: job.groupId,
          nextShotId: payload.thenShotId,
          previousGenerationId: generationId,
          lastAssetId,
          generateAudio: payload.generateAudio,
          quality: payload.quality,
          hdRun: payload.hdRun,
          queue: deps.queue,
          settings: deps.settings,
          secrets: deps.secrets,
          repository: deps.repository,
          gates: deps.gates,
          hash: deps.hash,
          log: deps.log,
        });
      }
      const paid = asCheckpoint((await deps.queue.get(job.id))?.checkpoint);
      const pieces = (paid as { videoPieces?: PieceCheckpoint }).videoPieces;
      if (pieces) lastCost = pieceTotals(pieces);
      const out: VideoResult = {
        referenceSnapshot,
        assetId,
        generationId,
        providerJobId: pieces ? pieces.pieces[String(payload.piecePlan!.pieces.length - 1)]?.paid?.predictionId ?? "" : paid.predictionId ?? "",
        artifactSha256: artifact.sha256,
        costMicroUsd: lastCost.costMicroUsd,
        costSource: lastCost.costSource,
        durationSec: probe.durationSec !== null && Number.isFinite(probe.durationSec) ? probe.durationSec : payload.durationSec,
        resolution: payload.resolution,
        ...((payload.faceNote || routed.note || semantics.note) ? { note: payload.faceNote ?? routed.note ?? semantics.note ?? undefined } : {}),
      };
      return out;
    } catch (e) {
      if (signal.aborted || (e instanceof Error && (e.name === "AbortError" || e.message === "cancelled"))) {
        throw CANCELLED();
      }
      throw e;
    } finally {
      await removeDir(tmp);
    }
  };
}
