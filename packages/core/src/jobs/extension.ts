import { hashJson, type IncrementalHash } from "../hash.js";
import { invalidInput } from "../errors.js";
import type { Json } from "../json.js";

export const EXTENSION_JOB_TIMEOUT_MS = 5 * 60_000;

/** One call to a tool from the extensions file. The server command is read from that file when the job runs, never stored here. */
export type ExtensionPayload = {
  extensionId: string;
  input: Record<string, Json>;
  /** The person said yes to running a tool that lists no price. */
  confirmedUnpriced: boolean;
  /** The most the person allows for this call, in dollars. */
  maxUsd: number | null;
  durationSec: number;
};

export type ExtensionResult = {
  text: string;
  /** The first picture, sound or clip saved; null when the tool made none. */
  assetId: string | null;
  /** Everything saved, in the order the tool returned it. */
  assetIds?: string[];
  /** A page the tool drew, shown without scripts or network. */
  html?: string;
  /** What the call cost in micro dollars, from the manifest; null when it listed none. */
  costMicroUsd: number | null;
};

export function assertExtensionPayload(raw: unknown): ExtensionPayload {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw invalidInput("The extension job is not valid.", "Try again.");
  const row = raw as Record<string, unknown>;
  const extensionId = typeof row.extensionId === "string" ? row.extensionId.trim() : "";
  if (!extensionId) throw invalidInput("The extension job is not valid.", "Choose an extension.");
  const input: ExtensionPayload["input"] = {};
  if (row.input && typeof row.input === "object" && !Array.isArray(row.input)) {
    for (const [k, v] of Object.entries(row.input as Record<string, unknown>)) {
      if (v !== undefined && v !== null && JSON.stringify(v).length <= 200_000) input[k] = v as Json;
    }
  }
  return {
    extensionId,
    input,
    confirmedUnpriced: row.confirmedUnpriced === true,
    maxUsd: typeof row.maxUsd === "number" && Number.isFinite(row.maxUsd) && row.maxUsd >= 0 ? row.maxUsd : null,
    durationSec: typeof row.durationSec === "number" && row.durationSec >= 0 ? Math.min(600, row.durationSec) : 0,
  };
}

export function extensionIdempotencyKey(payload: ExtensionPayload, hash: IncrementalHash, key = ""): string {
  return key ? `extension:${key}` : `extension:${hashJson(payload as unknown as Json, hash).slice(0, 32)}`;
}
