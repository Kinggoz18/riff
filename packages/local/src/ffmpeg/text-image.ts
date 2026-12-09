import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import nodeModule from "node:module";
import { dirname, join } from "node:path";
import { type ClipText, type TextFont, type TextStyle } from "@riff/core";

const escapeXml = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Word-wraps on a rough character budget so long lines stay inside the picture. */
export function wrapText(text: string, maxChars: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    if (line && `${line} ${word}`.length > maxChars) { lines.push(line); line = word; } else line = line ? `${line} ${word}` : word;
  }
  if (line) lines.push(line);
  return lines;
}

/** One font's letter shapes (`scripts/fonts/text-glyphs.py`): outlines in font units, advances, and kerning by letter pair. */
type Glyphs = { unitsPerEm: number; ascender: number; descender: number; glyphs: Record<string, [number, string]>; kern: Record<string, number> };

/**
 * The folder of letter shapes text is drawn with (`packages/local/assets/fonts`), found from the running app's folder as the
 * face model's files are (a bundler would write the build machine's path into `import.meta.url`), or named by
 * RIFF_TEXT_FONTS. Null when it cannot be found: text is then drawn with the fonts the machine has.
 */
export function textFontsDir(): string | null {
  const candidates = [process.env.RIFF_TEXT_FONTS ?? ""];
  try {
    const require: NodeRequire = Reflect.apply(nodeModule.createRequire, undefined, [join(process.cwd(), "package.json")]);
    candidates.push(join(dirname(require.resolve("@riff/local/package.json")), "assets", "fonts"));
  } catch { /* not installed beside this app */ }
  candidates.push(join(process.cwd(), "packages", "local", "assets", "fonts"), join(process.cwd(), "vendor", "riff", "packages", "local", "assets", "fonts"), join(process.cwd(), "..", "..", "packages", "local", "assets", "fonts"));
  return candidates.find((dir) => dir && existsSync(join(dir, "sans.glyphs.json"))) ?? null;
}

const loaded = new Map<string, Glyphs>();
function glyphsOf(dir: string, font: TextFont): Glyphs {
  const key = join(dir, `${font}.glyphs.json`);
  let found = loaded.get(key);
  if (!found) { found = JSON.parse(readFileSync(key, "utf8")) as Glyphs; loaded.set(key, found); }
  return found;
}

/** A letter the font lacks takes about this much of an em, and is drawn with the machine's own font. */
const MISSING_ADVANCE = 0.6;

/** How wide a run of text is, in font units, with its kerning. */
function runWidth(g: Glyphs, text: string): number {
  let width = 0;
  const letters = [...text];
  letters.forEach((ch, i) => {
    width += g.glyphs[ch]?.[0] ?? MISSING_ADVANCE * g.unitsPerEm;
    const next = letters[i + 1];
    if (next) width += g.kern[ch + next] ?? 0;
  });
  return width;
}

