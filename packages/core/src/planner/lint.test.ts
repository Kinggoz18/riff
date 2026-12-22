import { describe, expect, it } from "vitest";
import { fitPromptLength, lintCuts } from "./lint.js";
import { parsePlan, plannerSystem } from "./parse.js";
import { applyLook } from "../styles/packs.js";

const shot = (over: Record<string, unknown>) => ({ cut: "continue" as const, framing: "medium", cast: ["Naruto", "Sasuke"], cameraPreset: "static", ...over });

describe("lintCuts", () => {
  it("keeps a continue that holds the same framing, cast and camera", () => {
    expect(lintCuts([shot({ cut: "hard" }), shot({})]).map((row) => row.cut)).toEqual(["hard", "continue"]);
  });
  it("makes the first shot, a change of shot type, a change of cast and a change of camera move hard cuts", () => {
    expect(lintCuts([shot({})])[0]!.cut).toBe("hard");
    expect(lintCuts([shot({ cut: "hard" }), shot({ framing: "extreme-close-up" })])[1]!.cut).toBe("hard");
    expect(lintCuts([shot({ cut: "hard" }), shot({ cast: ["Sasuke"] })])[1]!.cut).toBe("hard");
    expect(lintCuts([shot({ cut: "hard", cameraPreset: "orbit-right" }), shot({ cameraPreset: "crane-up" })])[1]!.cut).toBe("hard");
  });
  it("never turns a hard cut into a continue", () => {
    expect(lintCuts([shot({ cut: "hard" }), shot({ cut: "hard" })]).map((row) => row.cut)).toEqual(["hard", "hard"]);
  });
});

describe("planner defaults", () => {
  it("a join the planner did not name is a hard cut", () => {
    const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "p", durationSec: 4 }, { prompt: "q", durationSec: 4, cut: "continue" }] }));
    if ("error" in plan) throw new Error("unreadable");
    expect(plan.shots.map((row) => row.cut)).toEqual(["hard", "continue"]);
  });
  it("an idea plan has no fixed length: it keeps the model's shot lengths, and is told not to fill time", () => {
    const rules = plannerSystem(["static"], { limits: { min: 2, max: 15 } });
    expect(rules).not.toMatch(/30 seconds|under 30|at most \d+ shots\./);
    expect(rules).toContain("makes each shot 2-15 seconds long");
    expect(rules).toContain("as many shots as the story needs and no more: never add a shot to fill time");
    // A track still sets the length of a plan that is cut to it.
    expect(plannerSystem(["static"], { limits: { min: 2, max: 15, targetSec: 90 } })).toContain("about 90 seconds");
  });
});

describe("prompt joins", () => {
  it("a base that ends a sentence is not given a second full stop", () => {
    const out = applyLook("Sasuke runs. Sequence lighting: cool.", "static", null);
    expect(out).not.toContain("..");
  });
});

describe("fitPromptLength", () => {
  it("keeps a short prompt, drops whole trailing sentences from a long one, and cuts one huge sentence at a word", () => {
    expect(fitPromptLength("Short one.", 50)).toBe("Short one.");
    expect(fitPromptLength("First beat. Second beat. Third beat that is long.", 26)).toBe("First beat. Second beat.");
    const cut = fitPromptLength("word ".repeat(100), 22);
    expect(cut.length).toBeLessThanOrEqual(22);
    expect(cut.endsWith("word")).toBe(true);
  });
});
