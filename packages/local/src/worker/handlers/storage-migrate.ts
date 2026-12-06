import type { ClaimedJob } from "@riff/core";
import { migrateObjects } from "../../storage/migrate.js";
import type { Storage } from "@riff/core";
import type { JobHandler, WorkerCtx } from "../registry.js";

export type StoragePair = { from: Storage; to: Storage };

/** Copies local objects into the bucket. Flip settings only after this returns. */
export function storageMigrateHandler(getPair: () => StoragePair): JobHandler {
  return async (job: ClaimedJob, ctx: WorkerCtx, signal: AbortSignal) => {
    const { from, to } = getPair();
    const prior = job.checkpoint as { cursor?: string } | null;
    const result = await migrateObjects(from, to, {
      cursor: prior?.cursor ?? null,
      signal,
      onProgress: async (state) => {
        await ctx.heartbeat({
          progress: {
            fraction: state.total === 0 ? 1 : (state.copied + state.skipped) / state.total,
            label: `Copying files · ${state.copied + state.skipped} of ${state.total}`,
            etaSec: null,
          },
          checkpoint: { cursor: state.key },
        });
      },
    });
    return { copied: result.copied, skipped: result.skipped };
  };
}