/** Words into lines no wider than `max` (font units); a word longer than a line stays whole on its own line. */
function wrapGlyphs(g: Glyphs, text: string, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of text.split(" ")) {
    const next = line ? `${line} ${word}` : word;
    if (line && runWidth(g, next) > max) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

/**
 * The text as SVG shapes: each letter's outline placed by its advance and kerning, every line centred on `cx`, the block
 * centred on `cy` and kept inside the picture. Returns the shapes, the block's bounds, and letters the font lacked as text.
 */
function layout(g: Glyphs, text: string, fontSize: number, width: number, height: number, cx: number, cy: number) {
  const scale = fontSize / g.unitsPerEm;
  const lines = wrapGlyphs(g, text, (width * 0.9) / scale);
  const lineHeight = (g.ascender - g.descender) * scale * 1.12;
  const widths = lines.map((line) => runWidth(g, line) * scale);
  const blockW = Math.max(...widths), blockH = lineHeight * lines.length;
  const margin = fontSize * 0.5;
  const left = Math.min(Math.max(margin, cx - blockW / 2), Math.max(margin, width - margin - blockW));
  const top = Math.min(Math.max(margin, cy - blockH / 2), Math.max(margin, height - margin - blockH));
  const shapes: string[] = [];
  const fallback: string[] = [];
  lines.forEach((line, i) => {
    let x = left + (blockW - widths[i]!) / 2;
    const baseline = top + i * lineHeight + (lineHeight - (g.ascender - g.descender) * scale) / 2 + g.ascender * scale;
    const letters = [...line];
    letters.forEach((ch, j) => {
      const glyph = g.glyphs[ch];
      if (glyph) {
        if (glyph[1]) shapes.push(`<path transform="translate(${x.toFixed(2)} ${baseline.toFixed(2)}) scale(${scale.toFixed(5)} ${(-scale).toFixed(5)})" d="${glyph[1]}"/>`);
      } else if (ch.trim()) {
        fallback.push(`<text x="${x.toFixed(2)}" y="${baseline.toFixed(2)}" font-size="${fontSize}" font-family="sans-serif" font-weight="700">${escapeXml(ch)}</text>`);
      }
      x += (glyph?.[0] ?? MISSING_ADVANCE * g.unitsPerEm) * scale;
      const next = letters[j + 1];
      if (next) x += (g.kern[ch + next] ?? 0) * scale;
    });
  });
  return { shapes: shapes.join(""), fallback: fallback.join(""), box: { x: left, y: top, w: blockW, h: blockH } };
}

/** The old drawing, with the machine's own fonts: used only where the letter shapes cannot be found. */
async function systemTextImage(text: ClipText, width: number, height: number): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  const fontSize = Math.max(12, Math.round(text.size * height));
  const lines = wrapText(text.text, Math.max(8, Math.floor((width * 0.9) / (fontSize * 0.55))));
  const lineHeight = fontSize * 1.2;
  const top = text.y * height - ((lines.length - 1) * lineHeight) / 2;
  const tspans = lines.map((line, i) => `<text x="${(text.x * width).toFixed(1)}" y="${(top + i * lineHeight).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="Saira, 'Helvetica Neue', Helvetica, Arial, sans-serif" font-weight="800" font-size="${fontSize}" fill="${text.color}" stroke="#000000" stroke-opacity="0.85" stroke-width="${Math.max(2, Math.round(fontSize / 9))}" paint-order="stroke" stroke-linejoin="round">${escapeXml(line)}</text>`).join("");
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${tspans}</svg>`)).png().toBuffer();
}

/**
 * The SVG for one text over a picture of `width` by `height`: its letters as shapes in its font, centred where it was placed
 * (`x`, `y`), wrapped to 90% of the width, with its look: an outline all round, a soft shadow, a dark box behind it, or plain.
 */
export function textSvg(text: ClipText, width: number, height: number, dir: string): string {
  const style: TextStyle = text.style ?? "outline";
  const g = glyphsOf(dir, text.font ?? "sans");
  const fontSize = Math.max(12, Math.round(text.size * height));
  const { shapes, fallback, box } = layout(g, text.text, fontSize, width, height, text.x * width, text.y * height);
  const letters = `${shapes}${fallback}`;
  const ring = Math.max(2, fontSize / 9);
  const layers: string[] = [];
  let defs = "";
  if (style === "outline") {
    // Each letter is scaled from font units, so its stroke is given in them; a letter drawn by the machine's font is in pixels.
    const units = (ring * 2) / (fontSize / g.unitsPerEm);
    layers.push(`<g fill="#000000" stroke="#000000" stroke-linejoin="round" opacity="0.85"><g stroke-width="${units.toFixed(1)}">${shapes}</g><g stroke-width="${(ring * 2).toFixed(2)}">${fallback}</g></g>`);
  } else if (style === "shadow") {
    const sigma = Math.max(1, fontSize * 0.07), shift = Math.max(1, fontSize * 0.06);
    defs = `<defs><filter id="soft" x="-20%" y="-20%" width="140%" height="160%"><feGaussianBlur stdDeviation="${sigma.toFixed(2)}"/></filter></defs>`;
    layers.push(`<g fill="#000000" opacity="0.75" filter="url(#soft)" transform="translate(${shift.toFixed(2)} ${shift.toFixed(2)})">${letters}</g>`);
  } else if (style === "box") {
    const px = fontSize * 0.45, py = fontSize * 0.22;
    layers.push(`<rect x="${(box.x - px).toFixed(2)}" y="${(box.y - py).toFixed(2)}" width="${(box.w + px * 2).toFixed(2)}" height="${(box.h + py * 2).toFixed(2)}" rx="${(fontSize * 0.28).toFixed(2)}" fill="#000000" fill-opacity="0.6"/>`);
  }
  layers.push(`<g fill="${text.color}">${letters}</g>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defs}${layers.join("")}</svg>`;
}

/**
 * One transparent canvas-sized PNG with the text drawn on it. ffmpeg here may not carry drawtext, so text is drawn as a
 * picture and laid over the clip for its time range. The letters are shapes made from the app's own fonts, so an export
 * looks as the preview does on any machine, whatever fonts it has.
 */
export async function renderTextImage(path: string, text: ClipText, width: number, height: number, dir = textFontsDir()): Promise<void> {
  await writeFile(path, await textImage(text, width, height, dir));
}

/** The same text picture as a PNG in memory, for laying over a still (Save as a picture). */
export async function textImage(text: ClipText, width: number, height: number, dir = textFontsDir()): Promise<Buffer> {
  const { default: sharp } = await import("sharp");
  return dir ? sharp(Buffer.from(textSvg(text, width, height, dir))).png().toBuffer() : systemTextImage(text, width, height);
}
