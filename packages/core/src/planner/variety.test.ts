import { describe, expect, it } from "vitest";
import { planTemplate } from "./templates.js";
import { drawPerson, seededRandom, varietyLine } from "./variety.js";

describe("variety", () => {
  it("draws the same things for the same seed", () => {
    expect(varietyLine({ format: "ugc-ad", seed: "job_1" })).toBe(varietyLine({ format: "ugc-ad", seed: "job_1" }));
    expect(drawPerson(seededRandom("a"))).toEqual(drawPerson(seededRandom("a")));
  });
  it("draws different names across seeds, never the old default", () => {
    const names = new Set(Array.from({ length: 60 }, (_, i) => varietyLine({ format: "ugc-ad", seed: `job_${i}` }).match(/creator is (\w+)/)![1]));
    expect(names.size).toBeGreaterThan(10);
    expect(names.has("Maya")).toBe(false);
  });
  it("covers every open format and skips the closed ones", () => {
    for (const format of ["ugc-ad", "influencer", "music-video", "short-story"]) expect(varietyLine({ format, seed: "x" })).toContain("Drawn for this");
    for (const format of ["explainer", "product-demo", null]) expect(varietyLine({ format, seed: "x" })).toBe("");
  });
  it("does not draw a person when a presenter exists", () => {
    const line = varietyLine({ format: "influencer", seed: "x", hasPresenter: true });
    expect(line).not.toContain("the influencer is");
    expect(line).toContain("routine:");
  });
  it("a brief that tells a story gets no second one: only a name and a look for a person it leaves unnamed", () => {
    const line = varietyLine({ format: "short-story", seed: "x", brief: "An old fisherman teaches a heron to wait with him." });
    expect(line).not.toMatch(/premise|place:|Drawn for this/);
    expect(line).toMatch(/^If the brief gives its main person no name or look, and they are a person, use this one: \w+, (?:woman|man), [^.]+\. Give them another age when the brief's own word for them suggests one \(a daughter, a student\)\. Otherwise leave this out\.$/);
    // Their clothes are the story's to choose.
    expect(line).not.toMatch(/sweater|jacket|hoodie|shirt|turtleneck|top|crewneck/);
    expect(varietyLine({ format: "short-story", seed: "x", brief: "An old fisherman teaches a heron to wait with him.", hasPresenter: true })).toBe("");
  });
  it("a theme, or the format's own example sent as it stands, leaves the film open and is drawn for", () => {
    for (const brief of ["a sad robot", planTemplate("short-story")!.idea]) expect(varietyLine({ format: "short-story", seed: "x", brief }), brief).toContain("premise:");
    for (const format of ["explainer", "product-demo", null]) expect(varietyLine({ format, seed: "x", brief: "How bread is made, from the field to the loaf." })).toBe("");
  });
  it("tells the planner to keep what the brief states", () => {
    expect(varietyLine({ format: "short-story", seed: "x" })).toContain("follow the brief");
  });
});
