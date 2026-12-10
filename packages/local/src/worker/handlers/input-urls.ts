import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { AVATAR_SHEET_LAYOUT, isBuiltinLayoutId, stylePack } from "@riff/core";
import { scopedProvider } from "../../settings/choice-scope.js";
import {
  inputLinkSec,
  liveProviderAllowed,
  fixtureAssetUrl,
  providerImageSlots,
  RiffError,
  type Avatar,
  type ImageSlot,
  type Lookup,
  type ProviderKind,
  type ReferenceUse,
  type Repository,
  type Storage,
} from "@riff/core";

export function fakeAssetUrl(assetId: string): string {
  return fixtureAssetUrl(assetId);
}

/**
 * How long a signed input link lasts: what the provider the link is for needs (`inputLinkSec`), that provider being the
 * one named, else the one the running job was stamped with. A model that starts cold can take longer than ten minutes to
 * read its inputs, so Replicate's links last half an hour; a link made with no provider known keeps ten minutes.
 */
export function inputLinkTtlSec(provider?: ProviderKind | null): number {
  return inputLinkSec(provider ?? scopedProvider());
}

export async function assetLink(opts: {
  storage: Storage;
  storageKey: string;
  assetId: string;
  ttlSec?: number;
  /** The provider the link is sent to, where the caller knows it. */
  provider?: ProviderKind | null;
}): Promise<string> {
  if (!liveProviderAllowed()) return fakeAssetUrl(opts.assetId);
  const url = await opts.storage.presignGet(opts.storageKey, opts.ttlSec ?? inputLinkTtlSec(opts.provider));
  if (!url) {
    throw new RiffError("storage_local_only", "This model needs a reachable image link.", "Use a bucket for paid work.");
  }
  return url;
}

export async function resolveReferenceSlots(opts: {
  repository: Repository;
  storage: Storage;
  uses: ReferenceUse[];
  cap: number;
  provider?: ProviderKind | null;
}): Promise<ImageSlot[]> {
  const refs = new Map<string, { assetIds: string[]; name: string }>();
  const avatars = new Map<string, Pick<Avatar, "locked" | "views" | "name">>();
  const assets = new Map<string, { url: string }>();
  const collect = async (assetId: string) => {
    if (assets.has(assetId)) return;
    const asset = await opts.repository.getAsset(assetId);
    if (!asset) return;
    assets.set(assetId, { url: await assetLink({ storage: opts.storage, storageKey: asset.storageKey, assetId: asset.id, provider: opts.provider }) });
  };
  for (const use of opts.uses) {
    if (use.source.type === "asset") {
      await collect(use.source.id);
      continue;
    }
    if (use.source.type === "avatar") {
      const row = await opts.repository.getAvatar(use.source.id);
      if (!row) continue;
      avatars.set(row.id, { locked: row.locked, views: row.views, name: row.name });
      for (const view of row.views) await collect(view.assetId);
      continue;
    }
    if (use.source.type !== "reference") continue;
    if (isBuiltinLayoutId(use.source.id)) {
      assets.set(use.source.id, { url: await styleCoverUrl(AVATAR_SHEET_LAYOUT.cover, opts.storage, opts.provider) });
      refs.set(use.source.id, { assetIds: [use.source.id], name: "Sheet" });
      continue;
    }
    const pack = use.source.id.startsWith("builtin-style:") ? stylePack(use.source.id.slice(14)) : null;
    if (pack && use.role === "style") {
      assets.set(use.source.id, { url: await styleCoverUrl(pack.cover, opts.storage, opts.provider) });
      refs.set(use.source.id, { assetIds: [use.source.id], name: pack.label });
      continue;
    }
    const row = await opts.repository.getReference(use.source.id);
    if (!row) continue;
    refs.set(row.id, { assetIds: row.assetIds, name: row.name });
    for (const id of row.assetIds) await collect(id);
  }
  const lookup: Lookup = {
    getReference: (id) => refs.get(id) ?? null,
    getAvatar: (id) => avatars.get(id) ?? null,
    getAsset: (id) => assets.get(id) ?? null,
  };
  return providerImageSlots(opts.uses, lookup, opts.cap);
}

export async function resolveReferenceUrls(opts: {
  repository: Repository;
  storage: Storage;
  uses: ReferenceUse[];
  cap: number;
  provider?: ProviderKind | null;
}): Promise<string[]> {
  return (await resolveReferenceSlots(opts)).map((row) => row.url);
}

export async function resolveAvatarLooks(_opts: { repository: Repository; uses: ReferenceUse[] }): Promise<string[]> {
  return [];
}

const styleCovers = new Map<string, Promise<Uint8Array>>();

function styleCoverBytes(cover: string): Promise<Uint8Array> {
  const publicDir = process.env.RIFF_PUBLIC_DIR;
  if (!publicDir || !isAbsolute(publicDir)) return Promise.reject(new RiffError("invalid_input", "The app public folder is not configured.", "Start the app with npm start or npm run dev."));
  const path = join(publicDir, cover);
  const cached = styleCovers.get(path);
  if (cached) return cached;
  const pending = (async () => {
    try {
      return await readFile(path);
    } catch { /* The optional cover is unavailable. */ }
    throw new RiffError("invalid_input", "The style cover was not found.", "Rebuild the app and try again.");
  })().catch(error => { styleCovers.delete(path); throw error; });
  styleCovers.set(path, pending);
  return pending;
}

/**
 * A built-in cover as an image link. Live models only accept a public HTTPS URL, so with a bucket the cover is stored once under its content hash
 * and sent as a presigned link. Without one (local disk, fake provider) it stays an inline data URI.
 */
export async function styleCoverUrl(cover: string, storage?: Storage, provider?: ProviderKind | null): Promise<string> {
  const bytes = await styleCoverBytes(cover);
  if (storage && storage.kind === "s3" && liveProviderAllowed()) {
    const key = `covers/${createHash("sha256").update(bytes).digest("hex")}.webp`;
    if (!(await storage.head(key))) await storage.put(key, bytes, { contentType: "image/webp", contentLength: bytes.byteLength });
    const url = await storage.presignGet(key, inputLinkTtlSec(provider));
    if (url) return url;
  }
  return `data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`;
}
