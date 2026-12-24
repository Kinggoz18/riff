import { renameInProjects } from "./rename-in-projects.js";
import {
  compareKeys,
  expandAvatar,
  isBuiltinLayoutId,
  assertLibraryImages,
  invalidInput,
  iso,
  isStartFrameType,
  newId,
  pageSorted,
  START_FRAME_MAX_BYTES,
  systemClock,
  type Clock,
  type Asset,
  type IsoTime,
  type PageRequest,
  type TrashedAsset,
  type Reference,
  type ReferenceKind,
  type ReferenceUse,
  type Repository,
  type Storage,
} from "@riff/core";
import type { TagStore } from "../qa/tags.js";

const newestFirst = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);

const KINDS = new Set<ReferenceKind>(["character", "location", "style", "object"]);

function asKind(raw: unknown): ReferenceKind {
  if (typeof raw !== "string" || !KINDS.has(raw as ReferenceKind)) {
    throw invalidInput("Pick a kind.", "Use Character, Location, Style, or Object.");
  }
  return raw as ReferenceKind;
}

async function assertOwnedImages(opts: { repository: Repository; ownerId: string; assetIds: string[] }): Promise<void> {
  for (const id of opts.assetIds) {
    const asset = await opts.repository.getAsset(id);
    if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "image") {
      throw invalidInput("Use a PNG, JPEG, or WebP under 20 MB.", "Try another image.");
    }
  }
}

export function publicReference(row: Reference, tags: string[] = []) {
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    notes: row.notes,
    assetIds: row.assetIds,
    tags,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export type PublicGenerated = {
  id: string;
  kind: "still" | "clip";
  name: string;
  notes: string;
  assetIds: string[];
  tags: string[];
  createdAt: string;
  updatedAt: string;
  durationSec?: number | null;
  width?: number | null;
  height?: number | null;
  hasPoster?: boolean;
  source?: Asset["source"];
  /** Whether the person named it: another file is called by what it is. */
  named?: boolean;
  place?: Asset["place"];
};

function unionTags(map: Map<string, string[]>, assetIds: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const id of assetIds) {
    for (const tag of map.get(id) ?? []) {
      if (seen.has(tag)) continue;
      seen.add(tag);
      out.push(tag);
    }
  }
  return out;
}

function matchesQuery(q: string, name: string, tags: string[]): boolean {
  if (!q) return true;
  if (name.toLowerCase().includes(q)) return true;
  return tags.some((tag) => tag.includes(q));
}

