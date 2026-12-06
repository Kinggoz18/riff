import { describe, expect, it } from "vitest";
import { qaReshootLine, qaWhyLine } from "./why.js";

describe("qa why line", () => {
  it("names the axis that missed the floor", () => {
    expect(qaWhyLine({ identity: 62, style: 80, floor: 70 })).toBe("Identity 62, under 70.");
    expect(qaWhyLine({ identity: 80, style: 62, floor: 70 })).toBe("Style 62, under 70.");
    expect(qaWhyLine({ identity: 69, style: 69, floor: 70 })).toBe("Identity 69, under 70.");
  });

  it("counts takes from one plus the reshoot cap", () => {
    expect(qaReshootLine({ take: 2, maxReshoots: 2 })).toBe("Reshooting · take 2 of 3.");
  });

  it("names motion when it is the only axis under the floor", () => {
    expect(qaWhyLine({ identity: 86, style: 80, motion: 40, floor: 70 })).toBe("Motion 40, under 70.");
    expect(qaWhyLine({ identity: 60, style: 80, motion: 40, floor: 70 })).toBe("Identity 60, under 70.");
  });
});

