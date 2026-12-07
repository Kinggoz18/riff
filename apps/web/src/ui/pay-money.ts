import type { PayCurrency } from "@riff/core";

/** Money a person pays, in their own currency: "$5", "$4.25", "CA$7.13", "₦15,000". Whole amounts without cents, as the website writes them. */
export function money(minor: number, currency: PayCurrency): string {
  const whole = minor % 100 === 0;
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: currency.toUpperCase(),
    currencyDisplay: currency === "cad" ? "symbol" : "narrowSymbol",
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(minor / 100);
}
