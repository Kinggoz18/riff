import { describe, expect, it } from "vitest";
import { parseThings, PLAN_TEMPLATES, planTemplate, productLine, propLine, sellsThing, templatesForMedia } from "./templates.js";
import { isAspectRatio } from "../types.js";

describe("plan templates", () => {
  it("offers the six starts from words, and four more from brought media, each with a valid ratio, a usual number of shots and an idea", () => {
    expect(templatesForMedia("none").map((t) => t.label)).toEqual(["UGC ad", "Influencer", "Explainer", "Music video", "Product demo", "Short story"]);
    expect(PLAN_TEMPLATES.map((t) => t.label)).toEqual(["UGC ad", "Influencer", "Explainer", "Music video", "Product demo", "Short story", "Bring a photo to life", "Turn photos into a film", "Cut my clips into a film", "Mix my clips and photos"]);
    for (const t of PLAN_TEMPLATES) {
      expect(isAspectRatio(t.aspect)).toBe(true);
      expect(t.shots).toBeGreaterThan(0);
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

describe("a thing a film was given a picture of", () => {
  it("is what an ad, a demo and a film of no known kind sell, and a prop in a story", () => {
    for (const row of PLAN_TEMPLATES) expect(sellsThing(row.id, null), row.id).toBe(!row.story);
    for (const format of ["ugc-ad", "influencer", "product-demo", "explainer"]) expect(sellsThing(format, null), format).toBe(true);
    for (const [format, genre] of [["short-story", null], ["short-story", "thriller"], [null, "action"], [null, "drama"], [undefined, "comedy"]] as const) expect(sellsThing(format, genre), `${format} ${genre}`).toBe(false);
    for (const [format, genre] of [["short-story", "commercial"], [null, "commercial"], [null, null], [undefined, undefined]] as const) expect(sellsThing(format, genre), `${format} ${genre}`).toBe(true);
  });
  it("is told as the thing it is in a story, and never as a hero", () => {
    const line = propLine("Umbrella", "a plain yellow umbrella with a dark wooden handle.");
    expect(line).toMatch(/^Prop: Umbrella \(a plain yellow umbrella with a dark wooden handle\)\. /); expect(line).toContain('list "Umbrella" in cast'); expect(line).not.toMatch(/sold|hero|product/i);
    expect(propLine("Umbrella", "")).toContain("never invent what kind of thing it is beyond its name");
  });
  it("is read from one reply for all of them, in their order", () => {
    expect(parseThings('Sure: {"things":[{"name":"yellow umbrella","look":" a plain  yellow umbrella "},{"look":""}]}', 3)).toEqual([{ name: "yellow umbrella", look: "a plain yellow umbrella" }, null, null]);
    expect(parseThings("no", 2)).toEqual([null, null]);
  });
});
