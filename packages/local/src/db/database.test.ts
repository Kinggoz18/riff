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
  it("files made before films were noted on them are filed once, from their jobs and their shots", () => {
    const dir = tmp(), mig = join(dir, "mig"); mkdirSync(mig);
    const files = readdirSync(defaultMigrationsDir).filter((f) => f.endsWith(".sql")).sort();
    for (const f of files.filter((name) => name < "0026")) copyFileSync(join(defaultMigrationsDir, f), join(mig, f));
    const db = openDatabase(join(dir, "riff.db")); migrate(db, mig);
    const at = "2026-01-01T00:00:00.000Z";
    const insert = (table: string, row: Record<string, unknown>) => {
      // What a table asks for beyond this test is filled in plainly.
      for (const c of db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string; type: string; notnull: number; dflt_value: unknown; pk: number }>) if (!(c.name in row) && c.notnull && c.dflt_value === null) row[c.name] = /INT|REAL/.test(c.type) ? 1 : c.name.endsWith("_json") ? "{}" : c.name.endsWith("_at") || c.name === "run_after" ? at : `${table}-${String(row.id)}`;
      db.prepare(`INSERT INTO ${table} (${Object.keys(row).join(",")}) VALUES (${Object.keys(row).map(() => "?").join(",")})`).run(...Object.values(row));
    };
    insert("users", { id: "u1" }); insert("projects", { id: "p1", owner_id: "u1" });
    const asset = (id: string, owner = "u1", source = "generated") => insert("assets", { id, owner_id: owner, kind: "image", source, storage_key: `assets/${id}` });
    for (const id of ["clip", "hd", "fixed", "voice", "film", "pic1", "pic2", "end", "face", "create", "kept-start", "kept-take"]) asset(id);
    asset("theirs", "u2"); asset("photo", "u1", "upload");
    let n = 0;
    const job = (kind: string, payload: object, result: object | null, status = "succeeded") => insert("jobs", { id: `j${n++}`, owner_id: "u1", kind, status, payload_json: JSON.stringify(payload), result_json: result && JSON.stringify(result) });
    const shot = { projectId: "p1", shotId: "s1" };
    job("video", { ...shot, quality: "draft" }, { assetId: "clip" }); job("video", { ...shot, quality: "final" }, { assetId: "hd" }); job("video", shot, null, "failed");
    job("edit", { take: shot }, { assetId: "fixed" }); job("edit", { planner: shot }, { assetId: "voice" }); job("stitch", { projectId: "p1", quality: "draft" }, { assetId: "film" });
    job("image", { ...shot, shotPicture: "first" }, { assetIds: ["pic1", "pic2"] }); job("image", { ...shot, shotPicture: "end" }, { assetIds: ["end"] }); job("image", { castSheet: { projectId: "p1", castId: "c" } }, { assetIds: ["face"] });
    job("video", { projectId: "p1", shotId: null }, { assetId: "create" }); job("video", shot, { assetId: "theirs" });
    insert("generations", { id: "g1", owner_id: "u1", output_asset_id: "kept-take" });
    insert("shots", { id: "s2", project_id: "p1", idx: 0, start_image_asset_id: "kept-start", end_image_asset_id: "photo", latest_generation_id: "g1" });
    migrate(db, defaultMigrationsDir);
    const filed = Object.fromEntries((db.prepare("SELECT id, project_id, shot_id, part FROM assets").all() as Array<Record<string, string | null>>).map((r) => [r.id, r.part ? `${r.project_id} ${r.shot_id ?? "-"} ${r.part}` : null]));
    expect(filed).toEqual({ clip: "p1 s1 clip", hd: "p1 s1 hd", fixed: "p1 s1 clip", voice: "p1 s1 clip", film: "p1 - film", pic1: "p1 s1 start", pic2: "p1 s1 start", end: "p1 s1 end", face: "p1 - cast", "kept-start": "p1 s2 start", "kept-take": "p1 s2 clip", create: null, theirs: null, photo: null });
    db.close();
  });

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
