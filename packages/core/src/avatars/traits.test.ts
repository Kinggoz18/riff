import { describe, expect, it } from "vitest";
import { avatarCreateIssue, formatTraitPhrases, sanitizeTraits, setTrait, visibleTraitCategories, visibleTraitOptions } from "./traits.js";

describe("avatar traits", () => {
  it("hides hair color when the head is bald and drops the stale color", () => {
    const bald = sanitizeTraits({ gender: "woman", hair: "bald", hairColor: "blonde" });
    expect(bald.hairColor).toBeUndefined();
    expect(visibleTraitCategories(bald).some((row) => row.id === "hairColor")).toBe(false);
    expect(formatTraitPhrases(bald)).toContain("bald head");
    expect(formatTraitPhrases(bald)).not.toContain("blonde");
  });

  it("hides muscular build and grey hair for a young adult", () => {
    const young = { gender: "man", age: "young-adult", build: "muscular", hair: "short-wavy", hairColor: "grey" };
    const clean = sanitizeTraits(young);
    expect(clean.build).toBeUndefined();
    expect(clean.hairColor).toBeUndefined();
    expect(visibleTraitOptions("build", { age: "young-adult" }).map((row) => row.id)).not.toContain("muscular");
    expect(visibleTraitOptions("hairColor", { age: "adult", hair: "short-wavy" }).map((row) => row.id)).toContain("grey");
  });

  it("clears long-limbed when height is short", () => {
    const next = setTrait({ height: "short", proportions: "long-limbed" }, "height", "short");
    expect(next.proportions).toBeUndefined();
    expect(visibleTraitOptions("proportions", { height: "short" }).map((row) => row.id)).not.toContain("long-limbed");
  });

  it("create needs a name, photo, style, and gender", () => {
    expect(avatarCreateIssue({ name: "", photoAssetId: "ast_1", stylePackId: "cel", traits: {} })).toMatch(/name/i);
    expect(avatarCreateIssue({ name: "Ada", photoAssetId: null, stylePackId: "cel", traits: { gender: "woman" } })).toMatch(/photo/i);
    expect(avatarCreateIssue({ name: "Ada", photoAssetId: "ast_1", stylePackId: null, traits: { gender: "woman" } })).toBeNull();
    expect(avatarCreateIssue({ name: "Ada", photoAssetId: "ast_1", stylePackId: "cel", traits: {} })).toMatch(/gender/i);
    expect(avatarCreateIssue({ name: "Ada", photoAssetId: "ast_1", stylePackId: "cel", traits: { gender: "woman" } })).toBeNull();
  });

  it("keeps age on the body slide so build and hair color can hide", () => {
    expect(visibleTraitCategories({}, "body").map((row) => row.id)).toEqual(["gender", "age", "build", "height", "proportions"]);
    expect(visibleTraitCategories({}, "features").map((row) => row.id)).toEqual(["skin", "hair", "hairColor", "eyes", "head"]);
  });
});
