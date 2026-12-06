import { join } from "node:path";
import { iso, newId, RiffError, type Clock, type LayoutRef, type Repository, type Storage } from "@riff/core";
import { putObjectFile } from "../ffmpeg/files.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { renderLayoutClip } from "./render.js";

/**
 * Draws the layout clip once and saves it as a video asset. The clip is plumbing for a blocked take, not something the person made,
 * so it is stored with source `frame`: the Library's Generated list shows only generated, stitched and exported clips.
 * A take that already has a clip (its draft, or an earlier try of the same scene) reuses it and nothing is drawn.
 */
export async function ensureLayoutAsset(opts: {
  layout: LayoutRef;
  ownerId: string;
  /** A clip id remembered by the job or the draft it was frozen from. */
  existingAssetId?: string | null;
  repository: Repository;
  storage: Storage;
  clock: Clock;
  tmp: string;
  signal?: AbortSignal;
}): Promise<{ assetId: string; drawn: boolean }> {
  for (const id of [opts.layout.assetId, opts.existingAssetId]) {
    if (!id) continue;
    const asset = await opts.repository.getAsset(id);
    if (asset && asset.ownerId === opts.ownerId && asset.kind === "video") return { assetId: id, drawn: false };
  }
  const path = join(opts.tmp, "layout.mp4");
  const clip = await renderLayoutClip(opts.layout.sceneSpec, path, { shortSide: opts.layout.shortSide, signal: opts.signal, ...(opts.layout.standIn ? { standIn: opts.layout.standIn } : {}) });
  const probe = await probeMedia(path);
  if (probe.codec !== "h264" || !(probe.durationSec && probe.durationSec > 0)) throw new RiffError("internal", "The layout clip could not be made.", "Try again. If it keeps failing, change the scene and retry.");
  const assetId = newId("asset", opts.clock);
  const key = `assets/${opts.ownerId.toLowerCase()}/${assetId.toLowerCase()}/original.mp4`;
  const stored = await putObjectFile(opts.storage, key, path, "video/mp4");
  await opts.repository.saveAsset({
    id: assetId,
    ownerId: opts.ownerId,
    kind: "video",
    source: "frame",
    storageKey: stored.key,
    contentType: stored.contentType,
    bytes: stored.bytes,
    width: clip.width,
    height: clip.height,
    durationSec: probe.durationSec,
    posterKey: null,
    createdAt: iso(opts.clock.now()),
  });
  return { assetId, drawn: true };
}