async function allReferences(repository: Repository, ownerId: string) {
  const items: Reference[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await repository.listReferences(ownerId, undefined, cursor ? { cursor, limit: 200 } : { limit: 200 });
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

export async function listLibraryReferences(opts: {
  ownerId: string;
  repository: Repository;
  tags?: TagStore;
  q?: string;
  page?: PageRequest;
}) {
  const q = (opts.q ?? "").trim().toLowerCase();
  if (!q) {
    const page = await opts.repository.listReferences(opts.ownerId, undefined, opts.page);
    const assetIds = page.items.flatMap((row) => row.assetIds);
    const tagMap = opts.tags ? await opts.tags.listForAssets(assetIds) : new Map<string, string[]>();
    return {
      items: (await Promise.all(page.items.map(async row => ({ row, asset: row.assetIds[0] ? await opts.repository.getAsset(row.assetIds[0]) : null })))).filter(({ asset }) => asset?.kind !== "video").map(({ row }) => publicReference(row, unionTags(tagMap, row.assetIds))),
      nextCursor: page.nextCursor,
    };
  }
  const all = await allReferences(opts.repository, opts.ownerId);
  const rows = (await Promise.all(all.map(async row => ({ row, asset: row.assetIds[0] ? await opts.repository.getAsset(row.assetIds[0]) : null })))).filter(({ asset }) => asset?.kind !== "video").map(({ row }) => row);
  const assetIds = rows.flatMap((row) => row.assetIds);
  const tagMap = opts.tags ? await opts.tags.listForAssets(assetIds) : new Map<string, string[]>();
  const matched = rows
    .map((row) => publicReference(row, unionTags(tagMap, row.assetIds)))
    .filter((row) => matchesQuery(q, row.name, row.tags));
  return pageSorted(matched, opts.page, (row) => [row.createdAt, row.id], newestFirst);
}

function toGenerated(row: Asset, tags: string[]): PublicGenerated {
  const kind = row.kind === "video" ? "clip" : "still";
  const name = row.name ?? (tags.length > 0 ? tags.join(" · ") : kind === "clip" ? "Clip" : "Still");
  return {
    id: row.id,
    kind,
    name,
    notes: "",
    assetIds: [row.id],
    tags,
    createdAt: row.createdAt,
    updatedAt: row.createdAt,
    durationSec: row.durationSec,
    width: row.width,
    height: row.height,
    hasPoster: row.kind === "image" || Boolean(row.posterKey),
    source: row.source,
    named: Boolean(row.name),
    ...(row.place ? { place: row.place } : {}),
  };
}

export async function listLibraryGenerated(opts: {
  ownerId: string;
  repository: Repository;
  tags?: TagStore;
  q?: string;
  kind?: "still" | "clip";
  page?: PageRequest;
  includeUploads?: boolean;
  /** Only one film's files, or with null those of none. */
  projectId?: string | null;
}): Promise<{ items: PublicGenerated[]; nextCursor: string | null }> {
  const q = (opts.q ?? "").trim().toLowerCase();
  const filter = { kinds: ["image", "video"], sources: opts.includeUploads ? ["generated", "stitch", "export", "upload"] : ["generated", "stitch", "export"], ...(opts.kind ? { kind: opts.kind === "clip" ? "video" : "image" } : {}), ...(opts.projectId !== undefined ? { projectId: opts.projectId } : {}) } satisfies Parameters<Repository["listAssets"]>[1];
  if (!q && !opts.includeUploads) {
    const page = await opts.repository.listAssets(opts.ownerId, filter, opts.page);
    const tagMap = opts.tags ? await opts.tags.listForAssets(page.items.map((row) => row.id)) : new Map<string, string[]>();
    return {
      items: page.items.map((row) => toGenerated(row, tagMap.get(row.id) ?? [])),
      nextCursor: page.nextCursor,
    };
  }
  const matched: PublicGenerated[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await opts.repository.listAssets(opts.ownerId, filter, cursor ? { cursor, limit: 200 } : { limit: 200 });
    const tagMap = opts.tags ? await opts.tags.listForAssets(page.items.map((row) => row.id)) : new Map<string, string[]>();
    for (const row of page.items) {
      // Unfiled start pictures belong to their shot or reference. Explicit Assets uploads have a name.
      if (row.source === "upload" && row.kind === "image" && !row.name) continue;
      const item = toGenerated(row, tagMap.get(row.id) ?? []);
      if (matchesQuery(q, item.name, item.tags)) matched.push(item);
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return pageSorted(matched, opts.page, (row) => [row.createdAt, row.id], newestFirst);
}

export async function getLibraryReference(opts: { ownerId: string; id: string; repository: Repository; tags?: TagStore }) {
  const row = await opts.repository.getReference(opts.id);
  if (!row || row.ownerId !== opts.ownerId) return null;
  const tagMap = opts.tags ? await opts.tags.listForAssets(row.assetIds) : new Map<string, string[]>();
  return publicReference(row, unionTags(tagMap, row.assetIds));
}

export async function saveLibraryReference(opts: {
  ownerId: string;
  id?: string;
  body: { name?: unknown; kind?: unknown; notes?: unknown; assetIds?: unknown };
  repository: Repository;
  clock?: Clock;
}): Promise<ReturnType<typeof publicReference>> {
  const clock = opts.clock ?? systemClock;
  const name = typeof opts.body.name === "string" ? opts.body.name.trim() : "";
  if (!name) throw invalidInput("The reference needs a name.", "Type a name, then save.");
  if (name.length > 80) throw invalidInput("The reference needs a name.", "Type a name, then save.");
  const notes = typeof opts.body.notes === "string" ? opts.body.notes : "";
  if (notes.length > 2000) throw invalidInput("The notes are too long.", "Use 2000 characters or fewer.");
  const kind = asKind(opts.body.kind);
  if (!Array.isArray(opts.body.assetIds) || opts.body.assetIds.some((id) => typeof id !== "string" || !id.trim())) {
    throw invalidInput("Add at least one image.", "");
  }
  const assetIds = (opts.body.assetIds as string[]).map((id) => id.trim());
  assertLibraryImages(kind, assetIds.length);
  await assertOwnedImages({ repository: opts.repository, ownerId: opts.ownerId, assetIds });
  const now = iso(clock.now());
  const existing = opts.id ? await opts.repository.getReference(opts.id) : null;
  if (opts.id && (!existing || existing.ownerId !== opts.ownerId)) {
    throw invalidInput("The reference could not be saved.", "Try again.");
  }
  const row = await opts.repository.saveReference({
    id: existing?.id ?? newId("reference", clock),
    ownerId: opts.ownerId,
    kind,
    name,
    notes,
    assetIds,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
  if (existing && existing.name !== name) await renameInProjects({ repository: opts.repository, ownerId: opts.ownerId, sourceId: row.id, name, now });
  const tagMap = new Map<string, string[]>();
  return publicReference(row, unionTags(tagMap, row.assetIds));
}

export async function saveTrimmedClipReference(opts: {
  ownerId: string;
  name: string;
  assetId: string;
  repository: Repository;
  clock?: Clock;
}): Promise<ReturnType<typeof publicReference>> {
  const clock = opts.clock ?? systemClock;
  const name = opts.name.trim();
  if (!name) throw invalidInput("The clip needs a name.", "");
  if (name.length > 80) throw invalidInput("The clip needs a name.", "");
  const asset = await opts.repository.getAsset(opts.assetId);
  if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "video") {
    throw invalidInput("The clip could not be saved.", "Try again.");
  }
  const now = iso(clock.now());
  const row = await opts.repository.saveReference({
    id: newId("reference", clock),
    ownerId: opts.ownerId,
    kind: "object",
    name,
    notes: "",
    assetIds: [opts.assetId],
    createdAt: now,
    updatedAt: now,
  });
  return publicReference(row, []);
}

export type MotionClip = { id: string; name: string; assetId: string };

export async function listMotionClips(opts: {
  ownerId: string;
  repository: Repository;
}): Promise<{ items: MotionClip[] }> {
  const page = await opts.repository.listReferences(opts.ownerId, undefined, { limit: 200 });
  const items: MotionClip[] = [];
  for (const row of page.items) {
    if (row.kind !== "object") continue;
    const assetId = row.assetIds[0];
    if (!assetId) continue;
    const asset = await opts.repository.getAsset(assetId);
    if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "video") continue;
    items.push({ id: row.id, name: row.name, assetId: asset.id });
  }
  return { items };
}

export async function deleteLibraryReference(opts: { ownerId: string; id: string; repository: Repository }): Promise<boolean> {
  const row = await opts.repository.getReference(opts.id);
  if (!row || row.ownerId !== opts.ownerId) return false;
  await opts.repository.deleteReference(opts.id);
  return true;
}

const GENERATED_SOURCES = new Set(["generated", "stitch", "export"]);

export type PublicAudio = { id: string; name: string; durationSec: number | null; bytes: number; contentType: string; createdAt: string };

/** Uploaded sounds, newest first. A name search matches the name. */
export async function listLibraryAudio(opts: { ownerId: string; repository: Repository; q?: string; page?: PageRequest }): Promise<{ items: PublicAudio[]; nextCursor: string | null }> {
  const q = (opts.q ?? "").trim().toLowerCase();
  const rows: PublicAudio[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await opts.repository.listAssets(opts.ownerId, { kinds: ["audio"] }, cursor ? { cursor, limit: 200 } : { limit: 200 });
    for (const row of page.items) {
      const name = row.name ?? "Sound";
      if (!q || name.toLowerCase().includes(q)) rows.push({ id: row.id, name, durationSec: row.durationSec, bytes: row.bytes, contentType: row.contentType, createdAt: row.createdAt });
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return pageSorted(rows, opts.page, (row) => [row.createdAt, row.id], newestFirst);
}

/** Removes an asset's own file and poster from storage once no other row points at them. Keys outside `assets/` belong to artifacts and are never touched here. */
async function removeAssetBlobs(opts: { repository: Repository; storage?: Storage }, row: Asset): Promise<void> {
  if (!opts.storage) return;
  for (const key of new Set([row.storageKey, row.posterKey])) {
    if (!key || !key.startsWith("assets/")) continue;
    try {
      if (await opts.repository.storageKeyInUse(key)) continue;
      await opts.storage.delete(key);
    } catch {
      // The row is already gone; a leftover object is harmless and a later delete of the same key is idempotent.
    }
  }
}

/**
 * Deletes an asset the way the deployment deletes files: with `trashedAt`, it goes to Trash (its row leaves every list,
 * its bytes stay until the purge); without, the row and its bytes go at once.
 */
async function removeAsset(opts: { repository: Repository; storage?: Storage; trashedAt?: IsoTime | null }, row: Asset): Promise<void> {
  if (opts.trashedAt) {
    await opts.repository.trashAsset(row.id, opts.trashedAt);
    return;
  }
  await opts.repository.deleteAsset(row.id);
  await removeAssetBlobs(opts, row);
}

export async function deleteLibraryAudio(opts: { ownerId: string; id: string; repository: Repository; storage?: Storage; trashedAt?: IsoTime | null }): Promise<boolean> {
  const row = await opts.repository.getAsset(opts.id);
  if (!row || row.ownerId !== opts.ownerId || row.kind !== "audio") return false;
  await removeAsset(opts, row);
  return true;
}

export async function deleteLibraryGenerated(opts: { ownerId: string; id: string; repository: Repository; storage?: Storage; includeUploads?: boolean; trashedAt?: IsoTime | null }): Promise<boolean> {
  const row = await opts.repository.getAsset(opts.id);
  if (!row || row.ownerId !== opts.ownerId || (!GENERATED_SOURCES.has(row.source) && !(opts.includeUploads && row.source === "upload" && row.kind !== "audio"))) return false;
  await removeAsset(opts, row);
  return true;
}

/** A file in Trash as the Trash view shows it: what it was, and how many whole days are left before it goes for good. */
export type PublicTrashed = {
  id: string;
  kind: "still" | "clip" | "audio";
  name: string;
  durationSec: number | null;
  width: number | null;
  height: number | null;
  hasPoster: boolean;
  bytes: number;
  trashedAt: IsoTime;
  /** Whole days until the file is removed for good, at least 1 while it is still here. */
  daysLeft: number;
};

const DAY_MS = 24 * 60 * 60 * 1000;

function publicTrashed(row: TrashedAsset, keepDays: number, now: number): PublicTrashed {
  const goneAt = Date.parse(row.trashedAt) + keepDays * DAY_MS;
  return {
    id: row.id,
    kind: row.kind === "video" ? "clip" : row.kind === "audio" ? "audio" : "still",
    name: row.name ?? (row.kind === "video" ? "Clip" : row.kind === "audio" ? "Sound" : "Still"),
    durationSec: row.durationSec,
    width: row.width,
    height: row.height,
    hasPoster: row.kind === "image" || Boolean(row.posterKey),
    bytes: row.bytes,
    trashedAt: row.trashedAt,
    daysLeft: Math.max(1, Math.ceil((goneAt - now) / DAY_MS)),
  };
}

/** The owner's Trash, newest deleted first. */
export async function listLibraryTrash(opts: { ownerId: string; repository: Repository; keepDays: number; now: number; page?: PageRequest }): Promise<{ items: PublicTrashed[]; nextCursor: string | null }> {
  const page = await opts.repository.listTrash(opts.ownerId, opts.page);
  return { items: page.items.map((row) => publicTrashed(row, opts.keepDays, opts.now)), nextCursor: page.nextCursor };
}

/**
 * Puts a file back where it was: in Assets, and in any project, reference or history that still names it. `assertRoom`
 * refuses it when the person's storage has no room for it, as it counts toward storage again.
 */
export async function restoreLibraryAsset(opts: { ownerId: string; id: string; repository: Repository; assertRoom?: (bytes: number) => Promise<void> }): Promise<boolean> {
  const row = await opts.repository.getTrashedAsset(opts.id);
  if (!row || row.ownerId !== opts.ownerId) return false;
  await opts.assertRoom?.(row.bytes);
  return (await opts.repository.restoreAsset(opts.id)) !== null;
}

/** Removes files from Trash for good: their rows, then their bytes once no other row points at them. */
export async function purgeLibraryTrash(opts: { ownerId: string; ids: string[]; repository: Repository; storage?: Storage }): Promise<number> {
  let purged = 0;
  for (const id of opts.ids) {
    const row = await opts.repository.getTrashedAsset(id);
    if (!row || row.ownerId !== opts.ownerId) continue;
    const gone = await opts.repository.purgeTrashedAsset(id);
    if (!gone) continue;
    await removeAssetBlobs(opts, gone);
    purged += 1;
  }
  return purged;
}

/** Every file of the owner's Trash, for Empty trash. */
export async function allTrashIds(opts: { ownerId: string; repository: Repository }): Promise<string[]> {
  const ids: string[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await opts.repository.listTrash(opts.ownerId, cursor ? { cursor, limit: 200 } : { limit: 200 });
    ids.push(...page.items.map((row) => row.id));
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return ids;
}

/** The worker's purge: every file whose days in Trash have passed, a batch at a time, oldest first. */
export async function purgeExpiredTrash(opts: { repository: Repository; storage?: Storage; keepDays: number; now: number; batch?: number }): Promise<number> {
  if (opts.keepDays <= 0) return 0;
  const cutoff = iso(opts.now - opts.keepDays * DAY_MS);
  let purged = 0;
  for (;;) {
    const due = await opts.repository.listTrashedBefore(cutoff, opts.batch ?? 100);
    if (due.length === 0) return purged;
    for (const row of due) {
      const gone = await opts.repository.purgeTrashedAsset(row.id);
      if (!gone) continue;
      await removeAssetBlobs(opts, gone);
      purged += 1;
    }
  }
}

export async function freezeReferenceUses(opts: {
  repository: Repository;
  uses: ReferenceUse[];
  cap: number;
}): Promise<ReferenceUse[]> {
  const limit = Number.isFinite(opts.cap) ? Math.max(0, Math.floor(opts.cap)) : 0;
  const out: ReferenceUse[] = [];
  for (const use of opts.uses) {
    const room = Math.max(0, limit - out.length);
    if (room <= 0) break;
    if (use.source.type === "asset") {
      out.push(use);
      continue;
    }
    if (use.source.type === "avatar") {
      const row = await opts.repository.getAvatar(use.source.id);
      if (!row) {
        out.push(use);
        continue;
      }
      for (const plan of expandAvatar(row, use.strength, room)) {
        out.push({ source: { type: "asset", id: plan.assetId }, role: use.role, strength: plan.strength, character: use.character ?? row.name, characterSource: use.characterSource ?? `avatar:${row.id}` });
      }
      continue;
    }
    if (use.source.type !== "reference") continue;
    const row = await opts.repository.getReference(use.source.id);
    if (!row) {
      out.push(use);
      continue;
    }
    for (const id of row.assetIds.slice(0, room)) {
      out.push({ source: { type: "asset", id }, role: use.role, strength: use.strength, ...(use.role === "identity" ? { character: use.character ?? row.name, characterSource: use.characterSource ?? `reference:${row.id}` } : {}) });
    }
  }
  return out;
}

export async function countReferenceImages(opts: {
  repository: Repository;
  uses: Array<{ source: { type: string; id: string } }>;
  cap?: number;
}): Promise<number> {
  let n = 0;
  const limit = typeof opts.cap === "number" && Number.isFinite(opts.cap) ? Math.max(0, Math.floor(opts.cap)) : Number.POSITIVE_INFINITY;
  for (const use of opts.uses) {
    const room = Number.isFinite(limit) ? Math.max(0, limit - n) : 99;
    if (use.source.type === "asset") {
      n += 1;
      continue;
    }
    if (use.source.type === "avatar") {
      const row = await opts.repository.getAvatar(use.source.id);
      n += row ? expandAvatar(row, 1, room).length : 0;
      continue;
    }
    if (use.source.type !== "reference") continue;
    if (isBuiltinLayoutId(use.source.id)) {
      n += 1;
      continue;
    }
    const row = await opts.repository.getReference(use.source.id);
    n += row?.assetIds.length ?? 0;
  }
  return n;
}

export { isStartFrameType, START_FRAME_MAX_BYTES };

/** Compare frozen inputs as a multiset, including roles, strengths and character sources. */
export function sameFrozenReferences(a: ReferenceUse[], b: ReferenceUse[]): boolean {
  const keys = (rows: ReferenceUse[]) => rows.map(use => JSON.stringify([use.source.type, use.source.id, use.role, use.strength, use.characterSource ?? null])).sort();
  return JSON.stringify(keys(a)) === JSON.stringify(keys(b));
}

/** Attach mutable media labels without rewriting the saved generation request. */
export async function attachMediaNames<T extends { ownerId: string; result: unknown }>(jobs: T[], repository: Repository): Promise<Array<T & { displayName?: string }>> {
  return Promise.all(jobs.map(async job => {
    const result = job.result as { assetId?: string; assetIds?: string[] } | null;
    const id = result?.assetId ?? result?.assetIds?.[0];
    const asset = id ? await repository.getAsset(id) : null;
    return asset?.ownerId === job.ownerId && asset.name ? { ...job, displayName: asset.name } : job;
  }));
}
