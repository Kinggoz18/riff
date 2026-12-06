import { join } from "node:path";
import {
  assertTagPayload,
  parseBatchTags,
  parseTags,
  QA_TAG_BATCH_SYSTEM,
  QA_TAG_SYSTEM,
  RiffError,
  TAG_PAID_TIMEOUT_MS,
  type ClaimedJob,
  type Clock,
  type JobQueue,
  type Repository,
  type Storage,
  type TagResult,
  type UsageMeter,
} from "@riff/core";
import { clientForRole as defaultClientForRole } from "../../provider/for-role.js";
import type { SecretBox } from "../../secrets/secrets.js";
import type { SettingsStore } from "../../settings/settings-store.js";
import type { Ledger } from "../../ledger/reservations.js";
import type { AgentLog } from "../../ledger/agent-log.js";
import type { JobHandler, WorkerCtx } from "../registry.js";
import { enqueueTagJob } from "../../jobs/tag-api.js";
import { TagStore } from "../../qa/tags.js";
import { describeVision } from "../../vision/describe.js";
import { extractPercentFrames } from "../../ffmpeg/stills.js";
import { extractPoster } from "../../ffmpeg/poster.js";
import { jobTmpDir, removeDir, writeObjectFile } from "../../ffmpeg/files.js";

export type TagHandlerDeps = {
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  storage: Storage;
  repository: Repository;
  usage: UsageMeter;
  ledger: Ledger;
  log: AgentLog;
  tags: TagStore;
  dataDir: string;
  clock: Clock;
  clientFor?: typeof defaultClientForRole;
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

export function createTagHandler(getDeps: () => TagHandlerDeps): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const deps = getDeps();
    const payload = assertTagPayload(job.payload);
    const asset = await deps.repository.getAsset(payload.assetId);
    if (!asset || asset.ownerId !== job.ownerId) {
      throw new RiffError("not_found", "The still or clip was not found.", "Try again.");
    }
    const batchIds = payload.assetIds && payload.assetIds.length > 1 ? payload.assetIds : null;
    const generation = payload.generationId ? await deps.repository.getGeneration(payload.generationId) : null;
    const tmp = jobTmpDir(deps.dataDir, job.id);
    const startedAt = job.startedAt ? Date.parse(job.startedAt) : deps.clock.now();

    async function beat(update?: { progress?: { fraction: number; label: string; etaSec: number | null }; checkpoint?: unknown }) {
      const hb = await ctx.heartbeat(update);
      if (hb.cancelRequested) throw CANCELLED();
      return hb;
    }

    try {
      const mediaPath = join(tmp, asset.kind === "video" ? "clip.mp4" : "still.bin");
      await writeObjectFile(deps.storage, asset.storageKey, mediaPath);
      let frames: string[];
      const batchOrder: string[] = [];
      try {
        if (batchIds) {
          frames = [];
          for (const [i, id] of batchIds.entries()) {
            const row = id === asset.id ? asset : await deps.repository.getAsset(id);
            if (!row || row.ownerId !== job.ownerId || row.kind !== "image") continue;
            const src = id === asset.id ? mediaPath : join(tmp, `still-${i}.bin`);
            if (id !== asset.id) await writeObjectFile(deps.storage, row.storageKey, src);
            if (row.contentType === "image/png") {
              frames.push(src);
            } else {
              const png = join(tmp, `frame-${i}.png`);
              if (!(await extractPoster(src, png))) continue;
              frames.push(png);
            }
            batchOrder.push(id);
          }
        } else if (payload.mediaKind === "video" || asset.kind === "video") {
          frames = await extractPercentFrames({ inputPath: mediaPath, outputDir: join(tmp, "frames") });
        } else {
          const png = join(tmp, "frame.png");
          if (asset.contentType === "image/png") {
            frames = [mediaPath];
          } else {
            const ok = await extractPoster(mediaPath, png);
            if (!ok) throw new Error("poster");
            frames = [png];
          }
        }
      } catch {
        throw new RiffError("internal", "The labels could not be read.", "Try again.", { retryable: true });
      }
      if (frames.length === 0) {
        throw new RiffError("internal", "The labels could not be read.", "Try again.", { retryable: true });
      }
      const prompt = `${batchOrder.length > 1 ? QA_TAG_BATCH_SYSTEM : QA_TAG_SYSTEM}\n${generation?.prompt ?? ""}`;
      const projectId =
        generation && typeof generation.params.projectId === "string" ? generation.params.projectId : null;
      const { text, paid } = await describeVision(
        {
          jobId: job.id,
          ownerId: job.ownerId,
          projectId,
          role: "describe",
          usageKind: "tag",
          prompt,
          framePaths: frames,
          referenceUrls: [],
          timeoutMs: Math.min(job.timeoutMs, TAG_PAID_TIMEOUT_MS),
          startedAt,
          queue: deps.queue,
          settings: deps.settings,
          secrets: deps.secrets,
          storage: deps.storage,
          usage: deps.usage,
          ledger: deps.ledger,
          log: deps.log,
          clock: deps.clock,
          heartbeat: beat,
          sleep,
          progressLabel: "Tagging",
          clientFor: deps.clientFor,
        },
        signal,
      );
      if (batchOrder.length > 1) {
        const rows = parseBatchTags(text, batchOrder.length);
        const tagsByAsset: Record<string, string[]> = {};
        const missed: string[] = [];
        for (const [i, id] of batchOrder.entries()) {
          const got = rows[i];
          if (got) {
            tagsByAsset[id] = got;
            await deps.tags.replace(id, got);
          } else {
            missed.push(id);
          }
        }
        for (const id of missed) {
          await enqueueTagJob({
            ownerId: job.ownerId,
            queue: deps.queue,
            assetId: id,
            generationId: payload.generationId,
            mediaKind: "image",
            groupId: job.groupId,
          });
        }
        deps.log.append({
          jobId: job.id,
          projectId,
          actor: "runner",
          action: missed.length === 0 ? "tagged" : "unreadable",
          stage: "tag",
          detail: { assetIds: batchOrder, tagsByAsset, retriedSingly: missed },
        });
        const first = tagsByAsset[payload.assetId] ?? Object.values(tagsByAsset)[0] ?? [];
        const batchOut: TagResult = {
          tags: first,
          tagsByAsset,
          costMicroUsd: paid.costMicroUsd,
          costSource: paid.costSource,
          providerJobId: paid.predictionId,
        };
        return batchOut;
      }
      const parsed = parseTags(text);
      const tags = "error" in parsed ? [] : parsed;
      if (tags.length > 0) await deps.tags.replace(payload.assetId, tags);
      deps.log.append({
        jobId: job.id,
        projectId,
        actor: "runner",
        action: tags.length > 0 ? "tagged" : "unreadable",
        stage: "tag",
        detail: { assetId: payload.assetId, tags },
      });
      const out: TagResult = {
        tags,
        costMicroUsd: paid.costMicroUsd,
        costSource: paid.costSource,
        providerJobId: paid.predictionId,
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
