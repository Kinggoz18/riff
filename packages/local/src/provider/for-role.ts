import {
  capableModel,
  modelGone,
  ROLE_SEARCH,
  createProviderClient,
  invalidInput,
  missingProviderMessage,
  presetFor,
  resolveRole,
  type ModelRole,
  type ProviderClient,
  type ProviderKind,
  type RolePick,
} from "@riff/core";

/**
 * The model an edit step runs on: the Settings pick while its provider still lists it. When the provider has retired
 * it, the first model in that provider's catalog that does the same job by its schema, so a step does not stop working
 * the day a model leaves. `replaced` names the model that is gone, for the note on the job. `offered`: the models a service
 * lists for the role (`rosterModels`); the one that takes over is then the next of those, never a model it does not list.
 */
export async function capablePick(opts: { pick: RolePick; role: ModelRole; getKey: (kind: ProviderKind) => string | null; fetch?: typeof fetch; client?: ProviderClient; offered?: readonly RolePick[] | null }): Promise<{ pick: RolePick; replaced: string | null }> {
  const key = opts.getKey(opts.pick.provider);
  if (!key && !opts.client) return { pick: opts.pick, replaced: null };
  const client = opts.client ?? createProviderClient({ key: key!, kind: opts.pick.provider, fetch: opts.fetch });
  try {
    await client.getModel(opts.pick.id);
    return { pick: opts.pick, replaced: null };
  } catch (error) {
    if (!modelGone(error)) return { pick: opts.pick, replaced: null };
    if (opts.offered) {
      for (const row of opts.offered) {
        if (row.provider !== opts.pick.provider || row.id === opts.pick.id) continue;
        if (await client.getModel(row.id).then(() => true, () => false)) return { pick: { ...row }, replaced: opts.pick.id };
      }
      return { pick: opts.pick, replaced: null };
    }
    // The app's own default for this role comes first: it is the model chosen for the job, where a catalog search only matches by schema.
    const preset = presetFor(opts.role, opts.pick.provider, "medium");
    if (preset && preset.id !== opts.pick.id) {
      const usable = await client.getModel(preset.id).then(() => true, () => false);
      if (usable) return { pick: { provider: preset.provider, id: preset.id, version: null } as RolePick, replaced: opts.pick.id };
    }
    const found = capableModel(await client.searchModels(ROLE_SEARCH[opts.role]).catch(() => []), opts.role, opts.pick.id);
    return found ? { pick: { provider: opts.pick.provider, id: found.id, version: null } as RolePick, replaced: opts.pick.id } : { pick: opts.pick, replaced: null };
  }
}

export function clientForRole(opts: {
  roles: Record<ModelRole, string>;
  role: ModelRole;
  getKey: (kind: ProviderKind) => string | null;
  fetch?: typeof fetch;
}): { client: ProviderClient; pick: RolePick } {
  const pick = resolveRole(opts.roles, opts.role);
  const key = opts.getKey(pick.provider);
  if (!key) {
    const copy = missingProviderMessage(pick.provider);
    throw invalidInput(copy.message, copy.hint);
  }
  return {
    pick,
    client: createProviderClient({ key, kind: pick.provider, fetch: opts.fetch }),
  };
}
