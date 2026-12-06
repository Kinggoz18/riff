import { emptyWorld, invalidInput, parseWorld, type RecipeRow, type Recipes } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export type { RecipeRow };
/** Saved recipes, whatever database keeps them. */
export type RecipeStore = Recipes;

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

export class SqliteRecipeStore implements Recipes {
  constructor(private readonly db: AppDatabase) {}

  async list(ownerId: string): Promise<RecipeRow[]> {
    const rows = this.db
      .prepare("SELECT * FROM recipes WHERE owner_id = ? ORDER BY updated_at DESC, id DESC")
      .all(ownerId) as RecipeSql[];
    return rows.map(toRow);
  }

  async get(id: string): Promise<RecipeRow | null> {
    return this.read(id);
  }

  private read(id: string): RecipeRow | null {
    const row = this.db.prepare("SELECT * FROM recipes WHERE id = ?").get(id) as RecipeSql | undefined;
    return row ? toRow(row) : null;
  }

  async save(row: RecipeRow): Promise<RecipeRow> {
    if (!row.name.trim()) throw invalidInput("The recipe needs a name.", "");
    if (row.name.trim().length > 80) throw invalidInput("The recipe name is too long.", "Use 80 characters or fewer.");
    this.db
      .prepare(
        `INSERT INTO recipes (id, owner_id, name, format, parent_id, world_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET name = excluded.name, format = excluded.format, parent_id = excluded.parent_id, world_json = excluded.world_json, updated_at = excluded.updated_at`,
      )
      .run(row.id, row.ownerId, row.name.trim(), row.format || "custom", row.parentId, JSON.stringify(row.world ?? emptyWorld()), row.createdAt, row.updatedAt);
    return this.read(row.id) as RecipeRow;
  }

  async delete(id: string): Promise<void> {
    this.db.prepare("DELETE FROM recipes WHERE id = ?").run(id);
  }
}
