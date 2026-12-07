import type { Deployment } from "./deployment.js";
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

/**
 * Credits as screens write them: "1,250 credits" from 10 up, "4.4 credits" below that, "0.06 credits" under one, and
 * "1 credit" for exactly one. A tiny amount keeps one significant figure so it never reads as nothing.
 */
export function formatCredits(micros: MicroUsd): string {
  const credits = micros / MICRO_USD_PER_CREDIT;
  const size = Math.abs(credits);
  const trim = (text: string) => text.replace(/\.0+$/, "").replace(/(\.\d*?)0+$/, "$1");
  const shown = size === 0 ? "0"
    : size >= 10 ? Math.round(size).toLocaleString("en-US")
    : size >= 1 ? trim(size.toFixed(1))
    : size >= 0.01 ? trim(size.toFixed(2))
    : trim(size.toPrecision(1));
  return `${credits < 0 ? "−" : ""}${shown} ${shown === "1" ? "credit" : "credits"}`;
}

// The running deployment's price unit, for the many screens and lines that price work. Set once at start by the runtime and
// the web app (`recordPriceUnit`); shared across the server's route bundles like the provider names.
const UNIT = Symbol.for("riff.priceUnit");
const shared = globalThis as typeof globalThis & { [UNIT]?: { prices: Deployment["prices"] } };
const running: Pick<Deployment, "prices"> = (shared[UNIT] ??= { prices: "dollars" });

/** Records how this process prices work, from its deployment record. */
export function recordPriceUnit(deployment: Pick<Deployment, "prices">): void {
  running.prices = deployment.prices;
}

/** A job's price in the running deployment's unit (`deployment.prices`): "$0.04" in the free app, "4 credits" online. */
export function formatPrice(micros: MicroUsd): string {
  return running.prices === "credits" ? formatCredits(micros) : formatUsd(micros);
}

/** After a job. Never used before spend. A cost not reported yet ("settling") shows its estimate, like one never reported. */
export function formatCost(costMicroUsd: MicroUsd, source: CostSource, estimateMicroUsd: MicroUsd | null = null): string {
  if (source !== "reported") return estimateMicroUsd !== null && estimateMicroUsd > 0 ? `${formatPrice(estimateMicroUsd)} est.` : "Not reported";
  return formatPrice(costMicroUsd);
}
