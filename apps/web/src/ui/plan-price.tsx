import type { PayCurrency, PlanOffer } from "@riff/core";
import { money } from "./pay-money";

/**
 * How a plan's price is written, everywhere it appears: in the person's own currency, from the plan record's prices for
 * that currency. The Plan screen and the plan suggestions both use it, so a price never reads two ways. Paying for months
 * up front is a choice on the Plan screen only and never appears here.
 */

/** A yearly price's month, in whole naira where kobo would only clutter it (₦22,867, not ₦22,866.67); cents elsewhere. */
export const monthly = (minor: number, currency: PayCurrency) => (currency === "ngn" ? Math.round(minor / 100) * 100 : Math.round(minor));

/** The least a plan costs a month (paid yearly), or null for a plan with nothing to pay. */
export function lowestMonth(plan: Pick<PlanOffer, "prices" | "currency">): number | null {
  if (!plan.prices) return null;
  return Math.min(plan.prices.month, monthly(plan.prices.year / 12, plan.currency));
}

/** "from ₦22,867 a month": the plan's lowest monthly price in the person's currency. Nothing for a free plan. */
export function PlanFrom({ plan }: { plan: Pick<PlanOffer, "prices" | "currency"> }) {
  const least = lowestMonth(plan);
  if (least === null) return null;
  return <span className="whitespace-nowrap">from <span className="font-mono">{money(least, plan.currency)}</span> a month</span>;
}
