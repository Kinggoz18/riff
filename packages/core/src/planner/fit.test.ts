import { describe, expect, it } from "vitest";
import { fitPrompt } from "./fit.js";

const scene = [
  "**STYLE:** Bold shadows. Sharp linework. Cyan and cobalt. Orange impact light. Dense particles. Water splashes. Keep it natural.",
  "**ACTION:** A lunges at B. They collide over the water.",
  "**CONTINUITY:** Continue from the last frame. Keep the costumes. Keep the geography. Keep the lighting. Keep the eyelines. Do not teleport anyone.",
  "**NEGATIVE:** " + Array.from({ length: 40 }, (_, i) => `flaw number ${i}`).join(", ") + ".",
  "Ends with: Both are locked in contact.",
  "People in frame are limited to Kai and Ren (at most two people).",
].join("\n");

describe("fitPrompt", () => {
  it("leaves a prompt that fits alone", () => {
    expect(fitPrompt("A short shot.", 500)).toBe("A short shot.");
  });

  it("shortens to fit and keeps the opening line, the ending and the cast line", () => {
    const out = fitPrompt(scene, 600);
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out.startsWith("**STYLE:** Bold shadows.")).toBe(true);
    expect(out).toContain("Ends with: Both are locked in contact.");
    expect(out).toContain("People in frame are limited to Kai and Ren");
  });

  it("fits any layout, including plain text with no labels", () => {
    const plain = Array.from({ length: 80 }, (_, i) => `Sentence ${i} of a long paragraph.`).join(" ");
    const out = fitPrompt(plain, 300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.startsWith("Sentence 0")).toBe(true);
  });

  it("cuts style, continuity and avoid lines before it touches the action", () => {
    const action = "**ACTION:** Naruto sprints across the river. A long white wake follows each step. Sasuke leaps in from the left.";
    const out = fitPrompt([ "Opening line.", action, scene.split("\n")[0]!, scene.split("\n")[2]!, scene.split("\n")[3]!, "Ends with: They cross." ].join("\n"), 260);
    expect(out.length).toBeLessThanOrEqual(260);
    expect(out).toContain(action);
    expect(out).toContain("Ends with: They cross.");
    expect(out).not.toContain("flaw number 39");
  });

  it("keeps the Motion line", () => {
    const out = fitPrompt(["Opening.", scene.split("\n")[3]!, "Motion: He sprints left to right, wake behind each step.", "Ends with: They cross."].join("\n"), 200);
    expect(out).toContain("Motion: He sprints left to right");
  });
});

import { fitDurationToModel } from "./fit.js";

describe("fitDurationToModel", () => {
  it("raises a short shot to the model's floor and caps a long one", () => {
    expect(fitDurationToModel(2, { min: 4, max: 15, durations: [] })).toBe(4);
    expect(fitDurationToModel(20, { min: 4, max: 15, durations: [] })).toBe(15);
    expect(fitDurationToModel(6, { min: 4, max: 15, durations: [] })).toBe(6);
  });

  it("moves onto a listed length and leaves a wanted length alone when nothing is listed", () => {
    expect(fitDurationToModel(5, { min: null, max: null, durations: [4, 6, 8] })).toBe(6);
    expect(fitDurationToModel(9, { min: null, max: null, durations: [4, 6, 8] })).toBe(8);
    expect(fitDurationToModel(3, { min: null, max: null, durations: [] })).toBe(3);
  });
});
