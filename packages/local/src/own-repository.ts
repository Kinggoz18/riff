import { AsyncLocalStorage } from "node:async_hooks";
import type { Id, Repository } from "@riff/core";

const scope = new AsyncLocalStorage<Id>();

/** Runs a job's work as its owner, so every row it looks up by its id is that person's (`ownRepository`). */
export function runAsOwner<T>(ownerId: Id, fn: () => T): T {
  return scope.run(ownerId, fn);
}

/** The owner of the job running here, or null outside a job. */
export function scopedOwner(): Id | null {
  return scope.getStore() ?? null;
}

/**
 * The store as one person sees it: a row of anyone else's reads as missing. Requests and jobs carry ids (a picture to attach,
 * a take to carry on, a cast member), and each is looked up through this, so an id that is not theirs is simply not found, in
 * every tool, whatever the code asking remembered to check. `owner` null means nobody in particular (Riff's own upkeep, which
 * works across people), and the store is then as it is.
 */
export function ownRepository(repository: Repository, owner: () => Id | null): Repository {
  const mine = <T extends { ownerId: Id }>(row: T | null): T | null => {
    const who = owner();
    return row && who !== null && row.ownerId !== who ? null : row;
  };
  const reads: Pick<Repository, "getProject" | "getShot" | "getAsset" | "getTrashedAsset" | "getReference" | "getGeneration" | "getAvatar"> = {
    getProject: async (id) => mine(await repository.getProject(id)),
    // A shot belongs to whoever owns its project.
    getShot: async (id) => {
      const row = await repository.getShot(id);
      return row && owner() !== null && !mine(await repository.getProject(row.projectId)) ? null : row;
    },
    getAsset: async (id) => mine(await repository.getAsset(id)),
    getTrashedAsset: async (id) => mine(await repository.getTrashedAsset(id)),
    getReference: async (id) => mine(await repository.getReference(id)),
    getGeneration: async (id) => mine(await repository.getGeneration(id)),
    getAvatar: async (id) => mine(await repository.getAvatar(id)),
  };
  return new Proxy(repository, {
    get(target, prop) {
      if (Object.hasOwn(reads, prop)) return reads[prop as keyof typeof reads];
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
