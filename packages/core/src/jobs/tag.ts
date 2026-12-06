import { invalidInput } from "../errors.js";

export const TAG_JOB_TIMEOUT_MS = 3 * 60_000;
export const TAG_PAID_TIMEOUT_MS = 60_000;
export const TAG_MAX_ATTEMPTS = 2;
/** Most stills one tag call covers; an image job renders at most this many. */
export const TAG_BATCH_MAX = 8;

export type TagMediaKind = "image" | "video";

export type TagPayload = {
  assetId: string;
  /** All stills in a batched image job, `assetId` first. Absent for a single tag job. */
  assetIds?: string[];
  generationId: string | null;
  mediaKind: TagMediaKind;
};

export type TagResult = {
  tags: string[];
  /** Tags per asset id when the job covered more than one still. */
  tagsByAsset?: Record<string, string[]>;
  costMicroUsd: number;
  costSource: "reported" | "not_reported";
  providerJobId: string;
};

export type TagCheckpoint = {
  predictionId?: string;
};

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput(`${label} is not valid.`, "Send a JSON object.");
  return raw as Record<string, unknown>;
}

function asString(raw: unknown, fallback = ""): string {
  return typeof raw === "string" ? raw : fallback;
}

export function emptyTagPayload(): TagPayload {
  return { assetId: "", generationId: null, mediaKind: "image" };
}

export function assertTagPayload(raw: unknown): TagPayload {
  const row = asRecord(raw, "The job payload");
  const assetId = asString(row.assetId).trim();
  if (!assetId) throw invalidInput("The tag job is missing its still or clip.", "Try again.");
  const generationId = asString(row.generationId).trim() || null;
  const mediaKind: TagMediaKind = row.mediaKind === "video" ? "video" : "image";
  const extra = Array.isArray(row.assetIds)
    ? row.assetIds.filter((id): id is string => typeof id === "string" && id.trim().length > 0).map((id) => id.trim())
    : [];
  const assetIds = [...new Set([assetId, ...extra])];
  if (mediaKind === "image" && assetIds.length > 1) {
    return { assetId, assetIds: assetIds.slice(0, TAG_BATCH_MAX), generationId, mediaKind };
  }
  return { assetId, generationId, mediaKind };
}

export function tagIdempotencyKey(assetId: string, assetIds?: string[]): string {
  if (!assetIds || assetIds.length < 2) return `tag:${assetId}`;
  return `tag:${[...assetIds].sort().join("+")}`;
}
