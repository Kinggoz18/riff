import { invalidInput } from "./errors.js";
import type { Page, PageRequest } from "./types.js";

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 200;

export function pageLimit(req: PageRequest | undefined): number {
  const l = req?.limit ?? DEFAULT_PAGE_LIMIT;
  if (!Number.isInteger(l) || l < 1) throw invalidInput("Page size must be a whole number of at least 1.", "Use a limit between 1 and 200.");
  return Math.min(l, MAX_PAGE_LIMIT);
}

/** Cursor = the sort key of the last item returned. Base64url JSON so it stays opaque to callers. */
export function encodeCursor(key: ReadonlyArray<string | number>): string {
  return toBase64Url(JSON.stringify(key));
}

export function decodeCursor(cursor: string | undefined): Array<string | number> | null {
  if (cursor === undefined) return null;
  try {
    const v: unknown = JSON.parse(fromBase64Url(cursor));
    if (Array.isArray(v) && v.every((x) => typeof x === "string" || typeof x === "number")) return v;
  } catch {
    // Falls through to the error below.
  }
  throw invalidInput("The page cursor is not valid.", "Start again from the first page.");
}

/**
 * Pages an already sorted array. `key` must be unique per item and follow the sort order,
 * so items with equal timestamps still page exactly once (add the id as the last key part).
 */
export function pageSorted<T>(sorted: readonly T[], req: PageRequest | undefined, key: (t: T) => Array<string | number>, cmp: (a: Array<string | number>, b: Array<string | number>) => number): Page<T> {
  const limit = pageLimit(req);
  const after = decodeCursor(req?.cursor);
  const start = after === null ? 0 : sorted.findIndex((t) => cmp(key(t), after) > 0);
  const from = start === -1 ? sorted.length : start;
  const items = sorted.slice(from, from + limit);
  const last = items[items.length - 1];
  const more = from + limit < sorted.length;
  return { items, nextCursor: more && last !== undefined ? encodeCursor(key(last)) : null };
}

/** Lexicographic compare of sort keys; strings and numbers compare naturally. */
export function compareKeys(a: Array<string | number>, b: Array<string | number>): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i];
    const y = b[i];
    if (x === y) continue;
    if (x === undefined) return -1;
    if (y === undefined) return 1;
    return x < y ? -1 : 1;
  }
  return 0;
}

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

// Core has no DOM or Node typings, so bytes come from percent-encoding (pure ASCII) instead of TextEncoder.
function toBase64Url(s: string): string {
  const ascii = encodeURIComponent(s);
  const bytes = Array.from(ascii, (c) => c.charCodeAt(0));
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const chars = Math.ceil(((Math.min(3, bytes.length - i)) * 8) / 6);
    for (let j = 0; j < chars; j++) out += B64[(n >> (18 - 6 * j)) & 63];
  }
  return out;
}

function fromBase64Url(s: string): string {
  const bytes: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const c of s) {
    const v = B64.indexOf(c);
    if (v < 0) throw new Error("bad cursor");
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buf >> bits) & 255);
    }
  }
  return decodeURIComponent(String.fromCharCode(...bytes));
}
