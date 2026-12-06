import { EXTENSION_LIMITS, invalidInput, type ExtensionData } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export { EXTENSION_LIMITS };
/** Extension data, whatever database keeps it. */
export type ExtensionStore = ExtensionData;

const COLLECTION = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function check(collection: unknown, key: unknown): { collection: string; key: string } {
  if (typeof collection !== "string" || !COLLECTION.test(collection)) throw invalidInput("The storage collection name is not valid.", "Use lowercase letters, numbers, dashes and underscores.");
  if (typeof key !== "string" || key.length < 1 || key.length > EXTENSION_LIMITS.keyChars) throw invalidInput("The storage key is not valid.", `Use 1 to ${EXTENSION_LIMITS.keyChars} characters.`);
  return { collection, key };
}

/**
 * The one place an extension keeps what it needs between calls, in Riff's own database. An extension never gets a connection
 * or writes SQL: it sends get, set, delete or list, and every call is bound to its own id here. That keeps one connection
 * and one set of pragmas for the whole app, one backup, one place to apply limits, and nothing an extension can reach but
 * its own rows.
 */
export class SqliteExtensionStore implements ExtensionData {
  constructor(private readonly db: AppDatabase) {}

  async get(extensionId: string, collection: unknown, key: unknown): Promise<unknown> {
    const c = check(collection, key);
    const row = this.db.prepare("SELECT value_json AS v FROM extension_data WHERE extension_id = ? AND collection = ? AND key = ?").get(extensionId, c.collection, c.key) as { v: string } | undefined;
    return row ? JSON.parse(row.v) : null;
  }

  async set(extensionId: string, collection: unknown, key: unknown, value: unknown): Promise<{ ok: true }> {
    const c = check(collection, key);
    const json = JSON.stringify(value ?? null);
    const bytes = Buffer.byteLength(json) + c.key.length;
    if (bytes > EXTENSION_LIMITS.valueBytes) throw invalidInput("That value is too large for an extension to store.", `Keep each value under ${EXTENSION_LIMITS.valueBytes / 1024} KB.`);
    this.db.transaction(() => {
      const now = this.db.prepare("SELECT COUNT(*) AS rows, COALESCE(SUM(bytes), 0) AS bytes FROM extension_data WHERE extension_id = ?").get(extensionId) as { rows: number; bytes: number };
      const old = this.db.prepare("SELECT bytes FROM extension_data WHERE extension_id = ? AND collection = ? AND key = ?").get(extensionId, c.collection, c.key) as { bytes: number } | undefined;
      if (!old && now.rows >= EXTENSION_LIMITS.rows) throw invalidInput("This extension has stored as many items as it may.", "Delete some, then try again.");
      if (now.bytes - (old?.bytes ?? 0) + bytes > EXTENSION_LIMITS.totalBytes) throw invalidInput("This extension has used the storage it may.", "Delete some, then try again.");
      this.db.prepare(
        `INSERT INTO extension_data (extension_id, collection, key, value_json, bytes, updated_at) VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(extension_id, collection, key) DO UPDATE SET value_json = excluded.value_json, bytes = excluded.bytes, updated_at = excluded.updated_at`,
      ).run(extensionId, c.collection, c.key, json, bytes, new Date().toISOString());
    }).immediate();
    return { ok: true };
  }

  async delete(extensionId: string, collection: unknown, key: unknown): Promise<{ deleted: boolean }> {
    const c = check(collection, key);
    return { deleted: this.db.prepare("DELETE FROM extension_data WHERE extension_id = ? AND collection = ? AND key = ?").run(extensionId, c.collection, c.key).changes > 0 };
  }

  /** Keys (with values) in one collection, in key order, from `after`, optionally starting with `prefix`. */
  async list(extensionId: string, collection: unknown, opts: { prefix?: unknown; after?: unknown; limit?: unknown } = {}): Promise<{ items: Array<{ key: string; value: unknown }>; next: string | null }> {
    const { collection: col } = check(collection, "x");
    const limit = typeof opts.limit === "number" && opts.limit >= 1 ? Math.min(200, Math.floor(opts.limit)) : 50;
    const prefix = typeof opts.prefix === "string" ? opts.prefix : "";
    const after = typeof opts.after === "string" ? opts.after : "";
    const rows = this.db.prepare("SELECT key, value_json AS v FROM extension_data WHERE extension_id = ? AND collection = ? AND key > ? AND substr(key, 1, ?) = ? ORDER BY key LIMIT ?").all(extensionId, col, after, prefix.length, prefix, limit + 1) as Array<{ key: string; v: string }>;
    const more = rows.length > limit;
    const items = rows.slice(0, limit).map((row) => ({ key: row.key, value: JSON.parse(row.v) as unknown }));
    return { items, next: more ? items[items.length - 1]!.key : null };
  }

  async usage(extensionId: string): Promise<{ rows: number; bytes: number }> {
    return this.db.prepare("SELECT COUNT(*) AS rows, COALESCE(SUM(bytes), 0) AS bytes FROM extension_data WHERE extension_id = ?").get(extensionId) as { rows: number; bytes: number };
  }

  /** Everything an extension stored. */
  async purge(extensionId: string): Promise<number> {
    return this.db.prepare("DELETE FROM extension_data WHERE extension_id = ?").run(extensionId).changes;
  }
}
