import { iso, type JobQueue, type Repository } from "@riff/core";
import { readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import type { Clock } from "@riff/core";
import { systemClock } from "@riff/core";
import type { SettingsStore } from "./settings-store.js";

const DAY_MS = 86_400_000;

/** Deletes finished jobs and old temp dirs. Leaves succeeded assets and usage rows. */
export async function runRetention(opts: {
  queue: JobQueue;
  repository: Repository;
  settings: SettingsStore;
  dataDir: string;
  clock?: Clock;
}): Promise<{ purged: number }> {
  const clock = opts.clock ?? systemClock;
  const days = opts.settings.getRetentionDays();
  const cutoffMs = clock.now() - days * DAY_MS;
  const cutoff = iso(cutoffMs);
  const purged = await opts.queue.purge(cutoff);
  const tmpRoot = join(opts.dataDir, "tmp");
  let entries: string[] = [];
  try {
    entries = readdirSync(tmpRoot);
  } catch {
    return { purged };
  }
  for (const name of entries) {
    const dir = join(tmpRoot, name);
    let mtime = 0;
    try {
      mtime = statSync(dir).mtimeMs;
    } catch {
      continue;
    }
    if (mtime > cutoffMs) continue;
    const job = await opts.queue.get(name);
    if (job?.status === "running") continue;
    rmSync(dir, { recursive: true, force: true });
  }
  void opts.repository;
  return { purged };
}
