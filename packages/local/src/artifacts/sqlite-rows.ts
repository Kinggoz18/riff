import type { Artifact, ArtifactRowStore, Json } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

type Row = {
  sha256: string;
  kind: Artifact["kind"];
  storage_key: string;
  bytes: number;
  content_type: string;
  parents_json: string;
  inputs_hash: string;
  inputs_json: string;
  job_id: string | null;
  project_id: string | null;
  quality: Artifact["quality"];
  created_at: number;
};

function toArtifact(r: Row): Artifact {
  return {
    sha256: r.sha256,
    kind: r.kind,
    storageKey: r.storage_key,
    bytes: r.bytes,
    contentType: r.content_type,
    parents: JSON.parse(r.parents_json) as string[],
    inputsHash: r.inputs_hash,
    inputs: JSON.parse(r.inputs_json) as Json,
    jobId: r.job_id,
    projectId: r.project_id,
    quality: r.quality,
    createdAt: r.created_at,
  };
}

export class SqliteArtifactRows implements ArtifactRowStore {
  constructor(private readonly db: AppDatabase) {}

  async get(sha256: string): Promise<Artifact | null> {
    const row = this.db.prepare(`SELECT * FROM artifacts WHERE sha256 = ?`).get(sha256) as Row | undefined;
    return row ? toArtifact(row) : null;
  }

  async insert(row: Artifact): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO artifacts (sha256, kind, storage_key, bytes, content_type, parents_json, inputs_hash, inputs_json, job_id, project_id, quality, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(sha256) DO NOTHING`,
      )
      .run(
        row.sha256,
        row.kind,
        row.storageKey,
        row.bytes,
        row.contentType,
        JSON.stringify(row.parents),
        row.inputsHash,
        JSON.stringify(row.inputs),
        row.jobId,
        row.projectId,
        row.quality,
        row.createdAt,
      );
  }

  async insertTake(row: Artifact): Promise<void> {
    this.db
      .prepare(
        `INSERT INTO artifact_takes (sha256, kind, storage_key, bytes, content_type, parents_json, inputs_hash, inputs_json, job_id, project_id, quality, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        row.sha256,
        row.kind,
        row.storageKey,
        row.bytes,
        row.contentType,
        JSON.stringify(row.parents),
        row.inputsHash,
        JSON.stringify(row.inputs),
        row.jobId,
        row.projectId,
        row.quality,
        row.createdAt,
      );
  }

  /** Latest take per blob that any of these jobs produced. */
  async takesForJobs(jobIds: string[]): Promise<Artifact[]> {
    if (jobIds.length === 0) return [];
    const marks = jobIds.map(() => "?").join(", ");
    const rows = this.db
      .prepare(`SELECT * FROM artifact_takes WHERE job_id IN (${marks}) ORDER BY created_at DESC, id DESC`)
      .all(...jobIds) as Row[];
    const seen = new Set<string>();
    const out: Artifact[] = [];
    for (const row of rows) {
      if (seen.has(row.sha256)) continue;
      seen.add(row.sha256);
      out.push(toArtifact(row));
    }
    return out;
  }

  /** True when a take of this blob came from a job outside the given set. */
  async usedOutside(sha256: string, jobIds: string[]): Promise<boolean> {
    const marks = jobIds.map(() => "?").join(", ");
    const row = this.db
      .prepare(`SELECT 1 AS hit FROM artifact_takes WHERE sha256 = ? AND (job_id IS NULL OR job_id NOT IN (${marks})) LIMIT 1`)
      .get(sha256, ...jobIds) as { hit: number } | undefined;
    return Boolean(row);
  }

  /** Forgets a blob and its takes. The caller deletes the stored bytes. */
  async forget(sha256: string): Promise<void> {
    this.db.prepare(`DELETE FROM artifact_takes WHERE sha256 = ?`).run(sha256);
    this.db.prepare(`DELETE FROM artifacts WHERE sha256 = ?`).run(sha256);
  }

  async latestTake(sha256: string): Promise<Artifact | null> {
    const row = this.db
      .prepare(`SELECT * FROM artifact_takes WHERE sha256 = ? ORDER BY created_at DESC, id DESC LIMIT 1`)
      .get(sha256) as Row | undefined;
    return row ? toArtifact(row) : null;
  }
}
