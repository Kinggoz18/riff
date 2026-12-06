import { describe, expect, it } from "vitest";
import { avatarBakePrompt, avatarLookText, avatarPrompt, expandAvatar, packViewJobs, prefixLook, prefixLooks, AVATAR_SHEET_LABEL, type ImageRefPlan } from "./prompt.js";
import type { Avatar } from "../types.js";

const views: Avatar["views"] = [
  { id: "v0", label: "Front", assetId: "front", position: 0 },
  { id: "v2", label: "Side", assetId: "side", position: 2 },
  { id: "v1", label: "Three-quarter", assetId: "tq", position: 1 },
  { id: "v3", label: "Back", assetId: "back", position: 3 },
];

const hero: Pick<Avatar, "look" | "locked" | "views" | "stylePackId" | "traits"> = {
  look: "a paper boat skipper in a yellow slicker",
  stylePackId: "cel",
  traits: { gender: "man", build: "athletic" },
  locked: true,
  views,
};

describe("avatar prompts", () => {
  it("bakes a sheet prompt from style and traits", () => {
    const prompt = avatarBakePrompt(hero);
    expect(prompt).toContain("head-and-shoulders close-up");
    expect(prompt).toContain("full-body standing");
    expect(prompt).toContain("layout of the layout reference");
    expect(prompt).toContain("clean ink lines, flat color, cel look");
    expect(prompt).toContain("man");
    expect(prompt).toContain("athletic build");
    expect(avatarLookText(hero)).toBe("Cel. man. athletic build");
    expect(avatarPrompt(hero, AVATAR_SHEET_LABEL)).toBe(prompt);
  });

  it("legacy look text is prefixed only by the helper", () => {
    expect(prefixLook(hero.look, "walks the gutter")).toBe(
      "a paper boat skipper in a yellow slicker. walks the gutter",
    );
    expect(avatarPrompt(hero, "Front")).toBe("Cel. man. athletic build. front view, neutral expression, plain background");
    expect(prefixLooks([hero.look], "walks the gutter")).toBe(
      "a paper boat skipper in a yellow slicker. walks the gutter",
    );
  });

  it("expansion order is front first and skips source photos", () => {
    const plans: ImageRefPlan[] = expandAvatar(hero, 1, 4);
    expect(plans.map((p) => p.assetId)).toEqual(["front", "tq", "side", "back"]);
    expect(expandAvatar(hero, 0.8, 1).map((p) => p.assetId)).toEqual(["front"]);
    expect(
      expandAvatar(
        { locked: true, views: [{ id: "p", label: "Photo 1", assetId: "selfie", position: 0 }, { id: "s", label: AVATAR_SHEET_LABEL, assetId: "sheet", position: 1 }] },
        1,
        4,
      ).map((p) => p.assetId),
    ).toEqual(["sheet"]);
  });

  it("unlocked expansion is the cover only", () => {
    const plans = expandAvatar({ ...hero, locked: false }, 1, 4);
    expect(plans).toEqual([{ assetId: "front", label: "Front", strength: 1 }]);
    expect(packViewJobs(["Front", "Three-quarter", "Side", "Back"], 4)).toEqual([["Front", "Three-quarter", "Side", "Back"]]);
    expect(packViewJobs(["Front", "Three-quarter", "Side", "Back"], 1)).toHaveLength(4);
  });
});
