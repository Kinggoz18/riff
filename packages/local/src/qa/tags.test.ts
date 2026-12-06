import { afterEach, describe, expect, it } from "vitest";
import { openDatabase } from "../db/database.js";
import { migrate } from "../db/migrate.js";
import { TagStore } from "./tags.js";

const dbs: Array<ReturnType<typeof openDatabase>> = [];
afterEach(() => {
  for (const db of dbs.splice(0)) db.close();
});

describe("TagStore", () => {
  it("replaces, lists, and searches lowercase tags", () => {
    const db = openDatabase(":memory:");
    dbs.push(db);
    migrate(db);
    db.prepare(
      `INSERT INTO assets (id, owner_id, kind, source, storage_key, content_type, bytes, created_at)
       VALUES ('ast_1', 'local', 'image', 'generated', 'k', 'image/png', 4, '2026-01-01T00:00:00.000Z')`,
    ).run();
    const tags = new TagStore(db);
    expect(tags.replace("ast_1", ["rain", "boat", "neon"])).toEqual(["rain", "boat", "neon"]);
    expect(tags.listForAsset("ast_1")).toEqual(["boat", "neon", "rain"]);
    expect(tags.searchAssetIds("local", "rain")).toEqual(["ast_1"]);
    tags.replace("ast_1", ["city"]);
    expect(tags.listForAsset("ast_1")).toEqual(["city"]);
    expect(tags.searchAssetIds("local", "rain")).toEqual([]);
  });
});
