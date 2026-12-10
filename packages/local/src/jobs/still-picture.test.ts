import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { MemoryRepository, MemoryStorage } from "@riff/core/testing";
import { STILL_DEFAULT_MS, STILL_SOURCE_MS } from "@riff/core";
import { ensurePlannerProject } from "./plan-api.js";
import { editEditorSequence } from "./sequence-api.js";
import { parsePictureOptions, saveEditorPicture } from "./still-picture.js";

/** A 400×300 photo: red on the left half, blue on the right, and transparent in the top-left corner. */
async function seeded(effects: Record<string, unknown> = {}) {
  const repository = new MemoryRepository(); const storage = new MemoryStorage();
  const rgba = Buffer.alloc(400 * 300 * 4);
  for (let y = 0; y < 300; y++) for (let x = 0; x < 400; x++) rgba.set(x < 50 && y < 50 ? [0, 0, 0, 0] : x < 200 ? [220, 20, 20, 255] : [20, 20, 220, 255], (y * 400 + x) * 4);
  const png = await sharp(rgba, { raw: { width: 400, height: 300, channels: 4 } }).png().toBuffer();
  await storage.put("assets/u1/pic/original.png", png, { contentType: "image/png", contentLength: png.byteLength });
  await repository.saveAsset({ id: "pic", name: "Poster", ownerId: "u1", kind: "image", source: "upload", storageKey: "assets/u1/pic/original.png", contentType: "image/png", bytes: png.byteLength, width: 400, height: 300, durationSec: null, posterKey: null, createdAt: "2026-12-09T00:00:00.000Z" });
  const project = await ensurePlannerProject({ ownerId: "u1", repository });
  await editEditorSequence({ ownerId: "u1", projectId: project.id, expectedRevision: 0, repository,
    edit: { action: "add", clip: { id: "p1", shotId: null, generationId: null, assetId: "pic", title: "Poster", media: "still", sourceDurationMs: STILL_SOURCE_MS, trimInMs: 0, trimOutMs: STILL_DEFAULT_MS, ...effects } } });
  return { repository, storage, projectId: project.id };
}
const pixel = async (png: Buffer, x: number, y: number) => {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return [...data.subarray((y * info.width + x) * 4, (y * info.width + x) * 4 + 4)];
};
const bytesOf = async (storage: MemoryStorage, key: string) => { const out: Uint8Array[] = []; for await (const chunk of (await storage.get(key))!.body) out.push(chunk); return Buffer.concat(out); };

describe("saving a photo as a picture", () => {
  it("keeps its size and transparency, and adds it to Assets beside the original", async () => {
    const { repository, storage, projectId } = await seeded();
    const saved = await saveEditorPicture({ ownerId: "u1", projectId, clipId: "p1", repository, storage });
    expect(saved).toMatchObject({ name: "Poster edited", width: 400, height: 300 });
    const asset = await repository.getAsset(saved.assetId);
    expect(asset).toMatchObject({ kind: "image", contentType: "image/png", ownerId: "u1" });
    const png = await bytesOf(storage, asset!.storageKey);
    expect((await pixel(png, 10, 10))[3]).toBe(0);
    expect((await pixel(png, 100, 150))[0]).toBeGreaterThan(200);
    expect(await repository.getAsset("pic")).toMatchObject({ source: "upload" });
  });

  it("cuts the zoomed window as an export does and brings it back to full size", async () => {
    // Zoomed 2x on the right half: all blue, at the photo's own size.
    const { repository, storage, projectId } = await seeded({ crop: { zoom: 2, x: 1, y: 0.5 } });
    const saved = await saveEditorPicture({ ownerId: "u1", projectId, clipId: "p1", repository, storage });
    const png = await bytesOf(storage, (await repository.getAsset(saved.assetId))!.storageKey);
    expect((await sharp(png).metadata()).width).toBe(400);
    for (const [x, y] of [[20, 150], [380, 150]]) expect((await pixel(png, x!, y!))[2]).toBeGreaterThan(200);
  });

  it("draws its text in place, in its own colour", async () => {
    const { repository, storage, projectId } = await seeded({ texts: [{ id: "t", text: "SALE", startMs: 0, endMs: 2000, x: 0.5, y: 0.5, size: 0.2, color: "#ffff00", style: "plain" }] });
    const saved = await saveEditorPicture({ ownerId: "u1", projectId, clipId: "p1", repository, storage });
    const png = await bytesOf(storage, (await repository.getAsset(saved.assetId))!.storageKey);
    const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
    let yellow = 0;
    for (let i = 0; i < info.width * info.height; i++) if (data[i * info.channels]! > 200 && data[i * info.channels + 1]! > 200 && data[i * info.channels + 2]! < 80) yellow++;
    expect(yellow).toBeGreaterThan(300);
  });

  it("saves as JPEG with what is clear on white, or at a size of its own, filled or fitted", async () => {
    const { repository, storage, projectId } = await seeded();
    const jpeg = await saveEditorPicture({ ownerId: "u1", projectId, clipId: "p1", options: { format: "jpeg" }, repository, storage });
    const jpegAsset = (await repository.getAsset(jpeg.assetId))!;
    expect(jpegAsset.contentType).toBe("image/jpeg");
    const corner = await pixel(await bytesOf(storage, jpegAsset.storageKey), 10, 10);
    expect(corner.slice(0, 3).every((v) => v > 230)).toBe(true);
    const square = await saveEditorPicture({ ownerId: "u1", projectId, clipId: "p1", options: { format: "png", size: { width: 1080, height: 1080, fit: "pad" } }, repository, storage });
    expect([square.width, square.height]).toEqual([1080, 1080]);
    const padded = await bytesOf(storage, (await repository.getAsset(square.assetId))!.storageKey);
    // Fitted with bars: above the photo is clear.
    expect((await pixel(padded, 540, 20))[3]).toBe(0);
    expect(() => parsePictureOptions({ format: "gif" })).toThrow(/type/);
    expect(() => parsePictureOptions({ size: { width: 10, height: 10, fit: "crop" } })).toThrow(/size/);
  });

  it("refuses a clip that is not a photo, and someone else's edit", async () => {
    const { repository, storage, projectId } = await seeded();
    await expect(saveEditorPicture({ ownerId: "u1", projectId, clipId: "nope", repository, storage })).rejects.toThrow(/Choose a photo/);
    await expect(saveEditorPicture({ ownerId: "u2", projectId, clipId: "p1", repository, storage })).rejects.toThrow();
  });
});
