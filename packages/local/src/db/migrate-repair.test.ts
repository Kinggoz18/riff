import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { openDatabase } from "./database.js";
import { migrate } from "./migrate.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

it("rebuilds a project_sequences table left by an earlier draft and keeps a correct one", () => {
  const dir = mkdtempSync(join(tmpdir(), "riff-repair-")); dirs.push(dir);
  const db = openDatabase(join(dir, "app.db"));
  migrate(db);
  db.exec("INSERT INTO users (id, name) VALUES ('u','u')");
  db.exec("INSERT INTO projects (id, owner_id, title, aspect_ratio, world_json, created_at, updated_at) VALUES ('p','u','t','16:9','{}','x','x')");
  db.prepare("INSERT INTO project_sequences (project_id, state_json) VALUES ('p','{}')").run();
  migrate(db);
  expect(db.prepare("SELECT count(*) AS n FROM project_sequences").get()).toEqual({ n: 1 });

  db.exec("DROP TABLE project_sequences");
  db.exec("CREATE TABLE project_sequences (project_id TEXT PRIMARY KEY, clips_json TEXT)");
  migrate(db);
  const names = (db.prepare("PRAGMA table_info(project_sequences)").all() as Array<{ name: string }>).map(row => row.name);
  expect(names).toEqual(expect.arrayContaining(["project_id", "revision", "epoch", "state_json"]));
  db.close();
});
