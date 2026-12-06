import {
  assertCutoutPayload, cutoutIdempotencyKey, cutoutPickIn, invalidInput, iso, missingProviderMessage, newId, notFound, parseRolePick, systemClock,
  type Clock, type HashFactory, type Job, type JobQueue, type ProviderKind, type Repository, type Storage, type CutoutPayload,
} from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { cutoutPlainBackground, type CutoutRefine, type CutoutStrength } from "../media/cutout.js";

const MAX_SOURCE_BYTES = 40 * 1024 * 1024;
const PREVIEW_EDGE = 640;

async function readBytes(storage: Storage, key: string, limit: number): Promise<Uint8Array> {
  const got = await storage.get(key);
  if (!got) throw notFound("The picture");
  const chunks: Uint8Array[] = []; let total = 0;
  for await (const chunk of got.body) {
    total += chunk.byteLength;
    if (total > limit) throw invalidInput("This picture is too large to cut out here.", "Use a picture under 40 MB.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export function parseCutoutStrength(value: unknown): CutoutStrength {
  return value === "low" || value === "high" ? value : "medium";
}

/**
 * Remove a plain backdrop from an owned still. A preview returns a small PNG and saves nothing; saving writes the
 * full-size cutout as a new Library picture and leaves the original untouched. Runs locally, so nothing is spent.
 */
export async function cutoutAsset(opts: {
  ownerId: string; assetId: string; strength?: CutoutStrength; preview?: boolean; name?: string; refine?: CutoutRefine;
  repository: Repository; storage: Storage; clock?: Clock;
}): Promise<{ preview: string } | { assetId: string; name: string }> {
  const asset = await opts.repository.getAsset(opts.assetId);
  if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "image") throw invalidInput("That picture was not found.", "Choose a picture in your Library.");
  const source = await readBytes(opts.storage, asset.storageKey, MAX_SOURCE_BYTES);
  const strength = opts.strength ?? "medium";
  if (opts.preview) {
    const result = await cutoutPlainBackground(source, strength, PREVIEW_EDGE, opts.refine);
    return { preview: `data:image/png;base64,${result.png.toString("base64")}` };
  }
  const result = await cutoutPlainBackground(source, strength, undefined, opts.refine);
  const clock = opts.clock ?? systemClock;
  const id = newId("asset", clock);
  const key = `assets/${opts.ownerId.toLowerCase()}/${id.toLowerCase()}/original.png`;
  const stored = await opts.storage.put(key, result.png, { contentType: "image/png", contentLength: result.png.byteLength });
  const name = `${(opts.name?.trim() || asset.name || "Picture").slice(0, 70)} cutout`;
  await opts.repository.saveAsset({
    id, name, ownerId: opts.ownerId, kind: "image", source: "generated", storageKey: stored.key, contentType: "image/png", bytes: stored.bytes,
    width: result.width, height: result.height, durationSec: null, posterKey: null, createdAt: iso(clock.now()),
  });
  return { assetId: id, name };
}

/**
 * The cutout model: the one a service's roster names, else the provider's own, which follows the provider of the Image
 * role (the key the person already uses for stills). Refused where the roster offers none, or its key is missing.
 */
export function cutoutProvider(settings: SettingsStore, secrets: SecretBox, media: "image" | "video" = "image"): ProviderKind {
  const pick = cutoutPickIn(settings.getModelRoster(), parseRolePick(settings.getModelRoles().image ?? "")?.provider ?? "replicate", media);
  if (!pick) throw invalidInput(media === "video" ? "Removing the background from clips isn't available here." : "Removing the background isn't available here.", "Use a picture with a plain background, or try again later.");
  if (!secrets.getText(pick.provider)) { const copy = missingProviderMessage(pick.provider); throw invalidInput(copy.message, copy.hint); }
  return pick.provider;
}

/** The model the paid cutout would use, for the price shown before anything is spent. Empty where none is offered. */
export function cutoutModelId(settings: SettingsStore, media: "image" | "video" = "image"): string {
  return cutoutPickIn(settings.getModelRoster(), parseRolePick(settings.getModelRoles().image ?? "")?.provider ?? "replicate", media)?.id ?? "";
}

/** Queue the paid, any-background cutout. The model is fixed per provider and is billed like a still. */
export async function enqueueCutoutJob(opts: {
  ownerId: string; assetId: string; name?: string; groupId: string; again?: boolean; media?: "image" | "video";
  queue: JobQueue; repository: Repository; settings: SettingsStore; secrets: SecretBox; hash: HashFactory;
}): Promise<Job<CutoutPayload>> {
  const groupId = opts.groupId.trim();
  if (!groupId || groupId.length > 80) throw invalidInput("The session is not valid.", "Reload the page.");
  const asset = await opts.repository.getAsset(opts.assetId);
  const media = opts.media === "video" ? "video" : "image";
  if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== media) throw invalidInput(media === "video" ? "That clip was not found." : "That picture was not found.", media === "video" ? "Choose a clip in your Library." : "Choose a picture in your Library.");
  const provider = cutoutProvider(opts.settings, opts.secrets, media);
  const payload = assertCutoutPayload({ assetId: asset.id, name: opts.name || asset.name || "", provider, media }, opts.settings.getModelRoster());
  return opts.queue.enqueue<CutoutPayload>({
    ownerId: opts.ownerId, kind: "cutout", payload, groupId,
    idempotencyKey: cutoutIdempotencyKey(payload, opts.hash(), opts.again ? newId("job") : ""),
    timeoutMs: media === "video" ? 30 * 60 * 1000 : 10 * 60 * 1000, maxAttempts: 2,
  });
}
