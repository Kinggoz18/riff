import { iso } from "../clock.js";
import { invalidInput } from "../errors.js";
import { usdToMicros } from "../money.js";
import type { BilledCost, BilledLine, CostEvidence, IsoTime, MicroUsd, UsageEntry } from "../types.js";

/**
 * What a recorded call counts for in every total (header, Activity, History, Create's "Spent so far"): the cost the provider
 * reported, or the listed-rate estimate until it does or when it never will. `estimated` says the figure is the estimate.
 */
export function settledAmount(row: Pick<UsageEntry, "costSource" | "costMicroUsd" | "estimateMicroUsd">): { microUsd: MicroUsd; estimated: boolean } {
  if (row.costSource === "reported") return { microUsd: row.costMicroUsd, estimated: false };
  if (row.estimateMicroUsd !== null && row.estimateMicroUsd > 0) return { microUsd: row.estimateMicroUsd, estimated: true };
  return { microUsd: 0, estimated: false };
}

/**
 * What the person paid for a call: its settled amount (`settledAmount`) less what a free generation paid for it. `free` is
 * true when a free generation paid any of it, so a screen can say so instead of showing a price.
 */
export function paidAmount(row: Pick<UsageEntry, "costSource" | "costMicroUsd" | "estimateMicroUsd" | "freeMicroUsd">): { microUsd: MicroUsd; estimated: boolean; free: boolean } {
  const settled = settledAmount(row);
  const free = Math.min(settled.microUsd, Math.max(0, row.freeMicroUsd ?? 0));
  const microUsd = settled.microUsd - free;
  return { microUsd, estimated: settled.estimated && microUsd > 0, free: free > 0 };
}

/** The look-ups of a settling cost, counted from when it was recorded: quickly while a provider's bill usually appears. */
export const SETTLE_CHECKS_MS: readonly number[] = [5_000, 15_000, 30_000, 60_000, 120_000, 240_000, 480_000, 900_000];
/** After the quick look-ups, the bill is looked up once every this long. */
export const SETTLE_EVERY_MS = 15 * 60_000;
/** A cost still not reported this long after it was recorded keeps its estimate for good. */
export const SETTLE_FOR_MS = 24 * 60 * 60_000;

/**
 * When to look up a settling cost next, given when it was recorded and the time now; null once a day has passed, when the
 * estimate stands. The last look-up falls exactly a day after the call, so a bill that appears late in the day still counts.
 */
export function nextSettleCheck(recordedAt: IsoTime, now: number): IsoTime | null {
  const start = Date.parse(recordedAt);
  if (!Number.isFinite(start)) return null;
  const age = now - start;
  if (age >= SETTLE_FOR_MS) return null;
  const offset = SETTLE_CHECKS_MS.find((ms) => ms > age) ?? (Math.floor(age / SETTLE_EVERY_MS) + 1) * SETTLE_EVERY_MS;
  return iso(start + Math.min(offset, SETTLE_FOR_MS));
}

/**
 * What one look-up found for a settling cost, or the cost Riff worked out itself where a provider sends no bill
 * (`computedCharge`): "reported" with its lines as the actual cost, "not_reported" with the lines of the estimate that
 * stands. A meter applies it only to an entry that is still settling.
 */
export type SettleOutcome =
  | { costSource: "reported"; costMicroUsd: MicroUsd; billing: CostEvidence | null }
  | { costSource: "settling"; nextAt: IsoTime }
  | { costSource: "not_reported"; billing?: CostEvidence | null };

/** Shared checks so every UsageMeter settles the same way. */
export function assertSettle(outcome: SettleOutcome): void {
  if (outcome.costSource === "reported" && (!Number.isInteger(outcome.costMicroUsd) || outcome.costMicroUsd < 0)) {
    throw invalidInput("The cost must be a whole number of micro-dollars.", "Round the cost before recording it.");
  }
  if (outcome.costSource === "settling" && !Number.isFinite(Date.parse(outcome.nextAt))) {
    throw invalidInput("The next look-up time is not valid.", "Use an ISO time.");
  }
}

/** A bill made of these lines: what each says, and their totals added up. */
export function billedCost(source: string, lines: BilledLine[]): BilledCost {
  return { costMicroUsd: lines.reduce((sum, line) => sum + line.totalMicroUsd, 0), evidence: { source, lines } };
}

/** A bill line from dollar amounts as a provider sends them. Null when the total is not a usable amount. */
export function billedLine(raw: { unit?: unknown; quantity?: unknown; unitPriceUsd?: unknown; subtotalUsd?: unknown; discountUsd?: unknown; totalUsd: unknown }): BilledLine | null {
  const money = (value: unknown): MicroUsd | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? usdToMicros(value) : null);
  const count = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null);
  const totalMicroUsd = money(raw.totalUsd);
  if (totalMicroUsd === null) return null;
  const subtotalMicroUsd = money(raw.subtotalUsd) ?? totalMicroUsd;
  return {
    unit: typeof raw.unit === "string" && raw.unit ? raw.unit : null,
    quantity: count(raw.quantity),
    unitPriceUsd: count(raw.unitPriceUsd),
    subtotalMicroUsd,
    discountMicroUsd: money(raw.discountUsd) ?? Math.max(0, subtotalMicroUsd - totalMicroUsd),
    totalMicroUsd,
  };
}
