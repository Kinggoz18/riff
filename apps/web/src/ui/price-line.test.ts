import { describe, expect, it } from "vitest";
import type { Estimate } from "@riff/core";
import { freeGenerationWords, pricedPart } from "./price-line";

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

describe("a take on a free generation", () => {
  it("says it uses one, with how many are left, in place of the picture's price", () => {
    const still: Estimate = { oneTake: 40_000, upTo: 40_000, lines: [line("Still", 40_000)] };
    expect(freeGenerationWords(still, 4, true).text).toBe("Uses 1 free generation · 4 left");
    expect(freeGenerationWords(still, 1, false).title).toBe("You have 1 free generation left.");
  });
  it("still prices the job's other calls, and never a later step", () => {
    const checked: Estimate = { oneTake: 52_000, upTo: 252_000, lines: [line("Still", 40_000), line("Choosing", 12_000), { ...line("HD", 200_000), later: true as const }] };
    expect(freeGenerationWords(checked, 3, true).text).toBe("Uses 1 free generation + ~$0.01");
    expect(freeGenerationWords(checked, 3, false).text).toBe("Uses 1 free generation + about $0.01");
  });
});
