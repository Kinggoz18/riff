import { fileURLToPath } from "node:url";
import { readdirSync } from "node:fs";
import { bundledMigrations } from "./bundled-migrations.js";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { copyFileSync, readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "./database.js";
import { migrate } from "./migrate.js";

const defaultMigrationsDir = fileURLToPath(new URL("./migrations", import.meta.url));

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs.length = 0;
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), "riff-db-"));
  dirs.push(d);
  return d;
}

describe("database", () => {
  it("migration applies once and a broken file rolls back", () => {
    const dir = tmp();
    const mig = join(dir, "mig");
    mkdirSync(mig);
    copyFileSync(join(defaultMigrationsDir, "0001_init.sql"), join(mig, "0001_init.sql"));
    const db = openDatabase(join(dir, "riff.db"));
    migrate(db, mig);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'users'").get()).toEqual({ name: "users" });
    expect(db.pragma("foreign_keys", { simple: true })).toBe(1);
    const version = db.pragma("user_version", { simple: true });
    migrate(db, mig);
    expect(db.pragma("user_version", { simple: true })).toBe(version);

    writeFileSync(join(mig, "0002_broken.sql"), "CREATE TABLE nope (;");
    expect(() => migrate(db, mig)).toThrow();
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'nope'").get()).toBeUndefined();
    expect(db.pragma("user_version", { simple: true })).toBe(version);
    db.close();
  });

  it("applies artifact_takes", () => {
    const dir = tmp();
    const db = openDatabase(join(dir, "riff.db"));
    migrate(db);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'artifact_takes'").get()).toEqual({
      name: "artifact_takes",
    });
    db.close();
  });

  it("applies qa_scores, qa_shot, and tags", () => {
    const dir = tmp();
    const db = openDatabase(join(dir, "riff.db"));
    migrate(db);
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'qa_scores'").get()).toEqual({ name: "qa_scores" });
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'tags'").get()).toEqual({ name: "tags" });
    expect(db.prepare("SELECT name FROM sqlite_master WHERE name = 'qa_shot'").get()).toEqual({ name: "qa_shot" });
    db.close();
  });

  it("applies avatar sheet columns", () => {
    const dir = tmp();
    const db = openDatabase(join(dir, "riff.db"));
    migrate(db);
    const cols = (db.prepare("PRAGMA table_info(avatars)").all() as { name: string }[]).map((row) => row.name);
    expect(cols).toEqual(expect.arrayContaining(["style_pack_id", "traits_json", "source_asset_id"]));
    db.close();
  });
});


it("moves saved prediction checkpoints without losing call caps or work", () => {
  const db = openDatabase(join(tmp(), "checkpoint.db"));
  try {
    db.exec(readFileSync(join(defaultMigrationsDir, "fixtures/checkpoint.sql"), "utf8"));
    const sql = readFileSync(join(defaultMigrationsDir, "0011_call_checkpoint.sql"), "utf8");
    db.exec(sql);
    db.exec(sql);
    const rows = db.prepare("SELECT id, checkpoint_json FROM jobs ORDER BY id").all() as { id: string; checkpoint_json: string | null }[];
    expect(rows.map((row) => row.checkpoint_json ? JSON.parse(row.checkpoint_json) : null)).toEqual([
      { predictionId: "pred_current", callId: "call_current" },
      null,
      { predictionId: "pred_saved", callId: "call_saved", stages: [{ name: "draft", state: "running" }] },
    ]);
  } finally { db.close(); }
});

it("bundles every numbered schema migration", () => {
  const files = readdirSync(defaultMigrationsDir).filter(name => /^\d{4}_.+\.sql$/.test(name)).sort();
  expect(bundledMigrations.map(row => row.name)).toEqual(files);
});
