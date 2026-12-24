import { AsyncLocalStorage } from "node:async_hooks";
import { jobPlace, jobSourceAsset, type Asset, type Job, type Repository } from "@riff/core";

const scope = new AsyncLocalStorage<Pick<Job, "kind" | "payload">>();

/** Runs a job's work, so the files it saves are filed where the job says they belong (`placedRepository`). */
export function runFilingFor<T>(job: Pick<Job, "kind" | "payload">, fn: () => T): T {
  return scope.run(job, fn);
}

/**
 * The store, filing each file a job saves in its film: every handler saves through here, so none has to remember to. A file
 * that already says where it belongs keeps that. Another version of a file (a cutout, a trim, an edit) goes where the file
 * it was made from is, a picture or a sound made from a clip apart: it is no clip of the shot.
 */
export function placedRepository(repository: Repository): Repository {
  const saveAsset = async (asset: Asset): Promise<Asset> => {
    const job = asset.place ? undefined : scope.getStore();
    let place = job ? jobPlace(job) : null;
    const from = job && !place ? jobSourceAsset(job) : null;
    if (from && from !== asset.id) { const source = await repository.getAsset(from); if (source?.ownerId === asset.ownerId && source.kind === asset.kind) place = source.place ?? null; }
    return repository.saveAsset(place ? { ...asset, place } : asset);
  };
  return new Proxy(repository, {
    get(target, prop) {
      if (prop === "saveAsset") return saveAsset;
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === "function" ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}
