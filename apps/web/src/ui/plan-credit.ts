/** One credit is a hundredth of a dollar of model spend. */
export const credits = (microUsd: number) => Math.floor(microUsd / 10_000).toLocaleString("en-US");

/** A date as the Plan page writes it, day then month name, in UTC like the billing dates themselves; empty without one. */
export function day(iso: string | null): string {
  return iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" }) : "";
}

/**
 * The line under the balance about this month's plan credit: how much of the balance it is, that it is spent first and, when
 * there is one, the day it ends. Null when there is none to speak of.
 */
export function includedCreditLine(leftMicroUsd: number, planName: string, endsAt: string | null): string | null {
  if (leftMicroUsd <= 0) return null;
  const until = endsAt ? `, until ${day(endsAt)}` : "";
  return `Includes ${credits(leftMicroUsd)} ${planName} credits, used first${until}.`;
}
