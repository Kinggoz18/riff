import { enqueuePieceRedo } from "./piece-redo.js";
import { plannedPiecesFrom, pieceTimeoutMultiplier, queuedIdentityPayload } from "../person-track/freeze.js";
import { reviewVideoInputs } from "./input-review.js";
import { faceRecoveryForJob } from "./face-recovery.js";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { probeUpload } from "./intake.js";
import { assertRecastSourceLength, recastSourceLimits } from "./recast-length.js";
import { writeObjectFile } from "../ffmpeg/files.js";
import { probeMedia } from "../ffmpeg/poster.js";
import {
  assertRecastPayload,
  emptyRecastPayload,
  invalidInput,
  iso,
  isRecastSourceType,
  isRiffError,
  newId,
  notFound,
  recastIdempotencyKey,
  RECAST_JOB_TIMEOUT_MS,
  RECAST_SOURCE_MAX_BYTES, VIDEO_IMPORT_MAX_SEC,
  systemClock,
  type Clock,
  type HashFactory,
  type Job,
  type JobQueue,
  type RecastPayload,
  type RecastQuality,
  type RecastResult,
  type Repository,
  type Storage, recastPick } from "@riff/core";
import type { GateStore } from "../ledger/gates.js";
import type { QaStore } from "../qa/store.js";

export type EnqueueRecastBody = {
  rejectedFaceModels?: string[];
  reshoot?: string;
  /** With `reshoot`: keep the piece the take stopped on (scored under the minimum) and make the rest. The person confirmed it. */
  acceptHeld?: boolean;
  mode?: string;
  motionGuide?: string;
  sourceAssetId?: string;
  references?: RecastPayload["references"];
  prompt?: string;
  replaceRole?: string | null;
  quality?: string;
  draftSha256?: string | null;
  projectId?: string | null;
  groupId?: string;
  audioExport?: string;
  keepAnyway?: boolean;
  maskFix?: string | null;
  durationSec?: number;
  resolution?: string;
};

export async function findOwnedRecastDraft(opts: {
  queue: JobQueue;
  ownerId: string;
  draftSha256: string;
}): Promise<Job<RecastPayload> | null> {
  const page = await opts.queue.list({ ownerId: opts.ownerId, kind: ["recast"], status: ["succeeded"] }, { limit: 200 });
  for (const job of page.items) {
    if (job.ownerId !== opts.ownerId || job.kind !== "recast") continue;
    const payload = job.payload as RecastPayload;
    if (payload.quality !== "draft") continue;
    const result = job.result as RecastResult | null;
    if (result?.qualityHold) continue;
    if (result?.draftSha256 === opts.draftSha256) return job as Job<RecastPayload>;
  }
  return null;
}

