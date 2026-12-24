import type { ClipMeasures, MeasureFinding } from "../qa/measures.js";
import { invalidInput } from "../errors.js";

export const QA_JOB_TIMEOUT_MS = 3 * 60_000;
export const QA_PAID_TIMEOUT_MS = 60_000;
export const QA_MAX_ATTEMPTS = 2;
export const QA_FLOOR = 70;
export const QA_MAX_RESHOOTS = 2;

export const QA_SCORE_SYSTEM =
  'Return JSON only: {"identity":0,"style":0,"motion":0}. Each value is an integer from 0 to 100. identity compares the frames to the character images. style compares the frames to the style images. motion is how steady and readable the motion looks. No other keys.';

export const QA_RECAST_SCORE_SYSTEM =
  'Return JSON only: {"identity":0,"style":0,"motion":0}. Each value is an integer from 0 to 100. identity compares the frames to the character images, including body, wardrobe, materials and proportions, not faces alone. style compares the frames to the style images. motion is how steady and readable the motion looks. No other keys.';

export const QA_TAG_SYSTEM =
  'Return JSON only: {"tags":["tag"]}. Each tag is a short lowercase label. At most 8 tags. No sentences. No other keys.';

export const QA_TAG_BATCH_SYSTEM =
  'Return JSON only: {"tags":{"1":["tag"],"2":["tag"]}}. One key per image, numbered in the order shown. Each tag is a short lowercase label. At most 8 tags per image. No sentences. No other keys.';

export const QA_LIKENESS_SYSTEM =
  'Return JSON only: {"likeness":0}. Image 1 is a rendered character sheet. The later image is the source photo. Score 0 to 100 how well the sheet shows the same person: face shape, eyes, nose, mouth, hair and skin tone. 100 is the same person. No other keys.';

export const QA_PICK_SYSTEM =
  'Return JSON only: {"pick":1,"reason":""}. Two images follow, numbered 1 and 2. Pick the one that better matches the prompt: subject, composition, clean anatomy and no artifacts. reason is one short sentence. No other keys.';

export type QaPayload = {
  generationId: string;
  assetId: string;
  shotId: string | null;
  take: number;
  sourceJobId: string;
};

export type QaResult = {
  identity: number | null;
  style: number | null;
  motion: number | null;
  /** Per spec field: true passed, false failed, null not applicable. Absent on takes scored before the critic. */
  adherence?: Record<string, boolean | null>;
  realism?: number | null;
  /** Free local measures of the take and what they found. An error says why they could not run; absent on older takes. */
  measures?: (ClipMeasures & { findings: MeasureFinding[]; plannedCuts: number; /** Measured as a shot of fast action, whose movement Review says by how far it goes. */ action?: true }) | { error: string };
  /** What the vision model saw: the whole clip, or frames (with how many). Absent on older takes. */
  seen?: "clip" | "frames";
  /** The model lists a field for clips but refused this one, so it was shown frames. */
  clipRefused?: boolean;
  /** What the reshoot adds for each failed free check (one fix each, tried once). */
  fixes?: string[];
  /** Why the framing check did not run, when it was asked to. */
  framingNote?: string;
  /** Where the take's dead head and tail would be cut, and whether that cut was put on the shot. */
  trim?: { inMs: number; outMs: number | null; applied: boolean };
  framesSent?: number;
  status: "pass" | "fail" | "held" | "unreadable" | "capped";
  take: number;
  costMicroUsd: number;
  costSource: "reported" | "not_reported";
  providerJobId: string;
};

export type QaCheckpoint = {
  predictionId?: string;
};

function asRecord(raw: unknown, label: string): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput(`${label} is not valid.`, "Send a JSON object.");
  return raw as Record<string, unknown>;
}

function asString(raw: unknown, fallback = ""): string {
  return typeof raw === "string" ? raw : fallback;
}

export function emptyQaPayload(): QaPayload {
  return { generationId: "", assetId: "", shotId: null, take: 1, sourceJobId: "" };
}

export function assertQaPayload(raw: unknown): QaPayload {
  const row = asRecord(raw, "The job payload");
  const generationId = asString(row.generationId).trim();
  const assetId = asString(row.assetId).trim();
  const sourceJobId = asString(row.sourceJobId).trim();
  if (!generationId || !assetId || !sourceJobId) {
    throw invalidInput("The score job is missing its clip.", "Reshoot.");
  }
  const take = typeof row.take === "number" && Number.isInteger(row.take) && row.take >= 1 ? row.take : 1;
  const shotId = typeof row.shotId === "string" && row.shotId.trim() ? row.shotId.trim() : null;
  return { generationId, assetId, shotId, take, sourceJobId };
}

export function qaIdempotencyKey(generationId: string, take: number): string {
  return `qa:${generationId}:${take}`;
}
