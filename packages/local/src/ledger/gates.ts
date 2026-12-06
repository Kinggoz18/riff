import type { Gates, Id } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

/** Approvals at a job's gates, whatever database keeps them. */
export type GateStore = Gates;

export class SqliteGateStore implements Gates {
  constructor(private readonly db: AppDatabase) {}

  async approve(jobId: Id, gate: string, artifactSha256: string): Promise<void> {
    this.approveNow(jobId, gate, artifactSha256);
  }

  approveNow(jobId: Id, gate: string, artifactSha256: string): void {
    this.db
      .prepare(
        `INSERT INTO gates (job_id, gate, artifact_sha256, approved_at) VALUES (?, ?, ?, ?)
         ON CONFLICT(job_id, gate) DO UPDATE SET artifact_sha256 = excluded.artifact_sha256, approved_at = excluded.approved_at`,
      )
      .run(jobId, gate, artifactSha256, Date.now());
  }

  async approvedSha(jobId: Id, gate: string): Promise<string | null> {
    return this.approvedShaNow(jobId, gate);
  }

  approvedShaNow(jobId: Id, gate: string): string | null {
    const row = this.db.prepare(`SELECT artifact_sha256 FROM gates WHERE job_id = ? AND gate = ?`).get(jobId, gate) as { artifact_sha256: string } | undefined;
    return row?.artifact_sha256 ?? null;
  }

  async valid(jobId: Id, gate: string, artifactSha256: string): Promise<boolean> {
    return this.approvedShaNow(jobId, gate) === artifactSha256;
  }
}
