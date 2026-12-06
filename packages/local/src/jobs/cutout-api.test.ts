import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { MemoryRepository, MemoryStorage } from "@riff/core/testing";
import { cutoutAsset } from "./cutout-api.js";
import { cutoutPlainBackground } from "../media/cutout.js";

/** A red disc on a plain backdrop. */
async function disc(backdrop: string, size = 200): Promise<Buffer> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><rect width="100%" height="100%" fill="${backdrop}"/><circle cx="${size / 2}" cy="${size / 2}" r="${size / 4}" fill="#d01030"/></svg>`;
  return sharp(Buffer.from(svg)).png().toBuffer();
}
async function alphaAt(png: Buffer, x: number, y: number): Promise<number> {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * info.width + x) * 4 + 3]!;
}

describe("plain background cutout", () => {
  it("makes the backdrop transparent and keeps the subject", async () => {
    const result = await cutoutPlainBackground(await disc("#f4f4f4"));
    expect(await alphaAt(result.png, 2, 2)).toBe(0);
    expect(await alphaAt(result.png, 197, 197)).toBe(0);
    expect(await alphaAt(result.png, 100, 100)).toBe(255);
    expect(result.removedShare).toBeGreaterThan(0.7);
    expect(result.backdrop[0]).toBeGreaterThan(230);
  });
  it("works on a coloured backdrop and keeps a hole inside the subject opaque", async () => {
    const ring = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><rect width="100%" height="100%" fill="#2040c0"/><circle cx="100" cy="100" r="70" fill="#f0c020"/><circle cx="100" cy="100" r="30" fill="#2040c0"/></svg>`;
    const result = await cutoutPlainBackground(await sharp(Buffer.from(ring)).png().toBuffer());
    expect(await alphaAt(result.png, 3, 3)).toBe(0);
    expect(await alphaAt(result.png, 100, 100)).toBe(255); // enclosed backdrop colour is not connected to the edge
    expect(await alphaAt(result.png, 100, 50)).toBe(255);
  });
  it("refuses a busy background instead of cutting it badly", async () => {
    const noise = Buffer.alloc(120 * 120 * 3); for (let i = 0; i < noise.length; i++) noise[i] = (i * 2654435761) % 251;
    const busy = await sharp(noise, { raw: { width: 120, height: 120, channels: 3 } }).png().toBuffer();
    await expect(cutoutPlainBackground(busy)).rejects.toThrow(/not plain enough/);
  });
  it("reports a picture with no backdrop to remove", async () => {
    const flat = await sharp({ create: { width: 80, height: 80, channels: 3, background: "#888888" } }).png().toBuffer();
    await expect(cutoutPlainBackground(flat)).rejects.toThrow(/Almost the whole picture/);
  });
  it("a stronger setting reaches a shaded backdrop that a weaker one stops short of", async () => {
    const shaded = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200"><defs><linearGradient id="g" x1="0" x2="1"><stop offset="0" stop-color="#e8e8e8"/><stop offset="1" stop-color="#b8b8b8"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="100" cy="100" r="40" fill="#d01030"/></svg>`;
    const png = await sharp(Buffer.from(shaded)).png().toBuffer();
    const low = await cutoutPlainBackground(png, "low").catch(() => null);
    const high = await cutoutPlainBackground(png, "high");
    expect(high.removedShare).toBeGreaterThan(low?.removedShare ?? 0);
  });
});

describe("cutoutAsset", () => {
  async function seeded() {
    const repository = new MemoryRepository(); const storage = new MemoryStorage();
    const bytes = await disc("#ffffff");
    await storage.put("assets/local/ast_src/original.png", bytes, { contentType: "image/png", contentLength: bytes.byteLength });
    await repository.saveAsset({ id: "ast_src", name: "Product", ownerId: "local", kind: "image", source: "upload", storageKey: "assets/local/ast_src/original.png", contentType: "image/png", bytes: bytes.byteLength, width: 200, height: 200, durationSec: null, posterKey: null, createdAt: "2026-01-01T00:00:00.000Z" });
    return { repository, storage };
  }
  it("preview saves nothing; saving adds a new PNG asset and leaves the original", async () => {
    const { repository, storage } = await seeded();
    const preview = await cutoutAsset({ ownerId: "local", assetId: "ast_src", preview: true, repository, storage });
    expect("preview" in preview && preview.preview.startsWith("data:image/png;base64,")).toBe(true);
    const saved = await cutoutAsset({ ownerId: "local", assetId: "ast_src", repository, storage });
    if (!("assetId" in saved)) throw new Error("expected an asset");
    expect(saved.name).toBe("Product cutout");
    const asset = await repository.getAsset(saved.assetId);
    expect(asset).toMatchObject({ kind: "image", contentType: "image/png", width: 200, height: 200, ownerId: "local" });
    const bytes = Buffer.concat(await (async () => { const out: Uint8Array[] = []; for await (const c of (await storage.get(asset!.storageKey))!.body) out.push(c); return out; })());
    expect(await alphaAt(bytes, 1, 1)).toBe(0);
    expect(await repository.getAsset("ast_src")).toMatchObject({ source: "upload" });
  });
  it("refuses another person's picture and clips", async () => {
    const { repository, storage } = await seeded();
    await expect(cutoutAsset({ ownerId: "someone-else", assetId: "ast_src", repository, storage })).rejects.toThrow(/not found/);
    await repository.saveAsset({ id: "ast_vid", ownerId: "local", kind: "video", source: "upload", storageKey: "assets/local/ast_vid/original.mp4", contentType: "video/mp4", bytes: 1, width: 1, height: 1, durationSec: 1, posterKey: null, createdAt: "2026-01-01T00:00:00.000Z" });
    await expect(cutoutAsset({ ownerId: "local", assetId: "ast_vid", repository, storage })).rejects.toThrow(/not found/);
  });
});
