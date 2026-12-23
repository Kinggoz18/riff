import type { Repository } from "@riff/core";

/**
 * Takes as a list shows them, each with its file's name: a finished one whose files were all deleted (or are in Trash) is left
 * out, and one that made several pictures lists those still here. The job itself is untouched, so History keeps its cost, and
 * a file restored from Trash brings its take back.
 */
export async function withKeptFiles<J extends { ownerId: string; status: string; result: unknown }>(jobs: readonly J[], repository: Pick<Repository, "getAsset">): Promise<Array<J & { displayName?: string }>> {
  const kept = await Promise.all(jobs.map(async (job): Promise<Array<J & { displayName?: string }>> => {
    const result = job.result as { assetId?: string; assetIds?: string[] } | null;
    const ids = result?.assetId ? [result.assetId] : result?.assetIds ?? [];
    if (job.status !== "succeeded" || !ids.length) return [job];
    const here = (await Promise.all(ids.map((id) => repository.getAsset(id)))).filter((asset) => asset !== null && asset.ownerId === job.ownerId);
    if (!here.length) return [];
    const name = here[0]?.name;
    return [{ ...job, ...(name ? { displayName: name } : {}), ...(here.length < ids.length ? { result: { ...result, assetIds: here.map((asset) => asset!.id) } } : {}) }];
  }));
  return kept.flat();
}
