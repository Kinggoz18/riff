import { RiffError, type Storage } from "@riff/core";

export type MigrateResult = { copied: number; skipped: number; cursor: string | null };

export type MigrateOpts = {
  cursor?: string | null;
  signal?: AbortSignal;
  onProgress?: (state: { copied: number; skipped: number; key: string; total: number }) => void | Promise<void>;
};

/** Stream every object from `from` into `to`. Skip a destination object with the same byte size. */
export async function migrateObjects(from: Storage, to: Storage, opts: MigrateOpts = {}): Promise<MigrateResult> {
  const keys: string[] = [];
  let listCursor: string | undefined;
  for (;;) {
    const page = await from.list("", listCursor === undefined ? { limit: 200 } : { limit: 200, cursor: listCursor });
    for (const i of page.items) keys.push(i.key);
    if (page.nextCursor === null) break;
    listCursor = page.nextCursor;
  }
  const after = opts.cursor;
  const start = after ? keys.findIndex((k) => k > after) : 0;
  const rest = start < 0 ? [] : keys.slice(Math.max(0, start));
  let copied = 0;
  let skipped = 0;
  let cursor = opts.cursor ?? null;
  for (const key of rest) {
    if (opts.signal?.aborted) throw new RiffError("cancelled", "Cancelled.", "Cancelled.");
    const src = await from.head(key);
    if (!src) continue;
    const dest = await to.head(key);
    if (dest && dest.bytes === src.bytes) {
      skipped++;
      cursor = key;
      await opts.onProgress?.({ copied, skipped, key, total: keys.length });
      continue;
    }
    const body = await from.get(key);
    if (!body) {
      skipped++;
      cursor = key;
      continue;
    }
    await to.put(key, body.body, { contentType: src.contentType, contentLength: src.bytes });
    copied++;
    cursor = key;
    await opts.onProgress?.({ copied, skipped, key, total: keys.length });
  }
  return { copied, skipped, cursor };
}
