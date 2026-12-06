import { writeFile } from "node:fs/promises";
import type { ClipText } from "@riff/core";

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

/**
 * One transparent canvas-sized PNG with the text drawn on it. ffmpeg here may not carry drawtext, so text is drawn
 * as a picture and laid over the clip for its time range.
 */
export async function renderTextImage(path: string, text: ClipText, width: number, height: number): Promise<void> {
  const { default: sharp } = await import("sharp");
  const fontSize = Math.max(12, Math.round(text.size * height));
  const lines = wrapText(text.text, Math.max(8, Math.floor((width * 0.9) / (fontSize * 0.55))));
  const lineHeight = fontSize * 1.2;
  const top = text.y * height - ((lines.length - 1) * lineHeight) / 2;
  const tspans = lines.map((line, i) => `<text x="${(text.x * width).toFixed(1)}" y="${(top + i * lineHeight).toFixed(1)}" text-anchor="middle" dominant-baseline="central" font-family="Saira, 'Helvetica Neue', Helvetica, Arial, sans-serif" font-weight="800" font-size="${fontSize}" fill="${text.color}" stroke="#000000" stroke-opacity="0.85" stroke-width="${Math.max(2, Math.round(fontSize / 9))}" paint-order="stroke" stroke-linejoin="round">${escapeXml(line)}</text>`).join("");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${tspans}</svg>`;
  await writeFile(path, await sharp(Buffer.from(svg)).png().toBuffer());
}
