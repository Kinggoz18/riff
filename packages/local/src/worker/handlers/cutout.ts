import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  assertCutoutPayload,
  matteResultName,
  buildCutoutInput,
  buildMatteInput,
  createProviderClient,
  IMAGE_MAX_BYTES,
  IMAGE_PAID_TIMEOUT_MS,
  invalidInput,
  iso,
  liveProviderAllowed,
  missingProviderMessage,
  newId,
  readPaidCheckpoint,
  RiffError,
  runPaid,
  type Artifact,
  type ArtifactStore,
  type ClaimedJob,
  type Clock,
  type CutoutResult,
  type JobQueue,
  type PaidArtifact,
  type PaidCheckpoint,
  type ProviderClient,
  type ProviderKind,
  type Repository,
  type Storage,
  type UsageMeter,
} from "@riff/core";
import { listedCallCost, paidWithEstimate, recordCharge } from "../../usage/record.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import { extractPoster, probeMedia } from "../../ffmpeg/poster.js";
import { renderAlphaWebm } from "../../ffmpeg/matte.js";
import { assertImageOutput } from "../../ffmpeg/validate.js";
import { jobTmpDir, putObjectFile, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { assetLink } from "./input-urls.js";
import { savedAs } from "../saved-as.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type CutoutHandlerDeps = {
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  artifacts: ArtifactStore;
  repository: Repository;
  usage: UsageMeter;
  ledger: Ledger;
  log: AgentLog;
  dataDir: string;
  clock: Clock;
  clientFor?: (provider: ProviderKind, key: string) => ProviderClient;
  sleep?: (ms: number, signal?: AbortSignal) => Promise<void>;
};

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(CANCELLED()); return; }
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => { clearTimeout(t); reject(CANCELLED()); }, { once: true });
  });
}

