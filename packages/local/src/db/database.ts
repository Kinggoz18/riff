import Sqlite from "better-sqlite3";

const PRAGMAS = [
  "journal_mode = WAL",
  "synchronous = NORMAL",
  "foreign_keys = ON",
  "busy_timeout = 5000",
  "cache_size = -64000",
  "mmap_size = 268435456",
  "temp_store = MEMORY",
] as const;

export type AppDatabase = InstanceType<typeof Sqlite>;

/** One writer connection for the process. Pragmas match the sqlite skill. */
export function openDatabase(path: string): AppDatabase {
  const db = new Sqlite(path);
  for (const p of PRAGMAS) db.pragma(p);
  return db;
}

export function walCheckpoint(db: AppDatabase): void {
  db.pragma("optimize");
  db.pragma("wal_checkpoint(TRUNCATE)");
}
