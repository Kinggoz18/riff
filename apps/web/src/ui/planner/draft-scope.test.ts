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
  it("the header follows the chosen scope", () => {
    const from = draftScopeShots(shots, "from", [], 4);
    expect(from).toHaveLength(3);
    expect(draftScopeLine("from", from, 7)).toEqual({ scope: "Scope: shot 5 onward · 3 shots", detail: "Starts at shot 5 and continues to the end." });
    expect(draftScopeLine("missing", draftScopeShots(shots, "missing", [], null), 7)).toEqual({ scope: "Scope: shots without a clip · 4 shots", detail: "Makes shots 2, 5, 6, 7, which have no clip yet. Shots with a clip keep it." });
    expect(draftScopeLine("selected", draftScopeShots(shots, "selected", ["s3"], null), 7)).toEqual({ scope: "Scope: 1 of 7 shots selected", detail: "Makes shot 3 only." });
    expect(draftScopeLine("all", shots, 7).scope).toBe("Scope: whole sequence · 7 shots");
  });
});
