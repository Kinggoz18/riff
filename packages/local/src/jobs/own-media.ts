import { invalidInput, isBuiltinLayoutId, type Id, type ReferenceUse, type Repository } from "@riff/core";

const builtin = (id: string) => id.startsWith("builtin-") || isBuiltinLayoutId(id);

/** Whether a picture, cast member or saved reference is the person's own and still there. Riff's built-in ones are everyone's. */
async function isOwn(repository: Repository, ownerId: Id, source: { type: string; id: string }): Promise<boolean> {
  if (builtin(source.id)) return true;
  const row = source.type === "asset" ? await repository.getAsset(source.id) : source.type === "avatar" ? await repository.getAvatar(source.id) : await repository.getReference(source.id);
  return row !== null && row.ownerId === ownerId;
}

/** The attachments that are the person's own and still there, in order: a plan goes on without a picture deleted since. */
export async function ownUses(opts: { repository: Repository; ownerId: Id; uses: readonly ReferenceUse[] }): Promise<ReferenceUse[]> {
  const kept = await Promise.all(opts.uses.map((use) => isOwn(opts.repository, opts.ownerId, use.source)));
  return opts.uses.filter((_, i) => kept[i]);
}

/**
 * Refuses a picture, cast member or saved reference that is not the person's own, before it is saved on a shot or a film.
 * `had`: what was there before. It stays without a look, since a picture deleted since must not stop another change.
 */
export async function assertOwnMedia(opts: { repository: Repository; ownerId: Id; uses?: readonly ReferenceUse[]; assetIds?: ReadonlyArray<string | null | undefined>; had?: { uses?: readonly ReferenceUse[]; assetIds?: ReadonlyArray<string | null | undefined> } }): Promise<void> {
  const before = new Set([...(opts.had?.uses ?? []).map((use) => `${use.source.type}:${use.source.id}`), ...(opts.had?.assetIds ?? []).map((id) => `asset:${id}`)]);
  const wanted = new Map<string, { type: string; id: string }>();
  for (const use of opts.uses ?? []) wanted.set(`${use.source.type}:${use.source.id}`, use.source);
  for (const id of opts.assetIds ?? []) if (id) wanted.set(`asset:${id}`, { type: "asset", id });
  for (const [key, source] of wanted) {
    if (before.has(key)) continue;
    if (!(await isOwn(opts.repository, opts.ownerId, source))) throw invalidInput(source.type === "avatar" ? "That cast member was not found." : "That picture was not found.", "Choose it again.");
  }
}
