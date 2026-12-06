import { describe, expect, it } from "vitest";
import { buildRecastPrompt, recastModeLine } from "./prompt.js";

describe("recast prompt", () => {
  it("names the mode and the cast", () => {
    expect(recastModeLine("transfer", null)).toBe("Replace only mapped subjects from their stills.");
    expect(recastModeLine("swap", "outfit")).toMatch(/mapped outfits/);
    expect(recastModeLine("restyle", null)).toMatch(/style only/i);
    const text = buildRecastPrompt("A figure turns.", ["a paper boat skipper"], recastModeLine("transfer", null));
    expect(text).toContain("A figure turns.");
    expect(text).toContain("a paper boat skipper");
    expect(text).toContain("Replace only mapped subjects from their stills.");
    expect(text).toContain("Match guide action, timing, camera and blocking.");
  });
});
