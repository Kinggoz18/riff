import { describe, expect, it } from "vitest";
import type { Estimate } from "@riff/core";
import { pricedPart } from "./price-line";

const line = (label: string, microUsd: number | null) => ({ label, model: "m", calls: 1, units: 1, unit: "run" as const, microUsd });

describe("one unpriced line does not hide the estimate", () => {
  it("sums what has a price and names what has none", () => {
    const mixed: Estimate = { oneTake: null, upTo: null, lines: [line("Picture", 40_000), line("Draft", 200_000), line("Checks", null), line("Tags", null)] };
    expect(pricedPart(mixed)).toEqual({ microUsd: 240_000, unpriced: ["checks", "tags"] });
  });
  it("is nothing when every line is priced, when none is, or when the estimate could not be worked out", () => {
    expect(pricedPart({ oneTake: 240_000, upTo: 240_000, lines: [line("Picture", 40_000), line("Draft", 200_000)] })).toBeNull();
    expect(pricedPart({ oneTake: null, upTo: null, lines: [line("Plan", null)] })).toBeNull();
    expect(pricedPart({ oneTake: null, upTo: null, lines: [line("Draft", 200_000), line("Checks", null)], unknownReasons: ["Input length unknown"] })).toBeNull();
  });
});
