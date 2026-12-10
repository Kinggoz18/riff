import { AsyncLocalStorage } from "node:async_hooks";
import {
  ACTIVE_PROVIDER_KEY,
  clearProviderReads,
  isActiveProvider,
  MODEL_ROLES,
  parseModelRoster,
  picksForTier,
  providerSettingKey,
  RiffError,
  rosterAllows,
  rosterPicks,
  withJobChoices,
  type ActiveProvider,
  type JobQueue,
  type PersonChoices,
} from "@riff/core";
import { qaForMode, type SettingsStore } from "./settings-store.js";
import { clearRatesCache } from "../usage/rates-cache.js";

const scope = new AsyncLocalStorage<PersonChoices | null>();

/** Runs a job's work with the choices it was queued with, so every settings read inside it sees them. */
export function runWithChoices<T>(choices: PersonChoices | null, fn: () => T): T {
  return scope.run(choices, fn);
}

/** The choices of the job running here, or null outside a job or for a job queued without them. */
export function scopedChoices(): PersonChoices | null {
  return scope.getStore() ?? null;
}

/** The provider the job running here was stamped with, where the service runs on one; null otherwise. */
export function scopedProvider(): ActiveProvider | null {
  return scopedChoices()?.provider ?? null;
}

/**
 * The queue, saving the person's choices on every job it queues: the ones given, else those of the job running here (a job
 * a job queues runs as its parent was priced, on its parent's provider). A queue with neither queues payloads as they are.
 */
export function stampChoices(queue: JobQueue, choices: PersonChoices | null = null): JobQueue {
  return new Proxy(queue, {
    get(target, prop) {
      if (prop === "enqueue") {
        return (input: Parameters<JobQueue["enqueue"]>[0]) => target.enqueue({ ...input, payload: withJobChoices(input.payload, choices ?? scopedChoices()) });
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

/**
 * A saved setting as a person's choices and the service's provider change it.
 * - With a provider (a service that runs every job on one): the roster and the role picks are that provider's own where
 *   the service saved them (`providerSettingKey`), and the active provider reads as the job's stamp.
 * - With choices, three settings follow them: each role's model takes the level's pick, from the provider's pins when
 *   there is one so a level never mixes providers, where the roster lists it for that role (else the service's own pick
 *   stays); the checks and automatic retries follow Careful or Fast.
 * Everything else reads as saved.
 */
export function chosenSetting(key: string, raw: unknown, choices: PersonChoices | null, readRaw: (key: string) => unknown, provider: ActiveProvider | null = null): unknown {
  const own = (name: "modelRoster" | "modelRoles") => (provider ? readRaw(providerSettingKey(name, provider)) : null) ?? readRaw(name);
  if (key === ACTIVE_PROVIDER_KEY) return provider ?? raw;
  if (key === "modelRoster") return provider ? own("modelRoster") : raw;
  if (key === "modelRoles") {
    const base = provider ? own("modelRoles") : raw;
    if (!choices) return base;
    const roster = parseModelRoster(own("modelRoster"));
    const picks = picksForTier(choices.tier, provider);
    const out: Record<string, unknown> = { ...(base && typeof base === "object" ? (base as Record<string, unknown>) : {}) };
    for (const role of MODEL_ROLES) {
      const pick = picks[role];
      if (pick && (!roster || (rosterPicks(roster, role) !== null && rosterAllows(roster, role, pick)))) out[role] = pick;
    }
    return out;
  }
  if (!choices) return raw;
  if (key === "qa") {
    const { autoRetry: _retry, ...checks } = qaForMode(choices.qa);
    return { ...(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}), ...checks };
  }
  if (key === "recast") {
    return { ...(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}), autoRetry: qaForMode(choices.qa).autoRetry };
  }
  return raw;
}

/**
 * Switches the provider new jobs run on, where the service runs every job on one (`deployment.providerChoice`
 * "service"). Jobs already queued or running keep the provider they were stamped with and finish there. Prices read for
 * the old provider are forgotten here (the client cache and `rates-cache.json`); another process notices the switch on
 * its own (`watchActiveProvider`). Returns the provider before the switch.
 */
export function setActiveProvider(opts: { settings: SettingsStore; dataDir: string }, provider: ActiveProvider): ActiveProvider | null {
  if (!isActiveProvider(provider)) throw new RiffError("invalid_input", "That provider cannot run this service.", "Choose fal or replicate.");
  const before = opts.settings.getActiveProvider();
  opts.settings.set(ACTIVE_PROVIDER_KEY, provider);
  if (before !== provider) forgetPrices(opts.dataDir);
  return before;
}

function forgetPrices(dataDir: string): void {
  clearProviderReads();
  clearRatesCache(dataDir);
}

/**
 * A check, run on the worker's clock, that forgets this process's prices when the active provider changes, so a worker
 * apart from the web process prices and runs new work on the new provider's models at once.
 */
export function watchActiveProvider(opts: { settings: SettingsStore; dataDir: string }): () => Promise<boolean> {
  let seen = opts.settings.getActiveProvider();
  return async () => {
    const now = opts.settings.getActiveProvider();
    if (now === seen) return false;
    seen = now;
    forgetPrices(opts.dataDir);
    return true;
  };
}
