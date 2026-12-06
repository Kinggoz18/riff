import { describe, expect, it } from "vitest";
import { cutTrims, groupRuns, joinScenes, type GroupableShot } from "./multi-shot.js";
import { recipeScene } from "./recipes/index.js";
import { parseSceneSpec } from "./spec.js";

const shot = (id: string, recipe: string, over: Partial<GroupableShot> = {}, seconds = 4): GroupableShot => ({ id, durationSec: seconds, scene: recipeScene(recipe, { who: ["Mia", "Sam"], durationSec: seconds })!, place: "quay", cut: "hard", ...over });
const limits = { maxSeconds: 15, maxShots: 32 };

describe("several shots in one clip", () => {
  it("groups consecutive blocked shots of the same people in one place, inside the model's limits", () => {
    expect(groupRuns([shot("a", "over-shoulder"), shot("b", "two-shot-push"), shot("c", "over-shoulder")], limits)).toEqual([["a", "b", "c"]]);
    // A new place, a continue join, an unblocked shot or the clip's length each end the run.
    expect(groupRuns([shot("a", "over-shoulder"), shot("b", "two-shot-push", { place: "street" })], limits)).toEqual([]);
    expect(groupRuns([shot("a", "over-shoulder"), shot("b", "two-shot-push", { cut: "continue" })], limits)).toEqual([]);
    expect(groupRuns([shot("a", "over-shoulder"), shot("b", "two-shot-push", { scene: undefined })], limits)).toEqual([]);
    expect(groupRuns([shot("a", "over-shoulder", {}, 8), shot("b", "two-shot-push", {}, 8)], limits)).toEqual([]);
    expect(groupRuns([shot("a", "over-shoulder"), shot("b", "two-shot-push"), shot("c", "over-shoulder")], { maxSeconds: 15, maxShots: 2 })).toEqual([["a", "b"]]);
  });

  it("joins the scenes with a cut at each boundary, and splits back at the planned times", () => {
    const a = recipeScene("over-shoulder", { who: ["Mia", "Sam"], durationSec: 4 })!;
    const b = recipeScene("two-shot-push", { who: ["Mia", "Sam"], durationSec: 5 })!;
    const { scene, cuts } = joinScenes([a, b]);
    expect(scene.durationSec).toBe(9);
    expect(cuts).toEqual([4]);
    expect(scene.subjects.map((s) => s.label)).toEqual(["Mia", "Sam"]);
    const parsed = parseSceneSpec(scene);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    expect(cutTrims([4, 5])).toEqual([{ inMs: 0, outMs: 4000 }, { inMs: 4000, outMs: 9000 }]);
  });
});
