import { describe, expect, it } from "vitest";
import { includedCreditLine } from "./plan-credit";

// The eighth day of the first month, at ten in the morning UTC.
const ENDS = new Date(Date.UTC(2027, 0, 8, 10)).toISOString();

describe("the plan credit line", () => {
  it("says how much of the balance is this month's plan credit and the day it ends", () => {
    const line = includedCreditLine(7_500_000, "Pro", ENDS) ?? "";
    expect(line).toMatch(/^Includes 750 Pro credits, used first, until \d+ January\.$/);
    expect(/until (\d+)/.exec(line)?.[1]).toBe("8");
  });

  it("leaves the day out rather than print an empty one when there is no end date", () => {
    expect(includedCreditLine(7_500_000, "Pro", null)).toBe("Includes 750 Pro credits, used first.");
  });

  it("says nothing when no plan credit is left", () => {
    expect(includedCreditLine(0, "Pro", ENDS)).toBeNull();
  });
});
