import { assertStorageKey } from "../storage.js";
import { invalidInput } from "../errors.js";

export type TrimPayload = {
  clipId?: string;
  storageKey?: string;
  shotId: string;
  assetId: string;
  name: string;
  trimInMs: number;
  trimOutMs: number | null;
};

export type TrimResult = {
  assetId: string;
  referenceId: string;
};

export function emptyTrimPayload(): TrimPayload {
  return { shotId: "", assetId: "", name: "", trimInMs: 0, trimOutMs: null };
}

export function assertTrimPayload(raw: unknown): TrimPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The clip could not be saved.", "Try again.");
  const row = raw as Record<string, unknown>;
  const shotId = typeof row.shotId === "string" ? row.shotId : "";
  const assetId = typeof row.assetId === "string" ? row.assetId : "";
  const name = typeof row.name === "string" ? row.name.trim() : "";
  if (!shotId || !assetId) throw invalidInput("The clip could not be saved.", "Try again.");
  if (!name) throw invalidInput("The clip needs a name.", "");
  const trimInMs = typeof row.trimInMs === "number" && Number.isInteger(row.trimInMs) ? row.trimInMs : 0;
  const trimOutMs = typeof row.trimOutMs === "number" && Number.isInteger(row.trimOutMs) ? row.trimOutMs : null;
  const storageKey = typeof row.storageKey === "string" ? row.storageKey : undefined;
  if (storageKey) assertStorageKey(storageKey);
  return { shotId, assetId, name, trimInMs: Math.max(0, trimInMs), trimOutMs, ...(storageKey ? { storageKey } : {}), ...(typeof row.clipId === "string" ? { clipId: row.clipId } : {}) };
}

export function trimIdempotencyKey(payload: TrimPayload): string {
  return `trim:${payload.clipId ? `${payload.clipId}:${payload.assetId}` : payload.shotId}:${payload.trimInMs}:${payload.trimOutMs ?? "end"}:${payload.name}`.slice(0, 200);
}