/** One paid call to the provider's background-removal model; the result is saved as a new PNG picture. */
export function createCutoutHandler(getDeps: () => CutoutHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertCutoutPayload(job.payload, deps.settings.getModelRoster());
    if (liveProviderAllowed()) deps.artifacts.requireRemote();
    const source = await deps.repository.getAsset(payload.assetId);
    const video = payload.media === "video";
    if (!source || source.ownerId !== job.ownerId || source.kind !== payload.media) throw invalidInput(video ? "That clip was not found." : "That picture was not found.", video ? "Choose a clip in your Library." : "Choose a picture in your Library.");
    const key = deps.secrets.getText(payload.provider);
    if (!key) { const copy = missingProviderMessage(payload.provider); throw invalidInput(copy.message, copy.hint); }
    const client = (deps.clientFor ?? ((kind, secret) => createProviderClient({ key: secret, kind })))(payload.provider, key);
    const tmp = jobTmpDir(deps.dataDir, job.id);
    await mkdir(tmp, { recursive: true });
    try {
      const model = await client.getModel(payload.modelId);
      const pick = { provider: payload.provider, id: payload.modelId, version: model.versionId };
      const imageUrl = await assetLink({ storage: deps.storage, storageKey: source.storageKey, assetId: source.id });
      const input = video ? buildMatteInput(model.schema, imageUrl) : buildCutoutInput(model.schema, imageUrl);
      const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();
      const saved: Artifact[] = [];
      const beat = async (update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) => {
        const hb = await ctx.heartbeat(update);
        if (hb.cancelRequested) throw CANCELLED();
      };
      const result = await runPaid(
        { jobId: job.id, projectId: null, role: video ? "videoPreview" : "image", inputs: input },
        {
          timeoutMs: video ? job.timeoutMs : Math.min(job.timeoutMs, IMAGE_PAID_TIMEOUT_MS),
          startedAt,
          now: () => deps.clock.now(),
          sleep: deps.sleep ?? sleep,
          submit: (requestId) => client.submit({ version: model.versionId ?? payload.modelId, model: payload.modelId, input: input as Record<string, unknown>, idempotencyKey: requestId }, signal),
          get: async (id, urls, getSignal) => {
            const elapsed = Math.max(0, deps.clock.now() - startedAt);
            await beat({ progress: { fraction: Math.min(0.9, elapsed / (video ? 300_000 : 60_000)), label: "Removing the background", etaSec: null } });
            return client.getPrediction(id, getSignal ?? signal, urls);
          },
          cancel: (id, urls, cancelSignal) => client.cancelPrediction(id, cancelSignal ?? AbortSignal.timeout(15_000), urls),
          streamOutputs: async (urls) => {
            const arts: Artifact[] = [];
            for (const url of urls.slice(0, 1)) {
              const got = await client.streamUrl(url, signal);
              const art = await deps.artifacts.put(got.body, { kind: video ? "video" : "image", contentType: got.contentType || (video ? "video/mp4" : "image/png"), inputs: input, jobId: job.id, projectId: null, quality: null });
              if (!video && art.bytes > IMAGE_MAX_BYTES) throw new RiffError("payload_too_large", "The picture is too large.", "Try a smaller picture.");
              arts.push(art);
            }
            saved.push(...arts);
            const paid: PaidArtifact[] = arts.map(a => ({ key: a.storageKey, bytes: a.bytes, contentType: a.contentType }));
            return paid;
          },
          reserve: async () => ({ id: (await deps.ledger.reserve({ jobId: job.id, projectId: null, caps: deps.settings.getBudget(), provider: payload.provider, upToMicroUsd: listedCallCost({ pick, modelRates: model.rates, units: video ? Math.max(1, source.durationSec ?? 1) : 1 }) })).id }),
          settle: async (callId, cost, predictionId) => { await deps.ledger.settle(callId, cost, predictionId); },
          release: async callId => { await deps.ledger.release(callId); },
          checkpoint: async () => readPaidCheckpoint(((await deps.queue.get(job.id))?.checkpoint ?? {}) as PaidCheckpoint),
          saveCheckpoint: async (cp: PaidCheckpoint) => { await beat({ checkpoint: { ...(((await deps.queue.get(job.id))?.checkpoint ?? {}) as object), ...cp } }); },
          log: async entry => { deps.log.append({ jobId: job.id, projectId: null, actor: entry.actor === "user" ? "user" : "runner", action: entry.action, stage: entry.stage ?? null, detail: entry.detail ?? {} }); },
        },
        signal,
      );
      await recordCharge(deps.usage, paidWithEstimate({ userId: job.ownerId, jobId: job.id, role: video ? "videoPreview" : "image", pick, result, modelRates: model.rates, units: video ? Math.max(1, source.durationSec ?? 1) : 1, unit: video ? "second" : "image" }));
      const art = saved[0];
      if (!art) throw new RiffError("provider_rejected", "The model could not remove the background.", "Try again, or use a picture with a clearer subject.");
      const { assetId } = await savedAs(job, deps.queue, beat, () => ({ assetId: newId("asset", deps.clock) }));
      if (video) {
        const name = `${payload.name || source.name || "Clip"} cutout`.slice(0, 80);
        const sourcePath = join(tmp, "source.mp4"), resultPath = join(tmp, matteResultName(art.contentType, art.storageKey)), webm = join(tmp, "cutout.webm");
        await writeObjectFile(deps.storage, source.storageKey, sourcePath);
        await writeObjectFile(deps.storage, art.storageKey, resultPath);
        await beat({ progress: { fraction: 0.95, label: "Removing the background", etaSec: null } });
        await renderAlphaWebm({ source: sourcePath, result: resultPath, output: webm, signal });
        const probe = await probeMedia(webm);
        const stored = await putObjectFile(deps.storage, `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.webm`, webm, "video/webm");
        let posterKey: string | null = null;
        const posterPath = join(tmp, "poster.png");
        try {
          if (await extractPoster(sourcePath, posterPath)) { posterKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/poster.png`; await putObjectFile(deps.storage, posterKey, posterPath, "image/png"); }
        } catch { posterKey = null; }
        await deps.repository.saveAsset({ id: assetId, name, ownerId: job.ownerId, kind: "video", source: "generated", storageKey: stored.key, contentType: "video/webm", bytes: stored.bytes, width: probe.width, height: probe.height, durationSec: probe.durationSec, posterKey, createdAt: iso(deps.clock.now()) });
        await beat({ progress: { fraction: 1, label: "Removing the background", etaSec: null } });
        return { assetId, model: payload.modelId } as CutoutResult;
      }
      const original = join(tmp, "cutout.png");
      await writeObjectFile(deps.storage, art.storageKey, original);
      let probe;
      try { probe = await probeMedia(original); } catch { throw new RiffError("invalid_input", "The result could not be read.", "Try again."); }
      assertImageOutput(probe, { contentType: art.contentType });
      const stored = await putObjectFile(deps.storage, `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.png`, original, art.contentType || "image/png");
      const name = `${payload.name || source.name || "Picture"} cutout`.slice(0, 80);
      await deps.repository.saveAsset({ id: assetId, name, ownerId: job.ownerId, kind: "image", source: "generated", storageKey: stored.key, contentType: stored.contentType, bytes: stored.bytes, width: probe.width, height: probe.height, durationSec: null, posterKey: stored.bytes <= 1_500_000 ? stored.key : null, createdAt: iso(deps.clock.now()) });
      await beat({ progress: { fraction: 1, label: "Removing the background", etaSec: null } });
      const out: CutoutResult = { assetId, model: payload.modelId };
      return out;
    } finally {
      await removeDir(tmp);
    }
  };
}
