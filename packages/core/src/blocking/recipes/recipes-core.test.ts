import { describe, expect, it } from "vitest";
import { parsePlan, plannerSystem } from "../../planner/parse.js";
import { parseShotSpec, plannedChecks } from "../../harness/spec.js";
import { RECIPES, startingSceneForShot } from "./index.js";

describe("the planner and recipes", () => {
  it("is given the recipe list for a shot of one view and may return one per shot; an unknown id is dropped", () => {
    // Only for a shot of one view: one that is cut between angles is no single staged move.
    expect(plannerSystem(["static"], { limits: null, format: "talking-head" })).toContain("walk-and-talk (");
    expect(plannerSystem(["static"], { limits: null })).not.toContain("walk-and-talk (");
    const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "Two friends walk and talk", durationSec: 4, recipe: "Walk-And-Talk" }, { prompt: "x", durationSec: 4, recipe: "moonwalk" }] }));
    if ("error" in plan) throw new Error("unreadable");
    expect(plan.shots[0]!.recipe).toBe("walk-and-talk");
    expect(plan.shots[1]).not.toHaveProperty("recipe");
    expect(plannedChecks(plan.shots[0]!).recipe).toBe("walk-and-talk");
  });

  it("a shot that names a recipe starts from it, filled with its own people; one that does not starts as before", () => {
    const spec = parseShotSpec({ subjects: [{ label: "Mia", action: "" }, { label: "Sam", action: "" }], recipe: "walk-and-talk", durationSec: 5, aspect: "9:16", userText: "x", camera: { motion: "static" }, shotType: "medium" });
    expect(spec.recipe).toBe("walk-and-talk");
    const scene = startingSceneForShot(spec);
    expect(scene.subjects.map((s) => s.label)).toEqual(["Mia", "Sam"]);
    expect(scene.durationSec).toBe(5);
    expect(scene.aspect).toBe("9:16");
    expect(scene.notes).toBe(RECIPES.find((r) => r.id === "walk-and-talk")!.build({ who: ["a", "b"], castRefs: [], prop: "", k: 1, T: 5, aspect: "9:16" }).notes);
    const plain = parseShotSpec({ subjects: [{ label: "Mia", action: "" }], durationSec: 4, userText: "x", camera: { motion: "static" } });
    expect(startingSceneForShot(plain).notes).not.toContain("walk side by side");
  });
});
