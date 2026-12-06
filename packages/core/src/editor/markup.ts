import { invalidInput } from "../errors.js";
import type { Json } from "../json.js";

export type MarkupArrow = { kind: "arrow"; x1: number; y1: number; x2: number; y2: number };
export type MarkupNote = { kind: "note"; x: number; y: number; text: string };
export type MarkupItem = MarkupArrow | MarkupNote;

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export function emptyMarkup(): MarkupItem[] {
  return [];
}

export function parseMarkup(raw: unknown): MarkupItem[] {
  if (raw === null || raw === undefined) return [];
  if (!Array.isArray(raw)) throw invalidInput("The mark-up could not be saved.", "Try again.");
  const out: MarkupItem[] = [];
  for (const row of raw) {
    if (!row || typeof row !== "object" || Array.isArray(row)) continue;
    const rec = row as Record<string, unknown>;
    if (rec.kind === "arrow") {
      const x1 = typeof rec.x1 === "number" ? rec.x1 : NaN;
      const y1 = typeof rec.y1 === "number" ? rec.y1 : NaN;
      const x2 = typeof rec.x2 === "number" ? rec.x2 : NaN;
      const y2 = typeof rec.y2 === "number" ? rec.y2 : NaN;
      if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
      out.push({ kind: "arrow", x1: clamp01(x1), y1: clamp01(y1), x2: clamp01(x2), y2: clamp01(y2) });
      continue;
    }
    if (rec.kind === "note") {
      const x = typeof rec.x === "number" ? rec.x : NaN;
      const y = typeof rec.y === "number" ? rec.y : NaN;
      const text = typeof rec.text === "string" ? rec.text.trim() : "";
      if (!Number.isFinite(x) || !Number.isFinite(y) || !text) continue;
      out.push({ kind: "note", x: clamp01(x), y: clamp01(y), text: text.slice(0, 200) });
    }
  }
  return out;
}

export function markupNote(items: MarkupItem[]): string {
  return items
    .filter((row): row is MarkupNote => row.kind === "note")
    .map((row) => row.text)
    .join(" ");
}

export function markupAsJson(items: MarkupItem[]): Json {
  return items.map((row) => ({ ...row }));
}
