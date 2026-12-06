import { iso, systemClock, type Clock } from "../clock.js";
import { newId } from "../ids.js";
import { compareKeys, pageSorted } from "../page.js";
import type { Id, IsoTime, MicroUsd, Page, PageRequest, UsageEntry } from "../types.js";
import { assertUsage, type NewUsageEntry, type UsageMeter } from "../usage-meter.js";
import { assertSettle, nextSettleCheck, settledAmount, type SettleOutcome } from "../usage/settle.js";

type Filter = { since?: IsoTime; until?: IsoTime; jobId?: Id };
const desc = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);
const copy = (e: UsageEntry): UsageEntry => ({ ...e, billing: e.billing ? { ...e.billing, lines: e.billing.lines.map((line) => ({ ...line })) } : null });

/** In-memory UsageMeter for tests. */
export class MemoryUsageMeter implements UsageMeter {
  private entries: UsageEntry[] = [];
  /** When each settling entry is next looked up, by id. */
  private due = new Map<Id, IsoTime>();
  constructor(private readonly clock: Clock = systemClock) {}

  async record(entry: NewUsageEntry): Promise<UsageEntry> {
    assertUsage(entry);
    const existing = this.entries.find((e) => e.userId === entry.userId && e.entryKey === entry.entryKey);
    if (existing) return copy(existing);
    const stored: UsageEntry = { ...entry, billing: null, id: newId("usage", this.clock), at: iso(this.clock.now()) };
    this.entries.push(stored);
    if (stored.costSource === "settling") this.due.set(stored.id, nextSettleCheck(stored.at, Date.parse(stored.at)) ?? stored.at);
    return copy(stored);
  }

  async list(userId: Id, filter: Filter = {}, page?: PageRequest): Promise<Page<UsageEntry>> {
    const rows = this.matching(userId, filter).sort((a, b) => desc([a.at, a.id], [b.at, b.id]));
    return pageSorted(rows, page, (e) => [e.at, e.id], desc);
  }

  async total(userId: Id, filter: Filter = {}): Promise<MicroUsd> {
    return this.matching(userId, filter).reduce((s, e) => s + settledAmount(e).microUsd, 0);
  }

  async dueToSettle(now: IsoTime, limit: number): Promise<UsageEntry[]> {
    return this.entries
      .filter((e) => e.costSource === "settling" && (this.due.get(e.id) ?? "") <= now)
      .sort((a, b) => compareKeys([this.due.get(a.id) ?? "", a.id], [this.due.get(b.id) ?? "", b.id]))
      .slice(0, Math.max(0, limit))
      .map(copy);
  }

  async settle(id: Id, outcome: SettleOutcome): Promise<UsageEntry | null> {
    assertSettle(outcome);
    const row = this.entries.find((e) => e.id === id);
    if (!row) return null;
    if (row.costSource !== "settling") return copy(row);
    if (outcome.costSource === "settling") this.due.set(id, outcome.nextAt);
    else {
      this.due.delete(id);
      row.costSource = outcome.costSource;
      if (outcome.costSource === "reported") {
        row.costMicroUsd = outcome.costMicroUsd;
        row.billing = outcome.billing ? copy({ ...row, billing: outcome.billing }).billing : null;
      }
    }
    return copy(row);
  }

  private matching(userId: Id, f: Filter): UsageEntry[] {
    return this.entries.filter((e) => e.userId === userId && (f.since === undefined || e.at >= f.since) && (f.until === undefined || e.at < f.until) && (f.jobId === undefined || e.jobId === f.jobId)).map(copy);
  }
}
