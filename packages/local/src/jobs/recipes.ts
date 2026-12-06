import { emptyWorld, invalidInput, parseWorld, type ProjectWorld } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export type RecipeRow = {
  id: string;
  ownerId: string;
  name: string;
  format: string;
  parentId: string | null;
  world: ProjectWorld;
  createdAt: string;
  updatedAt: string;
};

interface RecipeSql {
  id: string;
  owner_id: string;
  name: string;
  format: string;
  parent_id: string | null;
  world_json: string;
  created_at: string;
  updated_at: string;
}

function toRow(r: RecipeSql): RecipeRow {
  let raw: unknown = {};
  try {
    raw = JSON.parse(r.world_json) as unknown;
  } catch {
    raw = {};
  }
  return {
    id: r.id,
    ownerId: r.owner_id,
    name: r.name,
    format: r.format,
    parentId: r.parent_id,
    world: parseWorld(raw),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export class RecipeStore {
  constructor(private readonly db: AppDatabase) {}

  list(ownerId: string): RecipeRow[] {
    const rows = this.db
      .prepare("SELECT * FROM recipes WHERE owner_id = ? ORDER BY updated_at DESC, id DESC")
      .all(ownerId) as RecipeSql[];
    return rows.map(toRow);
  }

  get(id: string): RecipeRow | null {
    const row = this.db.prepare("SELECT * FROM recipes WHERE id = ?").get(id) as RecipeSql | undefined;
    return row ? toRow(row) : null;
  }

  save(row: RecipeRow): RecipeRow {
    if (!row.name.trim()) throw invalidInput("The recipe needs a name.", "");
    if (row.name.trim().length > 80) throw invalidInput("The recipe name is too long.", "Use 80 characters or fewer.");
    this.db
      .prepare(
        `INSERT INTO recipes (id, owner_id, name, format, parent_id, world_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, format = excluded.format, parent_id = excluded.parent_id, world_json = excluded.world_json, updated_at = excluded.updated_at`,
      )
      .run(row.id, row.ownerId, row.name.trim(), row.format || "custom", row.parentId, JSON.stringify(row.world ?? emptyWorld()), row.createdAt, row.updatedAt);
    return this.get(row.id) as RecipeRow;
  }

  delete(id: string): void {
    this.db.prepare("DELETE FROM recipes WHERE id = ?").run(id);
  }
}
