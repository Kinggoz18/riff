import { RiffError, downloadExtension, invalidInput, zipLength, zipNames, zipStream, type Asset, type BulkDownloadLimits, type Storage, type ZipEntry } from "@riff/core";

/** One file asked for in a "Download selected" zip: its asset id, and the name it shows under in Assets. */
export type AssetDownloadItem = { id: string; name?: string };

const gone = () => new RiffError("not_found", "Some of these files are no longer here.", "Refresh Assets, then pick again.");

function gigabytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb >= 10 ? Math.round(gb) : Math.round(gb * 10) / 10} GB` : `${Math.max(1, Math.round(bytes / 1024 ** 2))} MB`;
}

/**
 * The files of one zip, checked before a byte is sent: every id is `ownerId`'s own and not in Trash (`getAsset` never reads
 * a trashed file), and the zip stays inside `limits`. Another person's file answers exactly as a missing one does. Sizes come
 * from the storage itself, so the zip's length is exact; nothing is read until the files are opened one by one.
 */
export async function planAssetDownload(deps: { items: AssetDownloadItem[]; ownerId: string; limits: BulkDownloadLimits; getAsset: (id: string) => Promise<Asset | null>; storage: Pick<Storage, "head" | "get"> }): Promise<{ files: ZipEntry[]; bytes: number }> {
  const { limits, storage } = deps;
  const seen = new Set<string>();
  const wanted = deps.items.filter(item => !seen.has(item.id) && Boolean(seen.add(item.id)));
  if (!wanted.length) throw invalidInput("Pick at least one file to download.", "Select files in Assets first.");
  if (wanted.length > limits.maxFiles) throw invalidInput(`Pick ${limits.maxFiles} or fewer. One download holds up to ${limits.maxFiles} files.`, "Download the rest in another go.");
  const found = await Promise.all(wanted.map(async item => {
    const asset = await deps.getAsset(item.id);
    if (!asset || asset.ownerId !== deps.ownerId) return null;
    const head = await storage.head(asset.storageKey);
    return head ? { item, asset, size: head.bytes } : null;
  }));
  if (found.some(file => !file)) throw gone();
  const files = found as Array<{ item: AssetDownloadItem; asset: Asset; size: number }>;
  const bytes = files.reduce((sum, file) => sum + file.size, 0);
  if (bytes > limits.maxBytes) throw invalidInput(`Pick fewer files. One download holds up to ${gigabytes(limits.maxBytes)}, and these come to ${gigabytes(bytes)}.`, "Download the rest in another go.");
  const names = zipNames(files.map(({ item, asset }) => ({ name: item.name?.slice(0, 200) ?? asset.name, ext: downloadExtension(asset), fallback: `riff-${asset.id}` })));
  return {
    bytes,
    files: files.map(({ asset, size }, i) => ({
      name: names[i]!,
      size,
      modified: new Date(asset.createdAt),
      open: async () => {
        const obj = await storage.get(asset.storageKey);
        if (!obj) throw gone();
        return obj.body;
      },
    })),
  };
}

/**
 * How each "Download selected" zip is going, so the page can say so quietly while the browser saves it and say plainly if it
 * stopped. The browser saves the zip itself, so the page cannot see the bytes; it asks here by a token it made up. Kept in
 * this process for a few minutes, per person, and never more than a few hundred at once.
 */
export type DownloadState = "working" | "done" | "failed" | "cancelled";
const states = new Map<string, { state: DownloadState; at: number }>();
const KEEP_MS = 10 * 60_000;
const MAX_KEPT = 500;

export const DOWNLOAD_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

export function downloadState(owner: string, token: string, now = Date.now()): DownloadState | null {
  const hit = states.get(`${owner}:${token}`);
  return hit && now - hit.at < KEEP_MS ? hit.state : null;
}

function mark(key: string | null, state: DownloadState, now = Date.now()) {
  if (!key) return;
  states.delete(key);
  states.set(key, { state, at: now });
  for (const [k, v] of states) {
    if (states.size <= MAX_KEPT && now - v.at < KEEP_MS) break;
    states.delete(k);
  }
}

/**
 * The zip as a web stream. It pulls a piece only when the response can take one, so a slow connection slows the reads; a
 * cancelled download ends the file being read at once; a failed read ends the response with an error, so the browser
 * shows a failed download rather than a broken zip saved as finished.
 */
export function zipResponseBody(files: ZipEntry[], tracking: { owner: string; token: string | null }): { body: ReadableStream<Uint8Array>; length: number } {
  const key = tracking.token ? `${tracking.owner}:${tracking.token}` : null;
  const parts = zipStream(files);
  mark(key, "working");
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { value, done } = await parts.next();
        if (done) {
          mark(key, "done");
          controller.close();
        } else controller.enqueue(value);
      } catch (e) {
        mark(key, "failed");
        controller.error(e);
      }
    },
    async cancel() {
      mark(key, "cancelled");
      await parts.return(undefined);
    },
  }, { highWaterMark: 0 });
  return { body, length: zipLength(files) };
}
