import { afterEach, describe, expect, it } from "vitest";
import { LOCAL, ONLINE } from "./deployment.js";
import { formatCost, formatCredits, formatPrice, recordPriceUnit } from "./money.js";

describe("prices in credits", () => {
  afterEach(() => recordPriceUnit(LOCAL));

  it("writes credits at 100 to the dollar, readable at every size", () => {
    expect(formatCredits(0)).toBe("0 credits");
    expect(formatCredits(10_000)).toBe("1 credit");
    expect(formatCredits(40_000)).toBe("4 credits");
    expect(formatCredits(44_000)).toBe("4.4 credits");
    expect(formatCredits(500_000)).toBe("50 credits");
    expect(formatCredits(12_500_000)).toBe("1,250 credits");
    expect(formatCredits(6_000)).toBe("0.6 credits");
    expect(formatCredits(700)).toBe("0.07 credits");
    expect(formatCredits(7)).toBe("0.0007 credits");
    expect(formatCredits(-44_000)).toBe("−4.4 credits");
  });

  it("prices work in the running deployment's unit: dollars in the free app, credits online", () => {
    expect(formatPrice(44_000)).toBe("$0.04");
    expect(formatCost(44_000, "reported")).toBe("$0.04");
    recordPriceUnit(ONLINE);
    expect(formatPrice(44_000)).toBe("4.4 credits");
    expect(formatCost(0, "not_reported", 500_000)).toBe("50 credits est.");
    expect(LOCAL.prices).toBe("dollars");
    expect(ONLINE.prices).toBe("credits");
  });
});