export async function enqueueRecastJob(opts: {
  ownerId: string;
  body: EnqueueRecastBody;
  queue: JobQueue;
  hash: HashFactory;
  gates?: GateStore;
  qa?: QaStore;
  settings?: SettingsStore;
  secrets?: SecretBox;
  repository?: Repository;
  storage?: Storage;
  dataDir?: string;
}): Promise<Job<RecastPayload>> {
  const quality = (typeof opts.body.quality === "string" ? opts.body.quality : "draft") as RecastQuality;
  let payload: RecastPayload;
  if (opts.body.reshoot) {
    const prior = await opts.queue.get(opts.body.reshoot);
    if (!prior || prior.ownerId !== opts.ownerId || prior.kind !== "recast" || !opts.settings || !opts.secrets || !opts.repository || !opts.storage) throw invalidInput("That failed clip was not found.", "Edit the inputs.");
    if (opts.body.acceptHeld === true) {
      const kept = await enqueuePieceRedo({ prior, ownerId: opts.ownerId, queue: opts.queue, groupId: opts.body.groupId, gates: opts.gates, accept: true });
      if (!kept) throw invalidInput("This take is not stopped on a piece that can be kept.", "Reshoot it, or start a new take.");
      return kept as Job<RecastPayload>;
    }
    if (!opts.body.rejectedFaceModels?.length) {
      const resumed = await enqueuePieceRedo({ prior, ownerId: opts.ownerId, queue: opts.queue, groupId: opts.body.groupId, gates: opts.gates });
      if (resumed) return resumed as Job<RecastPayload>;
    }
    const recovery = await faceRecoveryForJob({ job: prior, roles: opts.settings.getModelRoles(), roster: opts.settings.getModelRoster(), getKey: kind => opts.secrets!.getText(kind), repository: opts.repository, storage: opts.storage });
    if (!recovery) throw invalidInput("No different face model is available.", "Edit the inputs.");
    payload = assertRecastPayload({ ...assertRecastPayload(prior.payload), faceModel: recovery.pick, rejectedFaceModels: recovery.rejectedIds });
  } else if (quality === "final") {
    const draftSha256 = typeof opts.body.draftSha256 === "string" ? opts.body.draftSha256.trim() : "";
    if (!draftSha256 || /^0+$/i.test(draftSha256)) {
      throw invalidInput("Make it HD is bound to the draft.", "Run a draft first.");
    }
    const draft = await findOwnedRecastDraft({ queue: opts.queue, ownerId: opts.ownerId, draftSha256 });
    if (!draft) throw invalidInput("That draft was not found.", "Run a new draft, then try HD again.");
    const frozen = assertRecastPayload(draft.payload);
    const result = draft.result as RecastResult | null;
    const refs = result?.referenceSnapshot?.references ?? frozen.references;
    if (opts.qa && refs.some((use) => use.role === "identity")) {
      const sha = result?.draftSha256 ?? "";
      const accepted = Boolean(sha && await opts.qa.takeApproved(draft.id, sha));
      const score = result?.generationId ? await opts.qa.latestForGeneration(result.generationId) : null;
      const passed = Boolean(score && (score.status === "pass" || score.status === "approved"));
      if (!accepted && (!passed || Boolean(result?.qualityWarnings?.length))) {
        throw invalidInput(
          score ? "The appearance score is not accepted." : "The appearance score is not ready.",
          score ? "Use this take after the score, or reshoot." : "Wait for the score, or Use this take after it.",
        );
      }
    }
    if (!result?.draftSha256 || result.draftSha256 !== draftSha256) {
      throw invalidInput("This draft changed. Run a new draft, then try HD again.", "");
    }
    const sourceAssetId = typeof opts.body.sourceAssetId === "string" ? opts.body.sourceAssetId.trim() : "";
    if (sourceAssetId && sourceAssetId !== frozen.sourceAssetId) {
      throw invalidInput("This draft changed. Run a new draft, then try HD again.", "");
    }
    const planned = plannedPiecesFrom(frozen, draft.checkpoint);
    payload = assertRecastPayload({
      ...frozen,
      referenceSnapshot: result.referenceSnapshot ?? (draft.checkpoint as { referenceSnapshot?: import("@riff/core").ReferenceSnapshot } | null)?.referenceSnapshot,
      quality: "final",
      // HD is made by the same family as its draft (a draft made on fal gets its HD on fal), whatever Settings say now.
      faceModel: recastPick({ started: frozen.faceModel, setting: opts.settings?.getRecast().videoModel, quality: "final" }),
      faceNote: undefined,
      prompt: (result.prompt && result.prompt.trim()) || frozen.prompt,
      draftSha256: result.draftSha256,
      maskFix: null,
      piecePlan: planned.piecePlan,
      identityMap: planned.identityMap,
      seed: frozen.seed ?? planned.seed,
    });
  } else {
    payload = assertRecastPayload({
      ...emptyRecastPayload(),
      rejectedFaceModels: opts.body.rejectedFaceModels,
      mode: opts.body.mode,
      motionGuide: opts.body.motionGuide,
      sourceAssetId: opts.body.sourceAssetId,
      references: opts.body.references,
      prompt: opts.body.prompt ?? "",
      replaceRole: opts.body.replaceRole,
      quality,
      draftSha256: opts.body.draftSha256,
      projectId: opts.body.projectId,
      audioExport: opts.body.audioExport,
      keepAnyway: opts.body.keepAnyway,
      maskFix: opts.body.maskFix,
      durationSec: opts.body.durationSec,
      resolution: opts.body.resolution,
    });
  }
  // The source's known length against the take's own model, before anything is paid for. An export sends nothing to a model.
  if (payload.sourceAssetId && opts.repository && payload.quality !== "export") {
    const asset = await opts.repository.getAsset(payload.sourceAssetId);
    if (asset?.ownerId === opts.ownerId) {
      const pick = payload.faceModel ?? recastPick({ setting: opts.settings?.getRecast().videoModel, quality: payload.quality === "final" ? "final" : "draft" });
      assertRecastSourceLength({ durationSec: asset.durationSec, limits: await recastSourceLimits({ settings: opts.settings, secrets: opts.secrets, pick }) });
    }
  }
  if (quality !== "export" && opts.settings && opts.repository && opts.storage && opts.dataDir) {
    try {
      const review = await reviewVideoInputs({ allowSplit: true, input: { ...payload, recast: true, model: payload.faceModel?.id, faceModel: payload.faceModel, recastModel: opts.settings.getRecast().videoModel }, roles: opts.settings.getModelRoles(), repository: opts.repository, storage: opts.storage, dataDir: opts.dataDir, ownerId: opts.ownerId, getKey: kind => opts.secrets?.getText(kind) ?? null });
      payload = assertRecastPayload({ ...payload, durationSec: review.durationSec, resolution: review.resolution, faceNote: review.faceNote, routingError: undefined, faceModel: { provider: review.provider, id: review.model, version: review.version } });
    } catch (error) {
      if (!isRiffError(error) || !["invalid_input", "unsupported"].includes(error.code)) throw error;
      payload = assertRecastPayload({ ...payload, routingError: { message: error.message, hint: error.hint } });
    }
  }
  const timeoutMs = RECAST_JOB_TIMEOUT_MS * pieceTimeoutMultiplier(payload.durationSec);
  const maxAttempts = payload.durationSec > 8 ? 3 : 1;
  const baseKey = recastIdempotencyKey(payload, opts.hash());
  let job = await opts.queue.enqueue<RecastPayload>({
    ownerId: opts.ownerId,
    kind: "recast",
    payload: queuedIdentityPayload(payload),
    groupId: opts.body.groupId,
    idempotencyKey: baseKey,
    timeoutMs,
    maxAttempts,
  });
  if (opts.body.reshoot && job.status === "failed" && payload.quality !== "export") {
    const resumed = await enqueuePieceRedo({ prior: job, ownerId: opts.ownerId, queue: opts.queue, groupId: opts.body.groupId, gates: opts.gates });
    if (resumed) return resumed as Job<RecastPayload>;
  }
  let guard = 0;
  while ((job.status === "failed" || job.status === "cancelled" || (job.status === "succeeded" && (job.result as RecastResult | null)?.needsYou === true)) && payload.quality !== "export" && !opts.body.reshoot && guard < 20) {
    guard += 1;
    const fresh = { ...payload };
    delete fresh.identityMap;
    delete fresh.piecePlan;
    delete fresh.pieceResumeFrom;
    delete fresh.routingError;
    const next = await opts.queue.enqueue<RecastPayload>({
      ownerId: opts.ownerId,
      kind: "recast",
      payload: queuedIdentityPayload(fresh),
      groupId: opts.body.groupId,
      idempotencyKey: `${baseKey}:after:${job.id}`,
      timeoutMs,
      maxAttempts,
    });
    if (next.id === job.id) break;
    job = next;
  }
  if (payload.quality === "final" && payload.draftSha256 && opts.gates) {
    await opts.gates.approve(job.id, "hd", payload.draftSha256);
  }
  return job;
}

