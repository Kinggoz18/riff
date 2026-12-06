import { describe, expect, it } from "vitest";
import { framingFaults, frameEveryone } from "./framing.js";
import { lintScene } from "./lint.js";
import { recipeScene, RECIPES } from "./recipes/index.js";
import { castInWords, continuesScene, namesInWords, sceneRequestText } from "./request.js";
import type { SceneSpec, Vec3 } from "./spec.js";

/** Two people facing each other, with the camera moved to `distance` metres from the point between them. */
function twoPeople(distance: number, from: Vec3 = [0, 1.4, 1]): SceneSpec {
  const base = recipeScene("two-shot-push", { who: ["Sam", "Rex"], durationSec: 4 })!;
  const target: Vec3 = [0, 1, 0];
  const len = Math.hypot(...from);
  const pos = from.map((v, i) => target[i]! + (v / len) * distance) as Vec3;
  return { ...base, camera: { lens: 35, ease: "linear", keys: [{ t: 0, pos, target }] } };
}

describe("a layout's camera keeps everyone in the picture", () => {
  it("a camera a metre from two people is a fault: one stand-in fills the frame and the other is lost", () => {
    const close = twoPeople(0.9, [0.9, 0.3, 0.6]);
    const faults = framingFaults(close);
    expect(faults.length).toBeGreaterThan(0);
    expect(faults[0]!.message).toMatch(/fills the frame.*Pull the camera back/);
    expect(lintScene(close).some((issue) => issue.level === "fix" && /fills the frame/.test(issue.message))).toBe(true);
  });
  it("is pulled straight back, for free, until both are held, and no further", () => {
    const close = twoPeople(0.9, [0.9, 0.3, 0.6]);
    const fixed = frameEveryone(close);
    expect(framingFaults(fixed)).toEqual([]);
    const dist = (spec: SceneSpec) => Math.hypot(...spec.camera.keys[0]!.pos.map((v, i) => v - (spec.camera.keys[0]!.target as Vec3)[i]!));
    expect(dist(fixed)).toBeGreaterThan(dist(close));
    expect(dist(fixed)).toBeLessThanOrEqual(dist(close) * 4);
    // Asked again, nothing moves.
    expect(frameEveryone(fixed)).toBe(fixed);
  });
  it("a camera that already holds everyone is left alone, and so is one person filling the frame", () => {
    const wide = twoPeople(6);
    expect(framingFaults(wide)).toEqual([]);
    expect(frameEveryone(wide)).toBe(wide);
    const alone = recipeScene("close-handheld", { who: ["Sam"], durationSec: 4 })!;
    expect(framingFaults(alone)).toEqual([]);
  });
  it("every staged shot passes: a near shoulder with the other in view, and a pan between people, are framings", () => {
    for (const recipe of RECIPES) {
      const scene = recipeScene(recipe.id, { who: ["Sam", "Rex", "Ada"].slice(0, recipe.people[1]), durationSec: 5 });
      if (scene) expect(framingFaults(scene), recipe.id).toEqual([]);
    }
  });
});

describe("a layout is drafted from the shot's own people and place", () => {
  it("names the words give to people", () => {
    expect(namesInWords("Sam shoves Rex in a supermarket aisle and Rex falls.")).toEqual(["Rex", "Sam"]);
    expect(namesInWords("A woman walks down a corridor. The door opens.")).toEqual([]);
  });
  it("the listed cast is used when the words use it, and dropped when the words name other people", () => {
    expect(castInWords("Kemi hugs Dayo in the corridor.", ["Kemi", "Dayo", "Bola"])).toEqual(["Kemi", "Dayo"]);
    expect(castInWords("Sam shoves Rex in a supermarket aisle.", ["Kemi", "Dayo"])).toEqual([]);
    // Words that name nobody keep the cast they were given.
    expect(castInWords("Two coworkers walk and talk down a corridor.", ["Kemi", "Dayo"])).toEqual(["Kemi", "Dayo"]);
    const request = sceneRequestText({ prompt: "Sam shoves Rex in a supermarket aisle.", aspect: "16:9", durationSec: 4, castNames: ["Kemi", "Dayo"] });
    expect(request).not.toMatch(/Kemi|Dayo/);
    expect(request).toMatch(/The people and the place are the ones the shot's words name/);
    expect(sceneRequestText({ prompt: "Kemi hugs Dayo.", aspect: "16:9", durationSec: 4, castNames: ["Kemi", "Dayo"] })).toMatch(/People or things in it: Kemi, Dayo\./);
  });
  it("a shot takes the last scene's layout only when it carries on in it", () => {
    const before = ["Kemi", "Dayo"];
    expect(continuesScene("Sam shoves Rex in a supermarket aisle.", before, "cut")).toBe(false);
    expect(continuesScene("Kemi turns to the door.", before, "cut")).toBe(true);
    expect(continuesScene("They keep walking.", before, "cut")).toBe(true);
    // A shot that starts from the last frame is the same scene whatever it says.
    expect(continuesScene("Sam shoves Rex.", before, "continue")).toBe(true);
    expect(continuesScene("Sam shoves Rex.", [], "cut")).toBe(true);
  });
});
