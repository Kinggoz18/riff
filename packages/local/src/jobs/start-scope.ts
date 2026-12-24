import { AsyncLocalStorage } from "node:async_hooks";
import { jobStartOf, withJobStart, type JobQueue, type StartScreen } from "@riff/core";

const scope = new AsyncLocalStorage<StartScreen | null>();

/** Runs a job's work, and the next steps it leads to, as started where the job was. */
export function runStartedFrom<T>(start: StartScreen | null, fn: () => T): T {
  return scope.run(start, fn);
}

/**
 * The queue, saying on every job it queues where it was started: what `from` answers (the page a request came from, or an AI
 * app), else where the job running here was started. A job with neither, such as Riff's own upkeep, says nothing.
 */
export function stampStart(queue: JobQueue, from?: () => StartScreen | null | Promise<StartScreen | null>): JobQueue {
  return new Proxy(queue, {
    get(target, prop) {
      if (prop === "enqueue") {
        return async (input: Parameters<JobQueue["enqueue"]>[0]) => {
          const asked = (await from?.()) ?? null;
          return target.enqueue({ ...input, payload: withJobStart(input.payload, asked ?? jobStartOf(input.payload) ?? scope.getStore() ?? null) });
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
