import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { cutoutPlainBackground, parseCutoutRefine } from "./cutout.js";

/** A 40x40 white backdrop with a red 16x16 square in the middle. */
async function square(): Promise<Uint8Array> {
  const base = Buffer.alloc(40 * 40 * 3, 255);
  for (let y = 12; y < 28; y++) for (let x = 12; x < 28; x++) { const at = (y * 40 + x) * 3; base[at] = 220; base[at + 1] = 30; base[at + 2] = 30; }
  return sharp(base, { raw: { width: 40, height: 40, channels: 3 } }).png().toBuffer();
}
async function alphaAt(png: Buffer, x: number, y: number): Promise<number> {
  const { data } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return data[(y * 40 + x) * 4 + 3]!;
}
const opaque = async (png: Buffer) => { const { data } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); let n = 0; for (let i = 3; i < data.length; i += 4) if (data[i]! > 127) n++; return n; };

describe("cutout edge refinement", () => {
  it("parses and clamps the sliders, and treats zeros as no refinement", () => {
    expect(parseCutoutRefine({ feather: 9, choke: -7 })).toEqual({ feather: 4, choke: -2 });
    expect(parseCutoutRefine({ feather: 0, choke: 0 })).toBeUndefined();
    expect(parseCutoutRefine("x")).toBeUndefined();
  });

  it("leaves the default cutout unchanged", async () => {
    const plain = await cutoutPlainBackground(await square());
    const zero = await cutoutPlainBackground(await square(), "medium", undefined, undefined);
    expect(zero.png.equals(plain.png)).toBe(true);
    expect(await opaque(plain.png)).toBe(256);
  });

  it("choke pulls the edge in or lets the subject grow", async () => {
    const [tight, loose] = await Promise.all([
      cutoutPlainBackground(await square(), "medium", undefined, { feather: 0, choke: 2 }),
      cutoutPlainBackground(await square(), "medium", undefined, { feather: 0, choke: -2 }),
    ]);
    expect(await opaque(tight.png)).toBe(12 * 12);
    // Growth is four-neighbour, so the corners round off.
    expect(await opaque(loose.png)).toBeGreaterThan(18 * 18 + 40);
    expect(await opaque(loose.png)).toBeLessThanOrEqual(20 * 20);
  });

  it("feather softens the edge without moving the middle", async () => {
    const soft = await cutoutPlainBackground(await square(), "medium", undefined, { feather: 3, choke: 0 });
    expect(await alphaAt(soft.png, 20, 20)).toBe(255);
    const edge = await alphaAt(soft.png, 12, 20);
    expect(edge).toBeGreaterThan(20);
    expect(edge).toBeLessThan(235);
    expect(await alphaAt(soft.png, 2, 2)).toBe(0);
  });

  it("a preview smaller than the analysed copy is the same cutout, only smaller", async () => {
    // 800x600: analysed at its own size, previewed at 640 on the long edge, so the mask is resized for the preview.
    const photo = await sharp(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600"><rect width="100%" height="100%" fill="#f2f2f2"/><rect x="330" y="140" width="140" height="340" rx="40" fill="#c01030"/><rect x="370" y="90" width="60" height="70" fill="#202020"/></svg>')).png().toBuffer();
    const preview = await cutoutPlainBackground(photo, "medium", 640);
    const saved = await cutoutPlainBackground(photo, "medium");
    expect([preview.width, preview.height]).toEqual([640, 480]);
    const small = await sharp(saved.png).resize(640, 480).ensureAlpha().raw().toBuffer();
    const shown = await sharp(preview.png).ensureAlpha().raw().toBuffer();
    let differ = 0;
    for (let i = 3; i < shown.length; i += 4) if (Math.abs(shown[i]! - small[i]!) > 64) differ++;
    expect(differ / (640 * 480)).toBeLessThan(0.01);
    const alpha = (x: number, y: number) => shown[(y * 640 + x) * 4 + 3]!;
    expect(alpha(320, 250)).toBe(255); // the bottle
    expect(alpha(20, 20)).toBe(0); // the backdrop
    expect(alpha(320, 420)).toBe(0); // below the bottle
  });
});
