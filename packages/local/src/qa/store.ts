import { assertJson, iso, systemClock, type Clock, type Id, type QaScoreRow, type QaScoreStatus, type QaScores } from "@riff/core";
import { SqliteGateStore } from "../ledger/gates.js";
import type { AppDatabase } from "../db/database.js";

export type { QaScoreRow, QaScoreStatus };
/** Quality scores, whatever database keeps them. */
export type QaStore = QaScores;

export class SqliteQaStore implements QaScores {
  constructor(
    private readonly db: AppDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  async approveTake(jobId: string, sha: string): Promise<void> {
    new SqliteGateStore(this.db).approveNow(jobId, "use-take", sha);
  }

  async takeApproved(jobId: string, sha: string): Promise<boolean> {
    return new SqliteGateStore(this.db).approvedShaNow(jobId, "use-take") === sha;
  }

  async save(row: QaScoreRow): Promise<QaScoreRow> {
    assertJson(row as unknown as Record<string, unknown>, "The QA score");
    this.db
      .prepare(
        `INSERT INTO qa_scores (id, generation_id, shot_id, take, identity, style, motion, status, job_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           identity = excluded.identity,
           style = excluded.style,
           motion = excluded.motion,
           status = excluded.status,
           job_id = excluded.job_id`,
      )
      .run(row.id, row.generationId, row.shotId, row.take, row.identity, row.style, row.motion, row.status, row.jobId, row.createdAt);
    return row;
  }

  async get(id: string): Promise<QaScoreRow | null> {
    return this.map(
      this.db.prepare(`SELECT * FROM qa_scores WHERE id = ?`).get(id) as Record<string, unknown> | undefined,
    );
  }

  async latestForGeneration(generationId: string): Promise<QaScoreRow | null> {
    return this.map(
      this.db
        .prepare(`SELECT * FROM qa_scores WHERE generation_id = ? ORDER BY take DESC, id DESC LIMIT 1`)
        .get(generationId) as Record<string, unknown> | undefined,
    );
  }

  async latestForShot(shotId: string): Promise<QaScoreRow | null> {
    return this.map(
      this.db
        .prepare(`SELECT * FROM qa_scores WHERE shot_id = ? ORDER BY created_at DESC, id DESC LIMIT 1`)
        .get(shotId) as Record<string, unknown> | undefined,
    );
  }

  now(): string {
    return iso(this.clock.now());
  }

  private map(row: Record<string, unknown> | undefined): QaScoreRow | null {
    if (!row) return null;
    return {
      id: String(row.id),
      generationId: String(row.generation_id),
      shotId: row.shot_id ? String(row.shot_id) : null,
      take: Number(row.take),
      identity: Number(row.identity),
      style: Number(row.style),
      motion: Number(row.motion),
      status: row.status as QaScoreStatus,
      jobId: row.job_id ? String(row.job_id) : null,
      createdAt: String(row.created_at),
    };
  }
}

export function qaScoreId(generationId: string, take: number): Id {
  return `${generationId}:${take}`;
}
