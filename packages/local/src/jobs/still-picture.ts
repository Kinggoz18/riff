import { invalidInput, iso, newId, notFound, systemClock, type Clock, type Repository, type Storage } from "@riff/core";
import { textImage } from "../ffmpeg/text-image.js";
import { ensureEditorSequence } from "./sequence-api.js";
import { findPlannerProject } from "./plan-api.js";

const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
const MAX_PIXELS = 25_000_000;
const even = (n: number) => Math.max(2, Math.round(n / 2) * 2);

/** How a picture is saved: its file type, and a size of its own or the photo's. */
export type PictureFormat = "png" | "jpeg" | "webp";
export type PictureOptions = { format?: PictureFormat; size?: { width: number; height: number; fit: "crop" | "pad" } | null };
const FORMATS: Record<PictureFormat, { type: string; ext: string }> = { png: { type: "image/png", ext: "png" }, jpeg: { type: "image/jpeg", ext: "jpg" }, webp: { type: "image/webp", ext: "webp" } };

/** The options as asked for, or refused in plain words. */
export function parsePictureOptions(raw: unknown): PictureOptions {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const format = row.format === undefined ? "png" : row.format;
  if (format !== "png" && format !== "jpeg" && format !== "webp") throw invalidInput("That picture type is not offered.", "Choose PNG, JPEG or WebP.");
  const size = row.size as Record<string, unknown> | null | undefined;
  if (size === undefined || size === null) return { format };
  const ok = (n: unknown) => typeof n === "number" && Number.isInteger(n) && n >= 64 && n <= 4096;
  if (!ok(size.width) || !ok(size.height) || (size.fit !== "crop" && size.fit !== "pad")) throw invalidInput("That picture size is not valid.", "Choose one of the sizes listed.");
  return { format, size: { width: size.width as number, height: size.height as number, fit: size.fit } };
}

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
 * original, which is left as it was. It can be saved as PNG (keeps transparency), JPEG or WebP, at the photo's own size or a
 * size of its own (cropped to fill or fitted with bars). Runs here and costs nothing.
 */
export async function saveEditorPicture(opts: {
  ownerId: string; projectId?: string; clipId: string; options?: PictureOptions;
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
  // A size of its own: the photo cropped to fill it or fitted inside it, then the text placed on that frame, as an export does.
  const size = opts.options?.size ?? null;
  const format = opts.options?.format ?? "png";
  const outW = size?.width ?? width, outH = size?.height ?? height;
  // JPEG has no transparency: what is clear sits on the colour chosen behind it, white unless set.
  const behind = format === "jpeg" ? hexColour(clip.background ?? "#ffffff") : { r: 0, g: 0, b: 0, alpha: 0 };
  if (size) {
    const fitted = await picture.resize(outW, outH, { fit: size.fit === "crop" ? "cover" : "contain", background: behind, kernel: "lanczos3" }).raw().toBuffer();
    picture = sharp(fitted, { raw: { width: outW, height: outH, channels: 4 } });
  }
  const texts = await Promise.all((clip.texts ?? []).map((text) => textImage(text, outW, outH)));
  let drawn = texts.length ? sharp(await picture.composite(texts.map((input) => ({ input }))).raw().toBuffer(), { raw: { width: outW, height: outH, channels: 4 } }) : picture;
  if (format === "jpeg") drawn = drawn.flatten({ background: behind });
  const png = await (format === "jpeg" ? drawn.jpeg({ quality: 92, mozjpeg: true }) : format === "webp" ? drawn.webp({ quality: 92 }) : drawn.png({ compressionLevel: 9 })).toBuffer();
  const clock = opts.clock ?? systemClock;
  const id = newId("asset", clock);
  const kind = FORMATS[format];
  const stored = await opts.storage.put(`assets/${opts.ownerId.toLowerCase()}/${id.toLowerCase()}/original.${kind.ext}`, png, { contentType: kind.type, contentLength: png.byteLength });
  const name = `${(clip.title || asset.name || "Photo").slice(0, 72)} edited`;
  await opts.repository.saveAsset({
    id, name, ownerId: opts.ownerId, kind: "image", source: "generated", storageKey: stored.key, contentType: kind.type, bytes: stored.bytes,
    width: outW, height: outH, durationSec: null, posterKey: null, createdAt: iso(clock.now()),
  });
  return { assetId: id, name, width: outW, height: outH };
}

function hexColour(hex: string): { r: number; g: number; b: number; alpha: number } {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  const n = m ? parseInt(m[1]!, 16) : 0xffffff;
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255, alpha: 1 };
}
