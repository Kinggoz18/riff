import { AsyncLocalStorage } from "node:async_hooks";
import { MODEL_ROLES, parseModelRoster, picksForTier, rosterAllows, rosterPicks, withJobChoices, type JobQueue, type PersonChoices } from "@riff/core";
import { qaForMode } from "./settings-store.js";

const scope = new AsyncLocalStorage<PersonChoices | null>();

/** Runs a job's work with the choices it was queued with, so every settings read inside it sees them. */
export function runWithChoices<T>(choices: PersonChoices | null, fn: () => T): T {
  return scope.run(choices, fn);
}

/** The choices of the job running here, or null outside a job or for a job queued without them. */
export function scopedChoices(): PersonChoices | null {
  return scope.getStore() ?? null;
}

/**
 * The queue, saving the person's choices on every job it queues: the ones given, else those of the job running here (a job
 * a job queues runs as its parent was priced). A queue with neither queues payloads as they are.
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
 * A saved setting as a person's choices change it. Only three settings follow them: each role's model takes the level's pick
 * when the service's roster lists it for that role (else the service's own pick stays); the checks and automatic retries
 * follow Careful or Fast. Everything else reads as saved.
 */
export function chosenSetting(key: string, raw: unknown, choices: PersonChoices, readRaw: (key: string) => unknown): unknown {
  if (key === "modelRoles") {
    const roster = parseModelRoster(readRaw("modelRoster"));
    const picks = picksForTier(choices.tier);
    const out: Record<string, unknown> = { ...(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}) };
    for (const role of MODEL_ROLES) {
      const pick = picks[role];
      if (pick && (!roster || (rosterPicks(roster, role) !== null && rosterAllows(roster, role, pick)))) out[role] = pick;
    }
    return out;
  }
  if (key === "qa") {
    const { autoRetry: _retry, ...checks } = qaForMode(choices.qa);
    return { ...(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}), ...checks };
  }
  if (key === "recast") {
    return { ...(raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {}), autoRetry: qaForMode(choices.qa).autoRetry };
  }
  return raw;
}
