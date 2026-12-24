import { join } from "node:path";
import { describe, expect, it } from "vitest";
import sharp from "sharp";
import { parseTexts, type ClipText } from "@riff/core";
import { textFontsDir, textSvg, wrapText } from "./text-image.js";

const base: ClipText = { id: "t", text: "Hello iii", startMs: 0, endMs: 1000, x: 0.5, y: 0.5, size: 0.12, color: "#ffffff" };
const dir = textFontsDir()!;
/** The leftmost and rightmost columns with any ink, and whether the middle has a dark box. */
async function ink(svg: string) {
  const { data, info } = await sharp(Buffer.from(svg)).raw().toBuffer({ resolveWithObject: true });
  let left = info.width, right = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * info.channels + 3]! > 30) { left = Math.min(left, x); right = Math.max(right, x); }
  return { left, right, width: info.width };
}

describe("text in an export", () => {
  it("finds the letter shapes that travel with the app", () => {
    expect(dir).toBeTruthy();
    expect(join(dir, "sans.glyphs.json")).toMatch(/assets\/fonts\/sans\.glyphs\.json$/);
  });

  it("draws letters as shapes in the chosen font, the same on any machine", () => {
    const svg = textSvg(base, 640, 360, dir);
    expect(svg).toContain("<path");
    expect(svg).not.toContain("<text");
    expect(textSvg(base, 640, 360, dir)).toBe(svg);
    expect(textSvg({ ...base, font: "mono" }, 640, 360, dir)).not.toBe(svg);
  });

  it("centres text where it was placed, wraps it inside the picture, and keeps it in frame near an edge", async () => {
    const middle = await ink(textSvg(base, 640, 360, dir));
    expect(Math.abs((middle.left + middle.right) / 2 - 320)).toBeLessThan(12);
    const long = await ink(textSvg({ ...base, text: "A much longer line of words that cannot fit on one line of this picture at all", size: 0.1 }, 640, 360, dir));
    expect(long.left).toBeGreaterThan(0); expect(long.right).toBeLessThan(640);
    const edge = await ink(textSvg({ ...base, x: 0.98 }, 640, 360, dir));
    expect(edge.right).toBeLessThan(640);
  });

  it("gives each style its look: an outline, a shadow, a box behind, or plain", async () => {
    const plain = textSvg({ ...base, style: "plain" }, 640, 360, dir);
    expect(textSvg({ ...base, style: "box" }, 640, 360, dir)).toContain("<rect");
    expect(textSvg({ ...base, style: "shadow" }, 640, 360, dir)).toContain("feGaussianBlur");
    expect(textSvg(base, 640, 360, dir)).toContain('stroke="#000000"');
    expect(plain).not.toMatch(/<rect|feGaussianBlur|stroke=/);
  });

  it("draws a letter the font lacks with the machine's own font, in its place", () => {
    const svg = textSvg({ ...base, text: "Ẹ̀kọ́" }, 640, 360, dir);
    expect(svg).toContain("<text");
  });

  it("wraps Japanese, which has no spaces, inside the picture, and gives each letter its full width", () => {
    const text = "お前は、オレの予想通りのものしか見せない。";
    const at = [...textSvg({ ...base, text, size: 0.1, style: "plain" }, 360, 640, dir).matchAll(/<text x="([\d.]+)" y="([\d.]+)"/g)].map((m) => [Number(m[1]), Number(m[2])] as const);
    expect(at).toHaveLength([...text].length);
    expect(new Set(at.map(([, y]) => y)).size).toBeGreaterThan(2);
    for (const [i, [x, y]] of at.entries()) {
      expect(x).toBeGreaterThan(0); expect(x + 64).toBeLessThan(361);
      if (i && at[i - 1]![1] === y) expect(x - at[i - 1]![0]).toBeCloseTo(64, 0);
    }
    expect(wrapText(text, 12).join("")).toBe(text);
    expect(wrapText(text, 12).length).toBeGreaterThan(2);
    expect(wrapText("one two three", 8)).toEqual(["one two", "three"]);
  });

  it("keeps a text's font and style, and leaves out the defaults, as saved before they could be chosen", () => {
    expect(parseTexts([{ ...base, font: "display", style: "box" }])[0]).toMatchObject({ font: "display", style: "box" });
    expect(parseTexts([{ ...base, font: "sans", style: "outline" }])[0]).toEqual(base);
    expect(() => parseTexts([{ ...base, font: "comic" }])).toThrow(/font/);
    expect(() => parseTexts([{ ...base, style: "neon" }])).toThrow(/style/);
  });
});
