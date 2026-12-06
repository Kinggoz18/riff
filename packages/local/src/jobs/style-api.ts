import {
  imageCountMax,
  invalidInput,
  iso,
  isStylePackId,
  loadRoleModel,
  newId,
  packPhraseFromNotes,
  picksForTier,
  stylePack,
  stylePhrase,
  systemClock,
  type Clock,
  type HashFactory,
  type ImagePayload,
  type Job,
  type JobQueue,
  type Reference,
  type ReferenceUse,
  type Repository,
} from "@riff/core";
import { freezeReferenceUses, sameFrozenReferences } from "./library-api.js";
import { clientForRole } from "../provider/for-role.js";
import type { SecretBox } from "../secrets/secrets.js";
import type { ModelRoles, SettingsStore } from "../settings/settings-store.js";

function filledRoles(settings: SettingsStore): ModelRoles {
  const roles = settings.getModelRoles();
  if (roles.image) return roles;
  const extras = Object.fromEntries(Object.entries(roles).filter(([, v]) => v)) as Partial<ModelRoles>;
  return { ...picksForTier("medium"), ...extras };
}

export async function resolveStylePresetId(opts: { id: string | null; repository: Repository }): Promise<string | null> {
  if (!opts.id) return null;
  if (isStylePackId(opts.id)) return opts.id;
  const row = await opts.repository.getReference(opts.id);
  return row?.kind === "style" ? row.id : null;
}

export async function resolveStylePhrase(opts: { id: string | null; repository: Repository }): Promise<string | null> {
  if (!opts.id) return null;
  const builtin = stylePhrase(opts.id);
  if (builtin) return builtin;
  const row = await opts.repository.getReference(opts.id);
  if (!row || row.kind !== "style") return null;
  return packPhraseFromNotes(row.notes);
}

export async function stylePackReferenceUse(opts: {
  id: string | null;
  ownerId: string;
  repository: Repository;
}): Promise<ReferenceUse | null> {
  if (!opts.id) return null;
  const row = isStylePackId(opts.id)
    ? await findBuiltinStyleRef({ ownerId: opts.ownerId, packId: opts.id, repository: opts.repository })
    : await opts.repository.getReference(opts.id);
  if (!row || row.kind !== "style" || row.assetIds.length === 0) {
    return isStylePackId(opts.id) ? { source: { type: "reference", id: `builtin-style:${opts.id}` }, role: "style", strength: 0.7 } : null;
  }
  return { source: { type: "reference", id: row.id }, role: "style", strength: 0.7 };
}

export function mergeStylePackUse(uses: ReferenceUse[], packUse: ReferenceUse | null): ReferenceUse[] {
  if (!packUse) return uses;
  if (uses.some((use) => use.source.type === packUse.source.type && use.source.id === packUse.source.id)) return uses;
  return [...uses, packUse];
}

export async function findBuiltinStyleRef(opts: {
  ownerId: string;
  packId: string;
  repository: Repository;
}): Promise<Reference | null> {
  const pack = stylePack(opts.packId);
  if (!pack) return null;
  const page = await opts.repository.listReferences(opts.ownerId, { kind: "style" }, { limit: 200 });
  return page.items.find((item) => item.name === pack.label) ?? null;
}

export async function enqueueStylePreviews(opts: {
  ownerId: string;
  packId: string;
  groupId: string;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
  clock?: Clock;
}): Promise<Job<ImagePayload> | null> {
  const pack = stylePack(opts.packId);
  if (!pack) throw invalidInput("That pack is not valid.", "Pick a listed pack.");
  const existing = await findBuiltinStyleRef(opts);
  if (existing && existing.assetIds.length > 0) return null;
  const roles = filledRoles(opts.settings);
  const { client, pick } = clientForRole({
    roles,
    role: "image",
    getKey: (kind) => opts.secrets.getText(kind),
  });
  const model = await loadRoleModel(client, pick);
  const n = Math.min(4, imageCountMax(model.schema));
  const { enqueueImageJob } = await import("./image-api.js");
  const body = {
    prompt: pack.phrase,
    useAs: "keyframe" as const,
    n,
    groupId: opts.groupId,
    stylePackId: pack.id,
  };
  const job = await enqueueImageJob({
    ownerId: opts.ownerId,
    body,
    queue: opts.queue,
    settings: opts.settings,
    secrets: opts.secrets,
    repository: opts.repository,
    hash: opts.hash,
    clock: opts.clock,
  });
  if (job.status === "queued" || job.status === "running") return job;
  const clock = opts.clock ?? systemClock;
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: { ...body, reshoot: newId("job", clock) },
    queue: opts.queue,
    settings: opts.settings,
    secrets: opts.secrets,
    repository: opts.repository,
    hash: opts.hash,
    clock,
  });
}

export async function attachStylePackImages(opts: {
  repository: Repository;
  ownerId: string;
  stylePackId: string;
  assetIds: string[];
  clock?: Clock;
}): Promise<void> {
  const pack = stylePack(opts.stylePackId);
  if (!pack) return;
  const assets = opts.assetIds.filter((id) => id.trim()).slice(0, 7);
  if (assets.length < 1) return;
  const clock = opts.clock ?? systemClock;
  const now = iso(clock.now());
  const existing = await findBuiltinStyleRef({ ownerId: opts.ownerId, packId: pack.id, repository: opts.repository });
  await opts.repository.saveReference({
    id: existing?.id ?? newId("reference", clock),
    ownerId: opts.ownerId,
    kind: "style",
    name: pack.label,
    notes: pack.phrase,
    assetIds: assets,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
  });
}

export async function matchingReferenceSnapshot(opts: {
  snapshot?: import("@riff/core").ReferenceSnapshot;
  references: ReferenceUse[];
  stylePresetId: string | null;
  ownerId: string;
  repository: Repository;
}) {
  if (!opts.snapshot) return undefined;
  const pack = await stylePackReferenceUse({ id: opts.stylePresetId, ownerId: opts.ownerId, repository: opts.repository });
  const frozen = await freezeReferenceUses({ repository: opts.repository, uses: mergeStylePackUse(opts.references, pack), cap: 100 });
  return sameFrozenReferences(frozen, opts.snapshot.references) ? opts.snapshot : undefined;
}
