import { ArtifactStore, streamUrl, type Artifact, type ArtifactPut } from "@riff/core";

export async function streamToArtifacts(
  urls: string[],
  store: ArtifactStore,
  opts: ArtifactPut,
  fetchFn: typeof fetch = fetch,
): Promise<Artifact[]> {
  const out: Artifact[] = [];
  for (const url of urls) {
    const got = await streamUrl({ url, fetch: fetchFn, timeoutMs: 60_000 });
    out.push(await store.put(got.body, { ...opts, contentType: got.contentType || opts.contentType }));
  }
  return out;
}
