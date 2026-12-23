import { ACTIVE_PROVIDERS, assertRosterAllows, overrideRoleValue, parseModelOverride, withModelOverride, type ModelOverride, modelName, parseProviderTrouble, parseRolePick, PROVIDER_TROUBLE_KEY, isActiveProvider, rosterAllows, rosterModels, type ActiveProvider, type JobQueue, type ModelRole } from "@riff/core";
import { stampChoices } from "./choice-scope.js";
import type { ModelRoles, SettingsStore } from "./settings-store.js";

type Pick = { provider: string; id: string } | string | null | undefined;

/**
 * The provider a picked model runs on, where that is not the one work runs on now and the service offers both
 * (`SettingsStore.offersBoth`). Null where nothing changes: no pick, the same provider, one provider offered, or a model the
 * other provider's roster does not list for the role, which is then refused as any unlisted model is.
 */
export function otherProviderFor(settings: SettingsStore, role: ModelRole, pick: Pick): ActiveProvider | null {
  const chosen = typeof pick === "string" ? parseRolePick(pick) : pick;
  if (!chosen || !isActiveProvider(chosen.provider)) return null;
  const now = settings.getActiveProvider();
  if (!now || chosen.provider === now || !settings.offersBoth()) return null;
  return rosterAllows(settings.onProvider(chosen.provider).getModelRoster(), role, `${chosen.provider}:${chosen.id}`) ? chosen.provider : null;
}

/**
 * The pick to run: the one asked for, or, while its provider is down, the same model on the other one, where that one has it.
 * Asked before the price is worked out, so the price shown is the one of where it runs.
 */
export function reachablePick<P extends { provider: string; id: string }>(settings: SettingsStore, role: ModelRole, pick: P | null): P | { provider: ActiveProvider; id: string } | null {
  if (!pick || !isActiveProvider(pick.provider) || !settings.isDown(pick.provider)) return pick;
  const other = ACTIVE_PROVIDERS.find((provider) => provider !== pick.provider)!;
  const name = modelName(settings.deployment, pick as { provider: ActiveProvider; id: string });
  const twin = rosterModels(settings.onProvider(other).getModelRoster(), role)?.find((row) => modelName(settings.deployment, row) === name);
  return twin ? { provider: other, id: twin.id } : pick;
}

/** How many jobs in a row, and within how long, a provider must fail with no answer before it is left alone, and for how long. */
const TROUBLE = { jobs: 3, withinMs: 5 * 60_000, restMs: 10 * 60_000 };

/**
 * Hears how each job's provider answered, in the worker. Several jobs in a row with no answer from one mark it down for a
 * while; one answer clears its count. It is told by the jobs themselves: nothing is asked of a provider to find out.
 */
export function watchProviders(settings: SettingsStore, now: () => number = Date.now): (provider: ActiveProvider, answered: boolean) => void {
  const failed: Record<ActiveProvider, number[]> = { fal: [], replicate: [] };
  return (provider, answered) => {
    if (answered) { failed[provider] = []; return; }
    if (!settings.offersBoth()) return;
    const at = now();
    failed[provider] = [...failed[provider].filter((t) => at - t < TROUBLE.withinMs), at];
    if (failed[provider].length < TROUBLE.jobs) return;
    failed[provider] = [];
    settings.set(PROVIDER_TROUBLE_KEY, { ...parseProviderTrouble(settings.get(PROVIDER_TROUBLE_KEY)), [provider]: at + TROUBLE.restMs });
  };
}

/**
 * The same work on the provider its picked model is on: its settings read that provider's models and roster, and what it queues
 * is stamped with it, so the whole job (its checks and follow-ups too) is priced and run there. Null where nothing changes.
 */
export function onPickProvider<T extends { settings: SettingsStore; queue: JobQueue }>(opts: T, role: ModelRole, pick: Pick): T | null {
  const provider = otherProviderFor(opts.settings, role, pick);
  if (!provider) return null;
  const settings = opts.settings.onProvider(provider);
  return { ...opts, settings, queue: stampChoices(opts.queue, settings.activeChoices()) };
}

/**
 * The settings and role picks one piece of work runs with when a model was picked for it: on the provider that has the model, and
 * refused where it is not offered. With no pick, the settings as they are. What a form shows, what a run costs and what is sent
 * all read this, so they are about the same model.
 */
export function rolesWithPick(settings: SettingsStore, role: ModelRole, raw: unknown): { settings: SettingsStore; roles: ModelRoles } {
  const pick = reachablePick(settings, role, parseModelOverride(raw)) as ModelOverride | null;
  if (!pick) return { settings, roles: settings.getModelRoles() };
  const there = otherProviderFor(settings, role, pick);
  const own = there ? settings.onProvider(there) : settings;
  assertRosterAllows(own.getModelRoster(), role, overrideRoleValue(pick));
  return { settings: own, roles: withModelOverride(own.getModelRoles(), role, pick) };
}
