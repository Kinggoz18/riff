import { describe, expect, it } from "vitest";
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
  it("tells the planner to keep what the brief states", () => {
    expect(varietyLine({ format: "short-story", seed: "x" })).toContain("follow the brief");
  });
});
