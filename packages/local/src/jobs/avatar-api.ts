import { renameInProjects } from "./rename-in-projects.js";
import {
  AVATAR_SHEET_LABEL,
  AVATAR_SHEET_LAYOUT,
  avatarBakePrompt,
  avatarCreateIssue,
  avatarLookText,
  expandAvatar,
  GENERATED_VIEW_LABELS,
  invalidInput,
  isBakedAvatarView,
  iso,
  isStylePackId,
  newId,
  parseTraits,
  systemClock,
  type Avatar,
  type AvatarView,
  type Clock,
  type HashFactory,
  type JobQueue,
  type PageRequest,
  type ReferenceUse,
  type Repository,
} from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { enqueueImageJob } from "./image-api.js";

async function assertOwnedImages(opts: { repository: Repository; ownerId: string; assetIds: string[] }): Promise<void> {
  for (const id of opts.assetIds) {
    const asset = await opts.repository.getAsset(id);
    if (!asset || asset.ownerId !== opts.ownerId || asset.kind !== "image") {
      throw invalidInput("Use a PNG, JPEG, or WebP under 20 MB.", "Try another image.");
    }
  }
}

export function avatarSheetUses(avatar: Pick<Avatar, "id" | "name" | "sourceAssetId" | "views">): ReferenceUse[] {
  const photoId =
    avatar.sourceAssetId ||
    [...avatar.views].filter((v) => v.assetId && !isBakedAvatarView(v.label)).sort((a, b) => a.position - b.position)[0]?.assetId ||
    null;
  const uses: ReferenceUse[] = [];
  if (photoId) {
    uses.push({
      source: { type: "asset", id: photoId },
      role: "identity",
      strength: 1,
      ...(avatar.name ? { character: avatar.name } : {}),
      ...(avatar.id ? { characterSource: `avatar:${avatar.id}` } : {}),
    });
  }
  uses.push({ source: { type: "reference", id: AVATAR_SHEET_LAYOUT.sourceId }, role: "scene", strength: 1 });
  return uses;
}

export function avatarJobsNeedPoll(jobs: Array<{ status: string }>): boolean {
  return jobs.some((row) => row.status === "queued" || row.status === "running");
}

function nextPosition(views: AvatarView[], label: string): number {
  const hit = views.find((v) => v.label === label);
  if (hit) return hit.position;
  const known = (GENERATED_VIEW_LABELS as readonly string[]).indexOf(label);
  const taken = new Set(views.map((v) => v.position));
  if (known >= 0 && !taken.has(known)) return known;
  let p = 0;
  while (taken.has(p)) p += 1;
  return p;
}

