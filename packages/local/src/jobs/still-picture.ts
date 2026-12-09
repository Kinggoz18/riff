import { invalidInput, iso, newId, notFound, systemClock, type Clock, type Repository, type Storage } from "@riff/core";
import { textImage } from "../ffmpeg/text-image.js";
import { ensureEditorSequence } from "./sequence-api.js";
import { findPlannerProject } from "./plan-api.js";

const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
const MAX_PIXELS = 25_000_000;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

async function readBytes(storage: Storage, key: string): Promise<Uint8Array> {
  const got = await storage.get(key);
  if (!got) throw notFound("The photo");
  const chunks: Uint8Array[] = []; let total = 0;
  for await (const chunk of got.body) {
    total += chunk.byteLength;
    if (total > MAX_SOURCE_BYTES) throw invalidInput("This photo is too large to save here.", "Use a photo under 40 MB.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/**
 * A photo on the Editor's timeline saved as a picture of its own, as the preview shows it: its crop and zoom (the window an
 * export would cut, brought back to the photo's size) and every text on it, in its font and style, at the photo's own size.
 * Transparency stays (a photo whose background was removed stays clear). The new picture goes to Assets beside the
 * original, which is left as it was. Runs here and costs nothing.
 */
export async function saveEditorPicture(opts: {
  ownerId: string; projectId?: string; clipId: string;
  repository: Repository; storage: Storage; clock?: Clock;
}): Promise<{ assetId: string; name: string; width: number; height: number }> {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Choose a photo on the timeline.", "Select it, then save it as a picture.");
  const sequence = await ensureEditorSequence({ ownerId: opts.ownerId, projectId: project.id, repository: opts.repository });
  const clip = sequence.clips.find((row) => row.id === opts.clipId);
  if (!clip || clip.media !== "still" || !clip.assetId) throw invalidInput("Choose a photo on the timeline.", "Select it, then save it as a picture.");
  const asset = await opts.repository.getAsset(clip.assetId);
  if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "image") throw invalidInput("This photo is missing.", "Remove it or add it again.");
  const { default: sharp } = await import("sharp");
  const { data, info } = await sharp(await readBytes(opts.storage, asset.storageKey), { limitInputPixels: MAX_PIXELS, failOn: "none" }).rotate().ensureAlpha().raw().toBuffer({ resolveWithObject: true })
    .catch(() => { throw invalidInput("This photo could not be read.", "Add it again as a PNG, JPEG or WebP."); });
  const width = info.width, height = info.height;
  let picture = sharp(data, { raw: { width, height, channels: 4 } });
  const crop = clip.crop;
  if (crop && crop.zoom > 1) {
    // The window an export cuts (`cropFilter`), brought back to the photo's own size.
    const w = Math.min(width, even(width / crop.zoom)), h = Math.min(height, even(height / crop.zoom));
    picture = sharp(await picture.extract({ left: Math.round((width - w) * crop.x), top: Math.round((height - h) * crop.y), width: w, height: h }).resize(width, height, { kernel: "lanczos3" }).raw().toBuffer(), { raw: { width, height, channels: 4 } });
  }
  const texts = await Promise.all((clip.texts ?? []).map((text) => textImage(text, width, height)));
  const png = await (texts.length ? picture.composite(texts.map((input) => ({ input }))) : picture).png({ compressionLevel: 9 }).toBuffer();
  const clock = opts.clock ?? systemClock;
  const id = newId("asset", clock);
  const stored = await opts.storage.put(`assets/${opts.ownerId.toLowerCase()}/${id.toLowerCase()}/original.png`, png, { contentType: "image/png", contentLength: png.byteLength });
  const name = `${(clip.title || asset.name || "Photo").slice(0, 72)} edited`;
  await opts.repository.saveAsset({
    id, name, ownerId: opts.ownerId, kind: "image", source: "generated", storageKey: stored.key, contentType: "image/png", bytes: stored.bytes,
    width, height, durationSec: null, posterKey: null, createdAt: iso(clock.now()),
  });
  return { assetId: id, name, width, height };
}
