import { mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Repository, Storage } from "@riff/core";
import { extractPoster } from "../ffmpeg/poster.js";
import { putObjectFile, writeObjectFile } from "../ffmpeg/files.js";

const pending = new WeakMap<Repository, Promise<void>>();
const cursors = new WeakMap<Repository, string>();
/** Bounded maintenance for older generated clips. Never decode video on a read request. */
export function backfillVideoPosters(repository: Repository, storage: Storage, ownerId: string): Promise<void> {
  const prior = pending.get(repository);
  if (prior) return prior;
  const run = async () => {
    let cursor = cursors.get(repository);
    let made = 0;
    do {
      const page = await repository.listAssets(ownerId, { kind: "video", source: "generated" }, { limit: 5, ...(cursor ? { cursor } : {}) });
      for (const asset of page.items) {
        if (asset.posterKey) continue;
        const dir = await mkdtemp(join(tmpdir(), "riff-poster-"));
        try {
          const clip = join(dir, "clip.mp4"), poster = join(dir, "poster.png");
          await writeObjectFile(storage, asset.storageKey, clip);
          if (await extractPoster(clip, poster)) {
            const key = `assets/${ownerId.toLowerCase()}/${asset.id.toLowerCase()}/poster.png`;
            await putObjectFile(storage, key, poster, "image/png");
            const current = await repository.getAsset(asset.id);
            if (current && !current.posterKey) await repository.saveAsset({ ...current, posterKey: key });
          }
        } catch { /* A missing clip can be repaired on a later maintenance pass. */ }
        finally { await rm(dir, { recursive: true, force: true }); }
        made += 1;
        if (made >= 5) {
          if (page.nextCursor) cursors.set(repository, page.nextCursor);
          else cursors.delete(repository);
          return;
        }
      }
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    cursors.delete(repository);
  };
  const task = run().finally(() => pending.delete(repository));
  pending.set(repository, task);
  return task;
}
