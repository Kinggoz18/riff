import { describe, expect, it } from "vitest";
import { defaultPart, partProblem } from "./edit-part";

const luma = { minSec: null, maxSec: 30, model: "Modify Video" };

describe("the part of a clip an edit works on", () => {
  it("starts on the part kept on the timeline, cut to the longest clip the model takes", () => {
    expect(defaultPart({ trimInMs: 0, trimOutMs: null, durationMs: 20_000 }, luma)).toEqual({ startMs: 0, endMs: 20_000 });
    expect(defaultPart({ trimInMs: 5_000, trimOutMs: 70_000, durationMs: 80_000 }, luma)).toEqual({ startMs: 5_000, endMs: 35_000 });
    // A model that states no limit takes the whole kept part.
    expect(defaultPart({ trimInMs: 0, trimOutMs: null, durationMs: 80_000 }, { minSec: null, maxSec: null, model: "Lipsync 2" })).toEqual({ startMs: 0, endMs: 80_000 });
  });

  it("says before anything is sent when the part is one the model cannot take", () => {
    expect(partProblem({ startMs: 0, endMs: 30_000 }, 80_000, luma)).toBeNull();
    expect(partProblem({ startMs: 0, endMs: 45_000 }, 80_000, luma)).toBe("Modify Video takes up to 30 s at a time. This part is 45 s.");
    expect(partProblem({ startMs: 0, endMs: 800 }, 80_000, luma)).toBe("Choose at least 1 second.");
    expect(partProblem({ startMs: 0, endMs: 800 }, 80_000, luma, 0.5)).toBeNull();
    expect(partProblem({ startMs: 0, endMs: 2_000 }, 80_000, { minSec: 3, maxSec: 10, model: "Kling" })).toBe("Kling needs at least 3 s. This part is 2 s.");
    expect(partProblem({ startMs: 9_000, endMs: 4_000 }, 80_000, luma)).toBe("Choose a part inside the clip.");
  });
});