export function publicAvatar(row: Avatar) {
  return {
    id: row.id,
    name: row.name,
    look: row.look,
    stylePackId: row.stylePackId ?? null,
    traits: row.traits ?? {},
    sourceAssetId: row.sourceAssetId ?? null,
    locked: row.locked,
    views: row.views,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export async function listLibraryAvatars(opts: { ownerId: string; repository: Repository; page?: PageRequest }) {
  const page = await opts.repository.listAvatars(opts.ownerId, opts.page);
  return { items: page.items.map(publicAvatar), nextCursor: page.nextCursor };
}

export async function getLibraryAvatar(opts: { ownerId: string; id: string; repository: Repository }) {
  const row = await opts.repository.getAvatar(opts.id);
  if (!row || row.ownerId !== opts.ownerId) return null;
  return publicAvatar(row);
}

export async function saveLibraryAvatar(opts: {
  ownerId: string;
  body: { name?: unknown; look?: unknown; assetIds?: unknown; photoAssetId?: unknown; stylePackId?: unknown; traits?: unknown };
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  hash: HashFactory;
  clock?: Clock;
}): Promise<ReturnType<typeof publicAvatar>> {
  const clock = opts.clock ?? systemClock;
  const name = typeof opts.body.name === "string" ? opts.body.name.trim() : "";
  const photoAssetId =
    typeof opts.body.photoAssetId === "string" && opts.body.photoAssetId.trim()
      ? opts.body.photoAssetId.trim()
      : Array.isArray(opts.body.assetIds)
        ? opts.body.assetIds.filter((id): id is string => typeof id === "string" && Boolean(id.trim())).map((id) => id.trim())[0] ?? ""
        : "";
  const stylePackId = typeof opts.body.stylePackId === "string" && isStylePackId(opts.body.stylePackId) ? opts.body.stylePackId : null;
  const traits = parseTraits(opts.body.traits);
  const issue = avatarCreateIssue({ name, photoAssetId: photoAssetId || null, stylePackId, traits });
  if (issue) throw invalidInput(issue, "");
  await assertOwnedImages({ repository: opts.repository, ownerId: opts.ownerId, assetIds: [photoAssetId] });
  const now = iso(clock.now());
  const draft: Avatar = {
    id: newId("avatar", clock),
    ownerId: opts.ownerId,
    name,
    look: "",
    stylePackId,
    traits,
    sourceAssetId: photoAssetId,
    locked: true,
    views: [],
    createdAt: now,
    updatedAt: now,
  };
  draft.look = avatarLookText(draft);
  const row = await opts.repository.saveAvatar(draft);
  await enqueueAvatarSheet({
    ownerId: opts.ownerId,
    avatar: row,
    repository: opts.repository,
    queue: opts.queue,
    settings: opts.settings,
    secrets: opts.secrets,
    hash: opts.hash,
    clock,
  });
  return publicAvatar(row);
}

export async function patchLibraryAvatar(opts: {
  ownerId: string;
  id: string;
  body: { name?: unknown; look?: unknown; locked?: unknown };
  repository: Repository;
  clock?: Clock;
}): Promise<ReturnType<typeof publicAvatar>> {
  const clock = opts.clock ?? systemClock;
  const row = await opts.repository.getAvatar(opts.id);
  if (!row || row.ownerId !== opts.ownerId) throw invalidInput("The avatar could not be saved.", "Try again.");
  let name = row.name;
  let locked = row.locked;
  if (opts.body.name !== undefined) {
    name = typeof opts.body.name === "string" ? opts.body.name.trim() : "";
    if (!name) throw invalidInput("The avatar needs a name.", "Type a name, then save.");
  }
  if (typeof opts.body.locked === "boolean") locked = opts.body.locked;
  const next = await opts.repository.saveAvatar({
    ...row,
    name,
    locked,
    updatedAt: iso(clock.now()),
  });
  if (name !== row.name) await renameInProjects({ repository: opts.repository, ownerId: opts.ownerId, sourceId: row.id, name, now: iso(clock.now()) });
  return publicAvatar(next);
}

export async function deleteLibraryAvatar(opts: { ownerId: string; id: string; repository: Repository }): Promise<boolean> {
  const row = await opts.repository.getAvatar(opts.id);
  if (!row || row.ownerId !== opts.ownerId) return false;
  await opts.repository.deleteAvatar(opts.id);
  return true;
}

export async function enqueueAvatarSheet(opts: {
  ownerId: string;
  avatar: Avatar;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  hash: HashFactory;
  clock?: Clock;
  reshoot?: boolean;
}): Promise<void> {
  const clock = opts.clock ?? systemClock;
  const hasSheet = opts.avatar.views.some((v) => v.label === AVATAR_SHEET_LABEL && v.assetId);
  if (hasSheet && !opts.reshoot) return;
  await enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: avatarBakePrompt(opts.avatar),
      useAs: "keyframe",
      n: 1,
      aspectRatio: "4:3",
      groupId: opts.avatar.id,
      avatarId: opts.avatar.id,
      viewLabels: [AVATAR_SHEET_LABEL],
      reshoot: opts.reshoot ? newId("job", clock) : null,
      references: avatarSheetUses(opts.avatar),
    },
    queue: opts.queue,
    settings: opts.settings,
    secrets: opts.secrets,
    repository: opts.repository,
    hash: opts.hash,
    clock,
  });
}

