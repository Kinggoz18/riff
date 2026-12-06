import { join } from "node:path";
import type { Repository, Storage } from "@riff/core";
import { writeObjectFile } from "../ffmpeg/files.js";
import { loadLandmarker } from "./model.js";

/** Reuse local inference for user-supplied first and last frames. */
export async function framesHaveFaces(opts: {
  assetIds: Array<string | null | undefined>;
  repository: Repository;
  storage: Storage;
  dataDir: string;
  tmp: string;
}): Promise<boolean> {
  const ids = [...new Set(opts.assetIds.filter((id): id is string => Boolean(id)))];
  if (!ids.length) return false;
  let detector: Awaited<ReturnType<typeof loadLandmarker>> | undefined;
  try {
    detector = await loadLandmarker(opts.dataDir);
    for (const [index, id] of ids.entries()) {
      const asset = await opts.repository.getAsset(id);
      if (!asset) continue;
      const path = join(opts.tmp, `face-input-${index}`);
      await writeObjectFile(opts.storage, asset.storageKey, path);
      if ((await detector.detect(path)).length > 0) return true;
    }
    return false;
  } catch {
    // Missing local inference is not a reason to stop a media call.
    return false;
  } finally {
    await detector?.close();
  }
}

const faceReads = new WeakMap<Repository, Map<string, { at: number; value: Promise<boolean> }>>();

/** Coalesce immutable media checks shared by review, enqueue, and workers. */
export async function mediaHaveFaces(opts: Parameters<typeof framesHaveFaces>[0] & { ownerId?: string }): Promise<boolean> {
  let cache = faceReads.get(opts.repository);
  if (!cache) { cache = new Map(); faceReads.set(opts.repository, cache); }
  for (const id of new Set(opts.assetIds.filter((id): id is string => Boolean(id)))) {
    const asset = await opts.repository.getAsset(id);
    if (!asset || (opts.ownerId && asset.ownerId !== opts.ownerId)) continue;
    const key = `${opts.dataDir}:${asset.id}:${asset.storageKey}:${asset.bytes}`;
    let hit = cache.get(key);
    if (!hit || Date.now() - hit.at > 60_000) {
      const value = (async () => {
        if (asset.kind !== "video") return framesHaveFaces({ ...opts, assetIds: [id] });
        const { mkdir } = await import("node:fs/promises");
        const { trackPrepared } = await import("../recast/track.js");
        const tmp = join(opts.tmp, "source-faces");
        await mkdir(tmp, { recursive: true });
        const path = join(tmp, "source.mp4");
        try {
          await writeObjectFile(opts.storage, asset.storageKey, path);
          return (await trackPrepared({ preparedPath: path, dataDir: opts.dataDir, tmp })).faceCount > 0;
        } catch { return false; }
      })().catch(() => false);
      hit = { at: Date.now(), value };
      cache.set(key, hit);
      if (cache.size > 256) cache.delete(cache.keys().next().value!);
    }
    if (await hit.value) return true;
  }
  return false;
}

/**
 * Which of these pictures show people, as indexes ("" entries are skipped). A setting picture with people in it is the one
 * most likely to bleed faces or clothes into the cast, so it is dropped first when a model has too little room.
 */
export function crowdedPictures(opts: Omit<Parameters<typeof framesHaveFaces>[0], "assetIds">): (assetIds: string[]) => Promise<Set<number>> {
  return async (assetIds) => {
    const out = new Set<number>();
    for (const [index, id] of assetIds.entries()) if (id && await mediaHaveFaces({ ...opts, assetIds: [id] })) out.add(index);
    return out;
  };
}
