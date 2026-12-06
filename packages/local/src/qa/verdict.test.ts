import { describe, expect, it } from "vitest";
import { verdictScores } from "./verdict.js";
import { takePromptCap } from "../jobs/prompt-cap.js";

describe("verdicts carry the take's scores", () => {
  it("copies identity, style, motion, realism and one 0/1 per adherence field", () => {
    const scores = verdictScores({
      saved: { identity: 88, style: 71, motion: 64 },
      scored: { identity: 88, style: 71, motion: 64, adherence: { shotType: true, cast: false, camera: null, endState: true, rules: true }, realism: 55 } as never,
    });
    expect(scores).toEqual({ identity: 88, style: 71, motion: 64, "adherence.shotType": 1, "adherence.cast": 0, "adherence.camera": null, "adherence.endState": 1, "adherence.rules": 1, realism: 55 });
  });
  it("is empty when the take was never scored", () => {
    expect(verdictScores({ saved: null, scored: null })).toEqual({});
  });
});

describe("reshoot field edits use the take's real prompt cap", () => {
  it("allows a Planner shot more than a Create clip", () => {
    expect(takePromptCap({ shotId: "sht_1" })).toBeGreaterThan(takePromptCap({ shotId: null }));
    expect(takePromptCap({})).toBe(takePromptCap({ shotId: null }));
  });
  it("uses the limit of the model the take was made with, when the take saved it", () => {
    expect(takePromptCap({ shotId: "sht_1" }, { promptCap: 2000 })).toBe(2000);
    expect(takePromptCap({ shotId: null }, { promptCap: 8000 })).toBe(8000);
    expect(takePromptCap({ shotId: "sht_1" }, { promptCap: "x" })).toBe(takePromptCap({ shotId: "sht_1" }));
    expect(takePromptCap({ shotId: null }, null)).toBe(takePromptCap({ shotId: null }));
  });
});
