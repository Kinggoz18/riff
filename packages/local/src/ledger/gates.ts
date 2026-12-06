import type { Id } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export class GateStore {
  constructor(private readonly db: AppDatabase) {}

  approve(jobId: Id, gate: string, artifactSha256: string): void {
    this.db
      .prepare(
        `INSERT INTO gates (job_id, gate, artifact_sha256, approved_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(job_id, gate) DO UPDATE SET artifact_sha256 = excluded.artifact_sha256, approved_at = excluded.approved_at`,
      )
      .run(jobId, gate, artifactSha256, Date.now());
  }

  approvedSha(jobId: Id, gate: string): string | null {
    const row = this.db.prepare(`SELECT artifact_sha256 FROM gates WHERE job_id = ? AND gate = ?`).get(jobId, gate) as { artifact_sha256: string } | undefined;
    return row?.artifact_sha256 ?? null;
  }

  valid(jobId: Id, gate: string, artifactSha256: string): boolean {
    return this.approvedSha(jobId, gate) === artifactSha256;
  }
}
