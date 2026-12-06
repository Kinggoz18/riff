import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { bundledMigrations } from "./bundled-migrations.js";
import type { AppDatabase } from "./database.js";
import { purgeUnknownSecrets } from "../secrets/secrets.js";

/** Apply numbered SQL files in name order. Each file runs in one transaction. */
export function migrate(db: AppDatabase, dir?: string): void {
  const migrations = dir ? readdirSync(dir).filter(f => /^\d{4}_.+\.sql$/.test(f)).sort().map(name => ({ name, sql: readFileSync(join(dir, name), "utf8") })) : bundledMigrations;
  const applied = Number(db.pragma("user_version", { simple: true }));
  for (const { name, sql } of migrations) {
    const n = Number(name.slice(0, 4));
    if (!Number.isInteger(n) || n <= applied) continue;
    const apply = db.transaction(() => {
      db.exec(sql);
      db.pragma(`user_version = ${n}`);
    });
    apply();
  }
  repairDraftSequences(db);
  const tables = db.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'secret_blobs'`).get() as { name: string } | undefined;
  if (tables) purgeUnknownSecrets(db);
}

/**
 * A database that ran an unreleased draft of migration 0015 has a project_sequences table without the final columns,
 * and the migration is recorded as applied. Rebuild only that table; the Editor reseeds it from the shots on next open.
 */
function repairDraftSequences(db: AppDatabase): void {
  const columns = db.prepare("PRAGMA table_info(project_sequences)").all() as Array<{ name: string }>;
  if (!columns.length) return;
  const names = new Set(columns.map(column => column.name));
  if (["project_id", "revision", "epoch", "state_json"].every(name => names.has(name))) return;
  db.transaction(() => {
    db.exec("DROP TABLE project_sequences");
    db.exec(`CREATE TABLE project_sequences (
  project_id TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL DEFAULT 0,
  epoch TEXT NOT NULL DEFAULT (lower(hex(randomblob(16)))),
  state_json TEXT NOT NULL
)`);
  })();
}
