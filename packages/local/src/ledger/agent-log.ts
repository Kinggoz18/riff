import { assertJson, type Clock, type Id, type Json, systemClock } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export type AgentActor = "planner" | "runner" | "qa" | "chain" | "user";

export type AgentLogRow = {
  id: number;
  jobId: Id | null;
  projectId: Id | null;
  actor: AgentActor;
  action: string;
  stage: string | null;
  detail: Json;
  createdAt: number;
};

export class AgentLog {
  constructor(
    private readonly db: AppDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  append(entry: { jobId?: Id | null; projectId?: Id | null; actor: AgentActor; action: string; stage?: string | null; detail?: Json }): AgentLogRow {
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

  list(jobId: Id): AgentLogRow[] {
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
