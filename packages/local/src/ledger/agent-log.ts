import { assertJson, type AgentActor, type AgentLogEntry, type AgentLogRow, type AgentLog as AgentLogStore, type Clock, type Id, type Json, systemClock } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export type { AgentActor, AgentLogRow };
/** The agent log, whatever database keeps it. */
export type AgentLog = AgentLogStore;

/** The agent log in the local database. Appends are written at once. */
export class SqliteAgentLog implements AgentLogStore {
  constructor(
    private readonly db: AppDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  append(entry: AgentLogEntry): void {
    this.write(entry);
  }

  async flush(): Promise<void> {}

  /** Writes one entry and returns it with its id. */
  write(entry: AgentLogEntry): AgentLogRow {
    const detail = entry.detail ?? {};
    assertJson(detail, "The log detail");
    const createdAt = Math.floor(this.clock.now());
    const info = this.db
      .prepare(
        `INSERT INTO agent_log (job_id, project_id, actor, action, stage, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(entry.jobId ?? null, entry.projectId ?? null, entry.actor, entry.action, entry.stage ?? null, JSON.stringify(detail), createdAt);
    return {
      id: Number(info.lastInsertRowid),
      jobId: entry.jobId ?? null,
      projectId: entry.projectId ?? null,
      actor: entry.actor,
      action: entry.action,
      stage: entry.stage ?? null,
      detail,
      createdAt,
    };
  }

  async list(jobId: Id): Promise<AgentLogRow[]> {
    const rows = this.db.prepare(`SELECT * FROM agent_log WHERE job_id = ? ORDER BY id ASC`).all(jobId) as Array<{
      id: number;
      job_id: string | null;
      project_id: string | null;
      actor: AgentActor;
      action: string;
      stage: string | null;
      detail_json: string;
      created_at: number;
    }>;
    return rows.map((r) => ({
      id: r.id,
      jobId: r.job_id,
      projectId: r.project_id,
      actor: r.actor,
      action: r.action,
      stage: r.stage,
      detail: JSON.parse(r.detail_json) as Json,
      createdAt: r.created_at,
    }));
  }
}
