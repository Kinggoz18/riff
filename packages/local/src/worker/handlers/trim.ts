import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import {
  assertTrimPayload,
  iso,
  newId,
  RiffError,
  type ArtifactStore,
  type ClaimedJob,
  type Clock,
  type Repository,
  type Storage,
  type TrimResult,
} from "@riff/core";
import { jobTmpDir, putObjectFile, readFileChunks, removeDir, writeObjectFile } from "../../ffmpeg/files.js";
import { extractPoster, probeMedia } from "../../ffmpeg/poster.js";
import { trimClip } from "../../ffmpeg/trim.js";
import { saveTrimmedClipReference } from "../../jobs/library-api.js";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type TrimHandlerDeps = {
  storage: Storage;
  artifacts: ArtifactStore;
  repository: Repository;
  dataDir: string;
  clock: Clock;
};

const CANCELLED = () => new RiffError("cancelled", "This job was cancelled.", "Start a new one if you still want it.");

export function createTrimHandler(getDeps: () => TrimHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertTrimPayload(job.payload);
    const tmp = jobTmpDir(deps.dataDir, job.id);
    await mkdir(tmp, { recursive: true });
    try {
      const asset = await deps.repository.getAsset(payload.assetId);
      if ((!asset && !payload.storageKey) || (asset && (asset.ownerId !== job.ownerId || asset.kind !== "video"))) {
        throw new RiffError("invalid_input", "This clip is missing.", "Reshoot the shot.");
      }
      const src = join(tmp, "src.mp4");
      const dest = join(tmp, "trim.mp4");
      await writeObjectFile(deps.storage, payload.storageKey ?? asset!.storageKey, src);
      await ctx.heartbeat({ progress: { fraction: 0.2, label: "Rendering", etaSec: null } });
      await trimClip(src, dest, payload.trimInMs, payload.trimOutMs, signal);
      if (signal.aborted) throw CANCELLED();
      const probe = await probeMedia(dest);
      await deps.artifacts.put(readFileChunks(dest), {
        kind: "video",
        contentType: "video/mp4",
        inputs: { shotId: payload.shotId, trimInMs: payload.trimInMs, trimOutMs: payload.trimOutMs },
        jobId: job.id,
      });
      const assetId = newId("asset", deps.clock);
      const assetKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.mp4`;
      const stored = await putObjectFile(deps.storage, assetKey, dest, "video/mp4");
      const posterPath = join(tmp, "poster.png");
      let posterKey: string | null = null;
      try {
        if (await extractPoster(dest, posterPath)) {
          posterKey = `assets/${job.ownerId.toLowerCase()}/${assetId.toLowerCase()}/poster.png`;
          await putObjectFile(deps.storage, posterKey, posterPath, "image/png");
        }
      } catch {
        posterKey = null;
      }
      await deps.repository.saveAsset({
        id: assetId,
        ownerId: job.ownerId,
        kind: "video",
        source: "export",
        storageKey: stored.key,
        contentType: stored.contentType,
        bytes: stored.bytes,
        width: probe.width,
        height: probe.height,
        durationSec: probe.durationSec !== null && Number.isFinite(probe.durationSec) ? probe.durationSec : null,
        posterKey,
        createdAt: iso(deps.clock.now()),
      });
      const namedAsset = await deps.repository.getAsset(assetId);
      if (namedAsset) await deps.repository.saveAsset({ ...namedAsset, name: payload.name });
      const ref = await saveTrimmedClipReference({
        ownerId: job.ownerId,
        name: payload.name,
        assetId,
        repository: deps.repository,
        clock: deps.clock,
      });
      await ctx.heartbeat({ progress: { fraction: 1, label: "Rendering", etaSec: null } });
      const out: TrimResult = { assetId, referenceId: ref.id };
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
