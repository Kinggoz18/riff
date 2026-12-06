import { assertExtensionPayload, EXTENSION_JOB_TIMEOUT_MS, extensionIdempotencyKey, invalidInput, notFound, type HashFactory, type Repository, type Job, type JobQueue, type ExtensionPayload } from "@riff/core";
import { checkExtensionCost } from "../mcp/client.js";
import { loadExtensions } from "../mcp/extensions.js";

/**
 * Queue one call to a tool from extensions.json. The price check happens here, before anything runs: a tool with no listed
 * price needs `confirmUnpriced`, and a listed price above `maxUsd` is refused. Replays with the same key return the same job.
 */
export async function enqueueExtensionJob(opts: {
  repository: Repository;
  ownerId: string;
  dataDir: string;
  extensionId: string;
  input?: Record<string, unknown>;
  durationSec?: number;
  maxUsd?: number;
  confirmUnpriced?: boolean;
  idempotencyKey?: string;
  queue: JobQueue;
  hash: HashFactory;
}): Promise<Job<ExtensionPayload>> {
  const ext = loadExtensions(opts.dataDir).items.find((row) => row.id === opts.extensionId);
  if (!ext) throw notFound("That extension");
  for (const [name, spec] of Object.entries(ext.inputs)) {
    const value = opts.input?.[name];
    if (spec.required && (value === undefined || value === "")) throw invalidInput(`${name} is required.`, "Fill it in and try again.");
    if (value === undefined || value === "") continue;
    if (spec.type === "list") {
      if (!Array.isArray(value) || value.some((item) => typeof item !== "string") || value.length > 200) throw invalidInput(`${name} must be a list of text items.`, "Give one item per line.");
      continue;
    }
    if (spec.type === "json") {
      if (typeof value !== "object" || value === null) throw invalidInput(`${name} must be a JSON object or list.`, "Fix the JSON and try again.");
      continue;
    }
    if (spec.type === "asset") {
      const asset = typeof value === "string" ? await opts.repository.getAsset(value) : null;
      if (!asset || asset.ownerId !== opts.ownerId) throw invalidInput(`${name}: that item was not found.`, "Choose one from your library.");
      if (spec.accept && asset.kind !== spec.accept) throw invalidInput(`${name} takes ${spec.accept === "image" ? "a picture" : spec.accept === "video" ? "a clip" : "a sound"}.`, "Choose another item.");
      if (asset.bytes > 20 * 1024 * 1024) throw invalidInput(`${name} is larger than 20 MB.`, "Choose a smaller item.");
      continue;
    }
    if (typeof value !== spec.type || (spec.type === "number" && !Number.isFinite(value))) throw invalidInput(`${name} must be ${spec.type === "number" ? "a number" : spec.type === "boolean" ? "on or off" : "text"}.`, "Fix it and try again.");
    if (spec.options?.length && !spec.options.includes(value as string | number)) throw invalidInput(`${name} must be one of the listed options.`, "Choose one from the menu.");
  }
  checkExtensionCost(ext, { ...(opts.durationSec !== undefined ? { durationSec: opts.durationSec } : {}), ...(opts.maxUsd !== undefined ? { maxUsd: opts.maxUsd } : {}), ...(opts.confirmUnpriced ? { confirmUnpriced: true } : {}) });
  const payload = assertExtensionPayload({ extensionId: ext.id, input: opts.input ?? {}, confirmedUnpriced: opts.confirmUnpriced === true, maxUsd: opts.maxUsd ?? null, durationSec: opts.durationSec ?? 0 });
  return opts.queue.enqueue<ExtensionPayload>({
    ownerId: opts.ownerId,
    kind: "extension",
    payload,
    groupId: "extensions",
    idempotencyKey: extensionIdempotencyKey(payload, opts.hash(), opts.idempotencyKey?.slice(0, 80)),
    // Running a tool again after it failed tries again; a caller's own key keeps the replay contract.
    freshIfDead: !opts.idempotencyKey,
    timeoutMs: EXTENSION_JOB_TIMEOUT_MS,
    maxAttempts: 1,
  });
}
