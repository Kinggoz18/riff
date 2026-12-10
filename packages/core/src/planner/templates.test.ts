import { describe, expect, it } from "vitest";
import { PLAN_TEMPLATES, planTemplate, productLine, templatesForMedia } from "./templates.js";
import { PLANNER_MAX_SHOTS } from "./parse.js";
import { isAspectRatio } from "../types.js";

describe("plan templates", () => {
  it("offers the six starts from words, and four more from brought media, each with a valid ratio and a shot count the planner allows", () => {
    expect(templatesForMedia("none").map((t) => t.label)).toEqual(["UGC ad", "Influencer", "Explainer", "Music video", "Product demo", "Short story"]);
    expect(PLAN_TEMPLATES.map((t) => t.label)).toEqual(["UGC ad", "Influencer", "Explainer", "Music video", "Product demo", "Short story", "Bring a photo to life", "Turn photos into a film", "Cut my clips into a film", "Mix my clips and photos"]);
    for (const t of PLAN_TEMPLATES) {
      expect(isAspectRatio(t.aspect)).toBe(true);
      expect(t.shots).toBeLessThanOrEqual(PLANNER_MAX_SHOTS);
      expect(t.idea.length).toBeGreaterThan(40);
    }
    expect(PLAN_TEMPLATES.find((t) => t.music)?.id).toBe("music-video");
  });
  it("looks one up by id", () => {
    expect(planTemplate("explainer")?.aspect).toBe("16:9");
    expect(planTemplate("nope")).toBeNull();
  });
  it("a product nobody could describe is never guessed at, and the Library name is offered", () => {
    const line = productLine("The product", "", "phione");
    expect(line).toContain("could not be described");
    expect(line).toContain('Its Library name is "phione".');
    expect(line).toContain("Never invent what kind of thing it is");
    expect(line).toContain("a shot about something else does not show it and does not list it");
    expect(productLine("the blue phone", "a blue phone")).toContain("Other objects may appear, but the product is always the hero.");
  });

  it("no format shows captions unless the person turns them on", () => {
    for (const template of PLAN_TEMPLATES) expect(template.captions, template.id).toBe(false);
  });
});
