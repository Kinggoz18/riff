import type { AssetTags } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

/** Asset tags, whatever database keeps them. */
export type TagStore = AssetTags;

export class SqliteTagStore implements AssetTags {
  constructor(private readonly db: AppDatabase) {}

  async replace(assetId: string, tags: string[]): Promise<string[]> {
    const tx = this.db.transaction(() => {
      this.db.prepare("DELETE FROM tags WHERE asset_id = ?").run(assetId);
      const insert = this.db.prepare("INSERT INTO tags (asset_id, tag) VALUES (?, ?)");
      for (const tag of tags) insert.run(assetId, tag);
    });
    tx();
    return tags;
  }

  async listForAsset(assetId: string): Promise<string[]> {
    const rows = this.db.prepare("SELECT tag FROM tags WHERE asset_id = ? ORDER BY tag").all(assetId) as Array<{ tag: string }>;
    return rows.map((row) => row.tag);
  }

  async listForAssets(assetIds: string[]): Promise<Map<string, string[]>> {
    const out = new Map<string, string[]>();
    for (const id of assetIds) out.set(id, []);
    if (assetIds.length === 0) return out;
    const ph = assetIds.map(() => "?").join(", ");
    const rows = this.db.prepare(`SELECT asset_id, tag FROM tags WHERE asset_id IN (${ph}) ORDER BY tag`).all(...assetIds) as Array<{
      asset_id: string;
      tag: string;
    }>;
    for (const row of rows) {
      const list = out.get(row.asset_id) ?? [];
      list.push(row.tag);
      out.set(row.asset_id, list);
    }
    return out;
  }

  async searchAssetIds(ownerId: string, query: string): Promise<string[]> {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    const rows = this.db
      .prepare(
        `SELECT DISTINCT t.asset_id AS id
         FROM tags t
         JOIN assets a ON a.id = t.asset_id
         WHERE a.owner_id = ? AND t.tag LIKE ?
         ORDER BY t.asset_id`,
      )
      .all(ownerId, `%${q}%`) as Array<{ id: string }>;
    return rows.map((row) => row.id);
  }
}
