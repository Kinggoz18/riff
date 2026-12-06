import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { isAbsolute, join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";
import { LATEST_LIBRARY, layoutPackData, RiffError, setLayoutPackData, type LayoutPackData } from "@riff/core";

let pending: Promise<boolean> | null = null;

function publicDir(): string | null {
  const env = process.env.RIFF_PUBLIC_DIR;
  if (env && isAbsolute(env)) return env;
  // Tests and tools run from the repo root.
  const local = resolve("apps/web/public");
  return existsSync(local) ? local : null;
}

/**
 * Loads the layout library's pack data once per process. Resolves false when this build has no packs or the file cannot be
 * read; the caller decides whether that matters (drawing a pack scene needs it, checking one does not).
 */
export function loadLayoutPacks(dir: string | null = publicDir()): Promise<boolean> {
  if (!LATEST_LIBRARY.data) return Promise.resolve(false);
  if (layoutPackData()) return Promise.resolve(true);
  pending ??= (async () => {
    if (!dir) return false;
    try {
      const raw = await readFile(join(dir, "layout", LATEST_LIBRARY.data!));
      const data = JSON.parse((LATEST_LIBRARY.data!.endsWith(".gz") ? gunzipSync(raw) : raw).toString("utf8")) as LayoutPackData;
      setLayoutPackData(data, LATEST_LIBRARY.version);
      return true;
    } catch {
      return false;
    } finally {
      pending = null;
    }
  })();
  return pending;
}

/** For drawing: a scene on a pack library cannot be drawn faithfully without its data. */
export async function requireLayoutPacks(library: string | undefined): Promise<void> {
  if (!library || library !== LATEST_LIBRARY.version || !LATEST_LIBRARY.data) return;
  if (!(await loadLayoutPacks())) throw new RiffError("unsupported", "The layout library could not be read.", "Run npm run build again, then retry.");
}
