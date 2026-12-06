import { describe, expect, it } from "vitest";
import { avatarStepIssue, nextAvatarStep, parseAvatarStep, previousAvatarStep, writeAvatarQuery } from "./avatar-steps";

describe("avatar steps", () => {
  it("writes create deep links and walks the rail", () => {
    expect(parseAvatarStep(null)).toBe("photo");
    expect(parseAvatarStep("features")).toBe("features");
    expect(writeAvatarQuery({ new: true })).toBe("/library?filter=cast&new=1");
    expect(writeAvatarQuery({ new: true, step: "style" })).toBe("/library?filter=cast&new=1&step=style");
    expect(writeAvatarQuery({ id: "avt_1" })).toBe("/library?filter=cast&id=avt_1");
    expect(nextAvatarStep("photo")).toBe("style");
    expect(nextAvatarStep("review")).toBeNull();
    expect(previousAvatarStep("photo")).toBeNull();
    expect(previousAvatarStep("body")).toBe("style");
  });

  it("blocks Next on the current slide only", () => {
    const empty = { name: "", photoAssetId: null, stylePackId: null, traits: {} };
    expect(avatarStepIssue("photo", empty)).toMatch(/name/i);
    expect(avatarStepIssue("photo", { ...empty, name: "Ada" })).toMatch(/photo/i);
    expect(avatarStepIssue("style", { ...empty, name: "Ada", photoAssetId: "ast_1" })).toBeNull();
    expect(avatarStepIssue("body", { ...empty, name: "Ada", photoAssetId: "ast_1", stylePackId: "cel" })).toMatch(/gender/i);
    expect(avatarStepIssue("features", { ...empty, name: "Ada", photoAssetId: "ast_1", stylePackId: "cel", traits: { gender: "woman" } })).toBeNull();
  });
});