export async function enqueueMissingAvatarViews(opts: {
  ownerId: string;
  avatar: Avatar;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  hash: HashFactory;
  clock?: Clock;
  reshootLabel?: string;
}): Promise<void> {
  await enqueueAvatarSheet({ ...opts, reshoot: Boolean(opts.reshootLabel) });
}

export async function fillMissingAvatarViews(opts: {
  ownerId: string;
  id: string;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  hash: HashFactory;
  clock?: Clock;
}): Promise<ReturnType<typeof publicAvatar>> {
  const row = await opts.repository.getAvatar(opts.id);
  if (!row || row.ownerId !== opts.ownerId) throw invalidInput("The avatar could not be saved.", "Try again.");
  await enqueueAvatarSheet({ ...opts, avatar: row });
  return publicAvatar(row);
}

export async function reshootAvatarView(opts: {
  ownerId: string;
  id: string;
  label: string;
  repository: Repository;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  hash: HashFactory;
  clock?: Clock;
}): Promise<ReturnType<typeof publicAvatar>> {
  const clock = opts.clock ?? systemClock;
  const row = await opts.repository.getAvatar(opts.id);
  if (!row || row.ownerId !== opts.ownerId) throw invalidInput("The avatar could not be saved.", "Try again.");
  await enqueueAvatarSheet({ ...opts, avatar: row, reshoot: true, clock });
  const unlocked = await opts.repository.saveAvatar({ ...row, locked: false, updatedAt: iso(clock.now()) });
  return publicAvatar(unlocked);
}

export async function replaceAvatarView(opts: {
  ownerId: string;
  id: string;
  label: string;
  assetId: string;
  repository: Repository;
  clock?: Clock;
}): Promise<ReturnType<typeof publicAvatar>> {
  const clock = opts.clock ?? systemClock;
  const row = await opts.repository.getAvatar(opts.id);
  if (!row || row.ownerId !== opts.ownerId) throw invalidInput("The avatar could not be saved.", "Try again.");
  await assertOwnedImages({ repository: opts.repository, ownerId: opts.ownerId, assetIds: [opts.assetId] });
  const views = [...row.views];
  const at = views.findIndex((v) => v.label === opts.label);
  if (at >= 0) views[at] = { ...views[at]!, assetId: opts.assetId };
  else {
    views.push({
      id: newId("avatar", clock),
      label: opts.label,
      assetId: opts.assetId,
      position: nextPosition(views, opts.label),
    });
  }
  const next = await opts.repository.saveAvatar({
    ...row,
    views,
    locked: false,
    updatedAt: iso(clock.now()),
  });
  return publicAvatar(next);
}

export async function attachAvatarViews(opts: {
  repository: Repository;
  ownerId: string;
  avatarId: string;
  viewLabels: string[];
  assetIds: string[];
  clock?: Clock;
}): Promise<void> {
  if (!opts.avatarId || opts.viewLabels.length === 0) return;
  const clock = opts.clock ?? systemClock;
  const row = await opts.repository.getAvatar(opts.avatarId);
  if (!row || row.ownerId !== opts.ownerId) return;
  const views = [...row.views];
  let replacing = false;
  for (let i = 0; i < opts.viewLabels.length; i += 1) {
    const label = opts.viewLabels[i]!;
    const assetId = opts.assetIds[i];
    if (!assetId) continue;
    const at = views.findIndex((v) => v.label === label);
    if (at >= 0) {
      replacing = Boolean(views[at]?.assetId);
      views[at] = { ...views[at]!, assetId };
    } else {
      views.push({
        id: newId("avatar", clock),
        label,
        assetId,
        position: nextPosition(views, label),
      });
    }
  }
  await opts.repository.saveAvatar({
    ...row,
    views,
    locked: replacing ? false : row.locked,
    updatedAt: iso(clock.now()),
  });
}

export async function countAvatarImages(opts: { repository: Repository; id: string }): Promise<number> {
  const row = await opts.repository.getAvatar(opts.id);
  if (!row) return 0;
  return expandAvatar(row, 1, 99).length;
}
