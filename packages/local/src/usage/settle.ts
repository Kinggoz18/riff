import {
  iso,
  nextSettleCheck,
  toRiffError,
  type BilledCost,
  type IsoTime,
  type Json,
  type ProviderClient,
  type ProviderKind,
  type UsageEntry,
  type UsageMeter,
} from "@riff/core";
import { notifySpent } from "./events.js";

/** How many settling costs one sweep looks up; the rest wait for the next sweep. */
export const SETTLE_SWEEP_LIMIT = 200;
/** A look-up reads the bill from this long before the earliest call, so a long call billed when it started still counts. */
const SINCE_MARGIN_MS = 6 * 60 * 60_000;

export type SettleSweep = {
  usage: UsageMeter;
  /**
   * A client that may read this provider's bill (built with its billing key), or null when there is none. A provider whose
   * client cannot read a bill (no `billedCosts`) never reports a cost after the call, so its estimates stand at once.
   */
  billingClient: (provider: ProviderKind) => ProviderClient | null;
  now: () => number;
  log?: (entry: { action: string; detail: Json }) => void;
  limit?: number;
  signal?: AbortSignal;
};

/**
 * Looks up the bill for every settling cost that is due, in one call per provider (the client batches its own ids), and
 * stores what it finds: the actual cost with its bill, or the next look-up, or, a day after the call or when the bill can
 * never be read, the estimate for good. A failed look-up only moves the next one. Returns how many costs changed for good.
 */
export async function settleDue(opts: SettleSweep): Promise<{ looked: number; reported: number; ended: number }> {
  const now = opts.now();
  const due = await opts.usage.dueToSettle(iso(now), opts.limit ?? SETTLE_SWEEP_LIMIT);
  const byProvider = new Map<string, UsageEntry[]>();
  for (const row of due) byProvider.set(row.provider ?? "", [...(byProvider.get(row.provider ?? "") ?? []), row]);
  let reported = 0;
  let ended = 0;
  for (const [provider, rows] of byProvider) {
    const client = provider ? opts.billingClient(provider) : null;
    const readable = Boolean(client?.billedCosts);
    let billed: Record<string, BilledCost> = {};
    const ids = rows.map((row) => row.providerJobId).filter((id): id is string => Boolean(id));
    if (client?.billedCosts && ids.length) {
      try {
        billed = await client.billedCosts(ids, { since: earliest(rows, now) }, opts.signal);
      } catch (e) {
        const error = toRiffError(e);
        opts.log?.({ action: "settle-lookup-failed", detail: { provider, calls: ids.length, code: error.code, message: error.message } });
      }
    }
    for (const row of rows) {
      const found = row.providerJobId ? billed[row.providerJobId] : undefined;
      if (found) {
        await opts.usage.settle(row.id, { costSource: "reported", costMicroUsd: found.costMicroUsd, billing: found.evidence });
        reported += 1;
        continue;
      }
      const next = readable && row.providerJobId ? nextSettleCheck(row.at, now) : null;
      if (next) await opts.usage.settle(row.id, { costSource: "settling", nextAt: next });
      else {
        await opts.usage.settle(row.id, { costSource: "not_reported" });
        ended += 1;
      }
    }
  }
  // Totals count the actual cost once it is in (and the estimate stays where it was), so open screens refetch them.
  if (reported) notifySpent();
  return { looked: due.length, reported, ended };
}

function earliest(rows: UsageEntry[], now: number): IsoTime {
  const first = Math.min(now, ...rows.map((row) => Date.parse(row.at)).filter(Number.isFinite));
  return iso(first - SINCE_MARGIN_MS);
}