export async function saveSourceClip(opts: {
  ownerId: string;
  file: { type: string; size: number; stream: () => AsyncIterable<Uint8Array> };
  repository: Repository;
  storage: Storage;
  clock?: Clock;
}): Promise<{ assetId: string; durationSec: number; hasAudio: boolean }> {
  if (!isRecastSourceType(opts.file.type)) {
    throw invalidInput("Use an MP4, WebM, or QuickTime clip.", "Try another file.");
  }
  if (opts.file.size > RECAST_SOURCE_MAX_BYTES) {
    throw invalidInput("Use a clip under 200 MB.", "Trim it, then try again.");
  }
  const intake = await probeUpload(opts.file, RECAST_SOURCE_MAX_BYTES, "video");
  if ((intake.probe.videoDurationSec ?? intake.probe.durationSec ?? 0) > VIDEO_IMPORT_MAX_SEC) {
    await intake.cleanup();
    throw invalidInput(`Video clips are limited to ${VIDEO_IMPORT_MAX_SEC} seconds.`, "Trim the clip before uploading it.");
  }
  const clock = opts.clock ?? systemClock;
  const id = newId("asset", clock);
  const ext = opts.file.type === "video/webm" ? "webm" : opts.file.type === "video/quicktime" ? "mov" : "mp4";
  const storageKey = `assets/${opts.ownerId.toLowerCase()}/${id.toLowerCase()}/original.${ext}`;
  try {
    const info = await opts.storage.put(storageKey, intake.stream(), {
      contentType: opts.file.type,
      contentLength: opts.file.size,
    });
    await opts.repository.saveAsset({
      id,
      ownerId: opts.ownerId,
      kind: "video",
      source: "upload",
      storageKey: info.key,
      contentType: info.contentType,
      bytes: info.bytes,
      width: intake.probe.width,
      height: intake.probe.height,
      durationSec: intake.probe.videoDurationSec ?? intake.probe.durationSec,
      posterKey: null,
      createdAt: iso(clock.now()),
    });
  } catch (e) {
    await intake.cleanup();
    await opts.storage.delete(storageKey).catch(() => undefined);
    if (isRiffError(e)) throw e;
    throw invalidInput("The source clip could not be saved.", "Try another file.");
  }
  await intake.cleanup();
  return { assetId: id, durationSec: (intake.probe.videoDurationSec ?? intake.probe.durationSec)!, hasAudio: intake.probe.hasAudio };
}

/**
 * Whether a clip already saved for this owner has a soundtrack, read from the file once when it becomes Recast's source.
 * An upload reports this as it is saved; a clip chosen from Editor or Assets is read here, so the price leaves out the
 * voice split for a silent clip instead of assuming every clip has sound.
 */
export async function sourceClipFacts(opts: {
  ownerId: string;
  assetId: string;
  repository: Repository;
  storage: Storage;
}): Promise<{ assetId: string; durationSec: number | null; hasAudio: boolean }> {
  const asset = await opts.repository.getAsset(opts.assetId);
  if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "video") throw notFound("That clip");
  const dir = await mkdtemp(join(tmpdir(), "riff-recast-source-"));
  try {
    const path = join(dir, "source");
    await writeObjectFile(opts.storage, asset.storageKey, path);
    const probe = await probeMedia(path);
    return { assetId: asset.id, durationSec: probe.videoDurationSec ?? probe.durationSec ?? asset.durationSec, hasAudio: probe.hasAudio };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
