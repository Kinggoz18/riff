import { budgetError, newId, wouldExceed, type BudgetCaps, type CallLedger, type CapKind, type Clock, type Id, type MicroUsd, type Reservation, type ReservationState, systemClock } from "@riff/core";
import type { AppDatabase } from "../db/database.js";

export type { Reservation, ReservationState };
/** The call holds, whatever database keeps them. */
export type Ledger = CallLedger;

type Row = {
  id: string;
  job_id: string;
  project_id: string | null;
  units: number;
  kind: string;
  provider: string | null;
  settled_micro_usd: number | null;
  prediction_id: string | null;
  state: string;
  created_at: number;
  settled_at: number | null;
};

const toRow = (r: Row): Reservation => ({
  id: r.id,
  jobId: r.job_id,
  projectId: r.project_id,
  units: r.units,
  kind: r.kind === "retry" ? "retry" : "call",
  provider: r.provider,
  settledMicroUsd: r.settled_micro_usd,
  predictionId: r.prediction_id,
  state: r.state as ReservationState,
  createdAt: r.created_at,
  settledAt: r.settled_at,
});

/** Call holds in the local database. Each method runs to the end before another starts, so a cap check and its hold are one step. */
export class SqliteLedger implements CallLedger {
  constructor(
    private readonly db: AppDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  private projectScope(projectId: Id): Id {
    const row = this.db.prepare("SELECT json_extract(world_json, '$.variantOf') AS parent FROM projects WHERE id = ?").get(projectId) as { parent: unknown } | undefined;
    return typeof row?.parent === "string" && row.parent ? row.parent : projectId;
  }

  async openCount(scope: { jobId?: Id; projectId?: Id | null; kind: CapKind }): Promise<number> {
    return this.count(scope);
  }

  private count(scope: { jobId?: Id; projectId?: Id | null; kind: CapKind }): number {
    let sql = `SELECT COALESCE(SUM(units), 0) AS n FROM reservations WHERE state IN ('held','settled') AND kind = ?`;
    const args: unknown[] = [scope.kind];
    if (scope.jobId) {
      sql += " AND job_id = ?";
      args.push(scope.jobId);
    }
    if (scope.projectId) {
      sql += " AND project_id = ?";
      args.push(this.projectScope(scope.projectId));
    }
    const row = this.db.prepare(sql).get(...args) as { n: number };
    return Number(row.n ?? 0);
  }

  async reserve(opts: { jobId: Id; projectId: Id | null; kind?: CapKind; caps: BudgetCaps; provider?: string | null; model?: string | null; upToMicroUsd?: MicroUsd | null }): Promise<Reservation> {
    opts = { ...opts, projectId: opts.projectId ? this.projectScope(opts.projectId) : null };
    const kind: CapKind = opts.kind ?? "call";
    const jobUsed = this.count({ jobId: opts.jobId, kind });
    const projectUsed = opts.projectId ? this.count({ projectId: opts.projectId, kind }) : 0;
    const jobCap = kind === "retry" ? opts.caps.perJobRetries : opts.caps.perJobCalls;
    const projectCap = kind === "retry" ? opts.caps.perProjectRetries : opts.caps.perProjectCalls;
    const over = wouldExceed({ add: 1, jobUsed, projectUsed, jobCap, projectCap });
    if (over) throw budgetError(over, kind);
    const id = newId("reservation", this.clock);
    const createdAt = Math.floor(this.clock.now());
    this.db
      .prepare(
        `INSERT INTO reservations (id, job_id, project_id, estimate_micro_usd, settled_micro_usd, prediction_id, state, created_at, settled_at, units, kind, provider)
         VALUES (?, ?, ?, ?, NULL, NULL, 'held', ?, NULL, 1, ?, ?)`,
      )
      .run(id, opts.jobId, opts.projectId, Math.max(0, Math.round(opts.upToMicroUsd ?? 0)), createdAt, kind, opts.provider ?? null);
    return {
      id,
      jobId: opts.jobId,
      projectId: opts.projectId,
      units: 1,
      kind,
      provider: opts.provider ?? null,
      settledMicroUsd: null,
      predictionId: null,
      state: "held",
      createdAt,
      settledAt: null,
    };
  }

  async settle(id: Id, costMicroUsd: MicroUsd, predictionId: string): Promise<void> {
    const now = Math.floor(this.clock.now());
    this.db
      .prepare(
        `UPDATE reservations SET state = 'settled', settled_micro_usd = ?, prediction_id = ?, settled_at = ? WHERE id = ? AND state = 'held'`,
      )
      .run(costMicroUsd, predictionId, now, id);
  }

  async release(id: Id): Promise<void> {
    this.db.prepare(`UPDATE reservations SET state = 'released', settled_at = ? WHERE id = ? AND state = 'held'`).run(Math.floor(this.clock.now()), id);
  }

  async releaseHeldForJob(jobId: Id): Promise<number> {
    const now = Math.floor(this.clock.now());
    const r = this.db.prepare(`UPDATE reservations SET state = 'released', settled_at = ? WHERE job_id = ? AND state = 'held'`).run(now, jobId);
    return r.changes;
  }

  async listHeld(limit = 500): Promise<Reservation[]> {
    const rows = this.db.prepare(`SELECT * FROM reservations WHERE state = 'held' ORDER BY created_at ASC, id ASC LIMIT ?`).all(limit) as Row[];
    return rows.map(toRow);
  }

  async get(id: Id): Promise<Reservation | null> {
    const row = this.db.prepare(`SELECT * FROM reservations WHERE id = ?`).get(id) as Row | undefined;
    return row ? toRow(row) : null;
  }

  async clearProject(projectId: Id): Promise<void> {
    const now = Math.floor(this.clock.now());
    this.db
      .prepare(`UPDATE reservations SET state = 'released', settled_at = ? WHERE project_id = ? AND state IN ('held', 'settled')`)
      .run(now, projectId);
  }
}
