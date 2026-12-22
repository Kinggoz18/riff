import { describe, expect, it } from "vitest";
import { defaultDraftScope, draftScopeLine, draftScopeShots } from "./draft-scope";

const shots = [0, 1, 2, 3, 4, 5, 6].map((index) => ({ id: `s${index + 1}`, index, latestGenerationId: [1, 4, 5, 6].includes(index) ? null : `gen${index}` }));

describe("Draft clips makes the shots it says it makes", () => {
  it("offers exactly the shots without a clip, and starts there when only some have one", () => {
    expect(draftScopeShots(shots, "missing", [], null).map((shot) => shot.id)).toEqual(["s2", "s5", "s6", "s7"]);
    expect(defaultDraftScope(shots)).toBe("missing");
    expect(defaultDraftScope(shots.map((shot) => ({ ...shot, latestGenerationId: null })))).toBe("all");
    expect(defaultDraftScope(shots.map((shot) => ({ ...shot, latestGenerationId: "g" })))).toBe("all");
  });
  it("shots picked together are what the next run makes, whatever already has a clip", () => {
    expect(defaultDraftScope(shots, 3)).toBe("selected");
    expect(defaultDraftScope(shots.map((shot) => ({ ...shot, latestGenerationId: null })), 2)).toBe("selected");
    // One shot is always selected on screen, so on its own it is not a choice.
    expect(defaultDraftScope(shots, 1)).toBe("missing");
  });
  it("says a long pick in one short line", () => {
    const many = Array.from({ length: 32 }, (_, index) => ({ id: `s${index + 1}`, index, latestGenerationId: null }));
    const pick = (numbers: number[]) => draftScopeShots(many, "selected", numbers.map((n) => `s${n}`), null);
    expect(draftScopeLine("selected", pick([1, 2, 3, 4, 5, 6, 7]), 32)).toEqual({ scope: "Scope: 7 of 32 shots selected", detail: "Makes shots 1 to 7 only." });
    expect(draftScopeLine("selected", pick([4, 5, 9, 12, 13, 14]), 32).detail).toBe("Makes shots 4, 5, 9 and 12 to 14 only.");
  });
  it("the header follows the chosen scope", () => {
    const from = draftScopeShots(shots, "from", [], 4);
    expect(from).toHaveLength(3);
    expect(draftScopeLine("from", from, 7)).toEqual({ scope: "Scope: shot 5 onward · 3 shots", detail: "Starts at shot 5 and continues to the end." });
    expect(draftScopeLine("missing", draftScopeShots(shots, "missing", [], null), 7)).toEqual({ scope: "Scope: shots without a clip · 4 shots", detail: "Makes shots 2 and 5 to 7, which have no clip yet. Shots with a clip keep it." });
    expect(draftScopeLine("selected", draftScopeShots(shots, "selected", ["s3"], null), 7)).toEqual({ scope: "Scope: 1 of 7 shots selected", detail: "Makes shot 3 only." });
    expect(draftScopeLine("all", shots, 7).scope).toBe("Scope: whole sequence · 7 shots");
  });
});
