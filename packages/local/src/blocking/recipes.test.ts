import { beforeAll, describe, expect, it } from "vitest";
import { CAMERA_PRESETS, lintScene, motionQuality, parseSceneSpec, PRESET_RECIPE, RECIPES, recipeScene, recipeMenu, type RoomSize } from "@riff/core";
import { loadLayoutPacks } from "./packs.js";

/** The motion gate every recipe passes: the same bar the gait work holds (feet on 25% or fewer sliding frames, no big snap). */
const SLIDE_MAX = 0.25;
const SNAP_MAX = 50;

beforeAll(async () => { await loadLayoutPacks(); });

describe("shot recipes", () => {
  it("has the first set of 24, each with every field filled", () => {
    expect(RECIPES).toHaveLength(24);
    expect(new Set(RECIPES.map((r) => r.id)).size).toBe(24);
    for (const r of RECIPES) for (const field of [r.label, r.says, r.useFor, r.avoid, r.performance]) expect(field.trim(), r.id).not.toBe("");
    expect(recipeMenu().split("; ")).toHaveLength(24);
    // A style that takes no orbit, crane or shake is offered none, and still has the moves every style can make.
    const flat = recipeMenu(["static", "push-in", "pull-out", "pan-left", "pan-right", "tilt-up", "top-down"]);
    for (const id of ["circle-round", "object-orbit", "orbit-then-push", "come-down", "close-handheld"]) expect(flat, id).not.toContain(id);
    for (const id of ["locked-off", "lean-in", "over-shoulder", "fight-coverage", "fall"]) expect(flat, id).toContain(id);
  });

  const cases = RECIPES.flatMap((r) => (["small", "medium", "large"] as RoomSize[]).flatMap((room) => [...new Set([r.people[0], r.people[1]])].map((n) => ({ r, room, n }))));
  it.each(cases.map((c) => [`${c.r.id} · ${c.room} · ${c.n} people`, c] as const))("%s draws a valid scene with nothing to fix and natural motion", (_name, { r, room, n }) => {
    const scene = recipeScene(r.id, { who: Array.from({ length: n }, (_, i) => ["Mia", "Sam", "Ade"][i]!), room, prop: r.prop === "none" ? undefined : "mug", durationSec: 4 })!;
    const parsed = parseSceneSpec(scene);
    expect(parsed.ok ? [] : parsed.errors).toEqual([]);
    const fixes = lintScene(scene).filter((i) => i.level === "fix").map((i) => i.message);
    expect(fixes).toEqual([]);
    for (const q of motionQuality(scene)) {
      expect(q.slide, `${q.id} slide`).toBeLessThan(SLIDE_MAX);
      expect(q.snap, `${q.id} snap`).toBeLessThan(SNAP_MAX);
    }
  });

  it("maps every camera preset onto a recipe", () => {
    for (const p of CAMERA_PRESETS) expect(RECIPES.some((r) => r.id === PRESET_RECIPE[p.id]), p.id).toBe(true);
  });
});
