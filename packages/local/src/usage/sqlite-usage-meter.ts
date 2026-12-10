import {
  assertSettle,
  assertUsage,
  decodeCursor,
  encodeCursor,
  iso,
  newId,
  nextSettleCheck,
  pageLimit,
  systemClock,
  type Clock,
  type CostEvidence,
  type Id,
  type IsoTime,
  type MicroUsd,
  type NewUsageEntry,
  type Page,
  type PageRequest,
  type SettleOutcome,
  type UsageEntry,
  type UsageMeter,
} from "@riff/core";
import type { AppDatabase } from "../db/database.js";

type Filter = { since?: IsoTime; until?: IsoTime; jobId?: Id };

interface UsageRow {
  id: string;
  user_id: string;
  entry_key: string;
  job_id: string | null;
  kind: string;
  model: string;
  units: number;
  unit: string;
  cost_micro_usd: number;
  cost_source: string;
  estimate_micro_usd: number | null;
  provider: string | null;
  provider_job_id: string | null;
  billing_json: string | null;
  at: string;
}

function readBilling(raw: string | null): CostEvidence | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as CostEvidence;
    return parsed && typeof parsed.source === "string" && Array.isArray(parsed.lines) ? parsed : null;
  } catch {
    return null;
  }
}

const toEntry = (r: UsageRow): UsageEntry => ({
  userId: r.user_id,
  entryKey: r.entry_key,
  jobId: r.job_id,
  kind: r.kind as UsageEntry["kind"],
  model: r.model,
  units: r.units,
  unit: r.unit as UsageEntry["unit"],
  costMicroUsd: r.cost_micro_usd,
  costSource: r.cost_source as UsageEntry["costSource"],
  estimateMicroUsd: r.estimate_micro_usd,
  provider: r.provider === "fal" || r.provider === "replicate" ? r.provider : null,
  providerJobId: r.provider_job_id,
  billing: readBilling(r.billing_json),
  id: r.id,
  at: r.at,
});

/** The one rule for totals (`settledAmount`), in SQL: the reported cost, else a positive estimate, else nothing. */
const SETTLED_SQL = "CASE WHEN cost_source = 'reported' THEN cost_micro_usd WHEN estimate_micro_usd > 0 THEN estimate_micro_usd ELSE 0 END";

/** SQLite UsageMeter. Repeated entry keys for one user store a single row. */
export class SqliteUsageMeter implements UsageMeter {
  constructor(
    private readonly db: AppDatabase,
    private readonly clock: Clock = systemClock,
  ) {}

  async record(entry: NewUsageEntry): Promise<UsageEntry> {
    assertUsage(entry);
    const existing = this.db
      .prepare("SELECT * FROM usage_entries WHERE user_id = ? AND entry_key = ?")
      .get(entry.userId, entry.entryKey) as UsageRow | undefined;
    if (existing) return toEntry(existing);
    const stored: UsageEntry = { ...entry, billing: null, id: newId("usage", this.clock), at: iso(this.clock.now()) };
    const settleAt = stored.costSource === "settling" ? nextSettleCheck(stored.at, Date.parse(stored.at)) ?? stored.at : null;
    this.db
      .prepare(
        `INSERT INTO usage_entries (id, user_id, entry_key, job_id, kind, model, units, unit, cost_micro_usd, cost_source, estimate_micro_usd, provider, provider_job_id, settle_at, at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stored.id,
        stored.userId,
        stored.entryKey,
        stored.jobId,
        stored.kind,
        stored.model,
        stored.units,
        stored.unit,
        stored.costMicroUsd,
        stored.costSource,
        stored.estimateMicroUsd,
        stored.provider,
        stored.providerJobId,
        settleAt,
        stored.at,
      );
    return stored;
  }

  async list(userId: Id, filter: Filter = {}, page?: PageRequest): Promise<Page<UsageEntry>> {
    const { where, params } = this.clause(userId, filter);
    const limit = pageLimit(page);
    const after = decodeCursor(page?.cursor);
    const args: Array<string | number> = [...params];
    let sql = `SELECT * FROM usage_entries WHERE ${where}`;
    if (after !== null) {
      sql += " AND (at < ? OR (at = ? AND id < ?))";
      args.push(String(after[0]), String(after[0]), String(after[1]));
    }
    // One extra row tells us whether another page follows.
    const rows = (this.db.prepare(`${sql} ORDER BY at DESC, id DESC LIMIT ?`).all(...args, limit + 1) as UsageRow[]).map(toEntry);
    const items = rows.slice(0, limit);
    const last = items[items.length - 1];
    return { items, nextCursor: rows.length > limit && last ? encodeCursor([last.at, last.id]) : null };
  }

  async total(userId: Id, filter: Filter = {}): Promise<MicroUsd> {
    const { where, params } = this.clause(userId, filter);
    const row = this.db.prepare(`SELECT COALESCE(SUM(${SETTLED_SQL}), 0) AS total FROM usage_entries WHERE ${where}`).get(...params) as { total: number };
    return row.total;
  }

  async dueToSettle(now: IsoTime, limit: number): Promise<UsageEntry[]> {
    const rows = this.db
      .prepare("SELECT * FROM usage_entries WHERE cost_source = 'settling' AND settle_at <= ? ORDER BY settle_at, id LIMIT ?")
      .all(now, Math.max(0, Math.floor(limit))) as UsageRow[];
    return rows.map(toEntry);
  }

  async settle(id: Id, outcome: SettleOutcome): Promise<UsageEntry | null> {
    assertSettle(outcome);
    // The state check is part of each update, so a look-up that lands after another one finished changes nothing.
    if (outcome.costSource === "settling") {
      this.db.prepare("UPDATE usage_entries SET settle_at = ? WHERE id = ? AND cost_source = 'settling'").run(outcome.nextAt, id);
    } else if (outcome.costSource === "reported") {
      this.db
        .prepare("UPDATE usage_entries SET cost_source = 'reported', cost_micro_usd = ?, billing_json = ?, settle_at = NULL WHERE id = ? AND cost_source = 'settling'")
        .run(outcome.costMicroUsd, outcome.billing ? JSON.stringify(outcome.billing) : null, id);
    } else {
      this.db
        .prepare("UPDATE usage_entries SET cost_source = 'not_reported', billing_json = COALESCE(?, billing_json), settle_at = NULL WHERE id = ? AND cost_source = 'settling'")
        .run(outcome.billing ? JSON.stringify(outcome.billing) : null, id);
    }
    const row = this.db.prepare("SELECT * FROM usage_entries WHERE id = ?").get(id) as UsageRow | undefined;
    return row ? toEntry(row) : null;
  }

  private clause(userId: Id, f: Filter): { where: string; params: string[] } {
    const parts = ["user_id = ?"];
    const params: string[] = [userId];
    if (f.since !== undefined) { parts.push("at >= ?"); params.push(f.since); }
    if (f.until !== undefined) { parts.push("at < ?"); params.push(f.until); }
    if (f.jobId !== undefined) { parts.push("job_id = ?"); params.push(f.jobId); }
    return { where: parts.join(" AND "), params };
  }
}
