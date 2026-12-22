import { invalidInput, isBuiltinLayoutId, type Id, type ReferenceUse, type Repository } from "@riff/core";

const builtin = (id: string) => id.startsWith("builtin-") || isBuiltinLayoutId(id);

/**
 * Refuses a picture, cast member or saved reference that is not the person's own, before it is saved on a shot or a film.
 * `had`: what was there before. It stays without a look, since a picture deleted since must not stop another change.
 */
export async function assertOwnMedia(opts: { repository: Repository; ownerId: Id; uses?: readonly ReferenceUse[]; assetIds?: ReadonlyArray<string | null | undefined>; had?: { uses?: readonly ReferenceUse[]; assetIds?: ReadonlyArray<string | null | undefined> } }): Promise<void> {
  const before = new Set([...(opts.had?.uses ?? []).map((use) => `${use.source.type}:${use.source.id}`), ...(opts.had?.assetIds ?? []).map((id) => `asset:${id}`)]);
  const wanted = new Map<string, { type: string; id: string }>();
  for (const use of opts.uses ?? []) if (!builtin(use.source.id)) wanted.set(`${use.source.type}:${use.source.id}`, use.source);
  for (const id of opts.assetIds ?? []) if (id) wanted.set(`asset:${id}`, { type: "asset", id });
  for (const [key, source] of wanted) {
    if (before.has(key)) continue;
    const row = source.type === "asset" ? await opts.repository.getAsset(source.id) : source.type === "avatar" ? await opts.repository.getAvatar(source.id) : await opts.repository.getReference(source.id);
    if (!row || row.ownerId !== opts.ownerId) throw invalidInput(source.type === "avatar" ? "That cast member was not found." : "That picture was not found.", "Choose it again.");
  }
}
