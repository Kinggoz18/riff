import type { CostSource, MicroUsd } from "./types.js";

export const MICRO = 1_000_000;

/** Credits are pegged to dollars: 100 credits are $1, so one credit is 10,000 micro-dollars. */
export const MICRO_USD_PER_CREDIT = 10_000;

/** Micro-dollars as credits, to two decimals, for answers that show prices in credits. */
export function microUsdToCredits(micros: MicroUsd): number {
  return Math.round((micros / MICRO_USD_PER_CREDIT) * 100) / 100;
}

/** Credits as whole micro-dollars. */
export function creditsToMicroUsd(credits: number): MicroUsd {
  return Math.round(credits * MICRO_USD_PER_CREDIT);
}

/** Converts a provider USD amount (number or decimal string) to whole micro-dollars, rounding half up. */
export function usdToMicros(usd: number | string): MicroUsd {
  const n = typeof usd === "string" ? Number(usd) : usd;
  if (!Number.isFinite(n) || n < 0) throw new RangeError(`Not a valid amount: ${String(usd)}`);
  return Math.round(n * MICRO);
}

/**
 * Display form used everywhere in the UI (always in the mono font): "$0.24", "$0.003", "$12.40".
 * Two decimals, or up to four significant decimals when the amount is under one cent so tiny costs never show as $0.00.
 */
export function formatUsd(micros: MicroUsd): string {
  const usd = micros / MICRO;
  if (micros === 0) return "$0.00";
  if (usd < 0.01) return `$${usd.toPrecision(2).replace(/0+$/, "")}`;
  return `$${usd.toFixed(2)}`;
}

/** After a job. Never used before spend. A cost not reported yet ("settling") shows its estimate, like one never reported. */
export function formatCost(costMicroUsd: MicroUsd, source: CostSource, estimateMicroUsd: MicroUsd | null = null): string {
  if (source !== "reported") return estimateMicroUsd !== null && estimateMicroUsd > 0 ? `${formatUsd(estimateMicroUsd)} est.` : "Not reported";
  return formatUsd(costMicroUsd);
}
