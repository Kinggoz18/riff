import { describe, expect, it } from "vitest";
import { money } from "./pay-money";
import { lowestMonth } from "./plan-price";

describe("plan prices", () => {
  it("gives the lowest month in the person's own currency, as the plan cards write it", () => {
    expect(lowestMonth({ prices: { month: 1999, year: 20390 }, currency: "usd" })).toBe(1699);
    expect(money(1699, "usd")).toBe("$16.99");
    // Naira months are whole naira.
    expect(lowestMonth({ prices: { month: 2690000, year: 27440000 }, currency: "ngn" })).toBe(2286700);
    expect(money(2286700, "ngn")).toBe("₦22,867");
    expect(money(699, "cad")).toBe("CA$6.99");
  });

  it("has no price for a plan with nothing to pay", () => {
    expect(lowestMonth({ prices: null, currency: "usd" })).toBeNull();
  });
});
