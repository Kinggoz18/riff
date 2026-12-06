import { describe, expect, it } from "vitest";
import { fitDuration, mergeScriptPlan, mergeTextPlan, scriptPlanPrompt, textPlanPrompt } from "./script-plan.js";
import { readScript } from "./script.js";
import type { PlannedShot } from "./parse.js";

const SCRIPT = "Scene 1 (0:00–0:03)\nA gull lands on a rail.\nCAMERA: static wide.\nScene 2 (0:03–0:09)\nThe gull takes off over grey water.\nEND: Only sky is left.";
const scenes = (() => { const read = readScript(SCRIPT); if (read.kind !== "script") throw new Error("not a script"); return read.scenes; })();
const reply = (over: Partial<PlannedShot> = {}): PlannedShot => ({ prompt: "A seagull, rewritten by the model", durationSec: 8, cameraPreset: "push-in", mood: "quiet", lighting: "overcast", cut: "continue", references: [], ...over });

describe("script planning", () => {
  it("script mode only asks for missing fields", () => {
    const prompt = scriptPlanPrompt(scenes, ["Format: Lifestyle."]);
    expect(prompt).toContain("Return exactly 2 shots in the same order");
    expect(prompt).toContain('set each prompt to just the scene number');
    expect(prompt).toContain('"text":"A gull lands on a rail.\\nCAMERA: static wide."');
    expect(prompt).toContain('"durationSec":3');
    expect(prompt).toContain('"camera":"static wide."');
    expect(prompt).toContain('"endState":"Only sky is left."');
    expect(prompt).toContain("Format: Lifestyle.");
    expect(scriptPlanPrompt(scenes, [], undefined, true)).toContain("Previous output was unreadable.");
  });

  it("a changed prompt in the reply is ignored", () => {
    const merged = mergeScriptPlan(scenes, [reply(), reply({ cut: "hard", endState: "The model's ending." })], null);
    expect(merged.shots.map((shot) => shot.prompt)).toEqual([scenes[0]!.text, scenes[1]!.text]);
    expect(merged.shots[0]).toMatchObject({ durationSec: 3, cameraPreset: "push-in", mood: "quiet", lighting: "overcast" });
    expect(merged.shots[1]).toMatchObject({ durationSec: 6, endState: "Only sky is left.", cut: "hard" });
  });

  it("keeps the model's motion and blocking for each scene", () => {
    const merged = mergeScriptPlan(scenes, [reply({ motion: "The gull drops onto the rail, wings folding.", blocking: "Low, left of frame." }), reply()], null);
    expect(merged.shots[0]).toMatchObject({ motion: "The gull drops onto the rail, wings folding.", blocking: "Low, left of frame." });
    expect(merged.shots[1]!.motion).toBeUndefined();
    expect(scriptPlanPrompt(scenes, [])).toContain("Always set motion");
  });

  it("a missing reply still gives one shot per scene", () => {
    const merged = mergeScriptPlan(scenes, [], null);
    expect(merged.shots).toHaveLength(2);
    // With no answer, separate scenes are hard cuts: nothing says the camera carries on from the last frame.
    expect(merged.shots[0]).toMatchObject({ prompt: scenes[0]!.text, durationSec: 3, cameraPreset: null, cut: "hard" });
  });

  it("a length the scene does not give is made at one the model takes", () => {
    const untimed = [{ ...scenes[0]!, durationSec: null }, { ...scenes[1]!, durationSec: null }];
    const merged = mergeScriptPlan(untimed, [reply({ durationSec: 7 }), reply({ durationSec: 3 })], { min: null, max: null, durations: [5, 10] });
    expect(merged.shots.map((shot) => shot.durationSec)).toEqual([10, 5]);
    expect(merged.notes).toEqual([null, null]);
  });

  it("durations clamp to model limits with a note", () => {
    const merged = mergeScriptPlan(scenes, [reply(), reply()], { min: 4, max: 10, durations: [] });
    expect(merged.shots.map((shot) => shot.durationSec)).toEqual([4, 6]);
    expect(merged.notes).toEqual(["Script asks 3 s. This model makes 4 s or more. Set to 4 s so it can be made. Carry on, or change the scene yourself.", null]);
    expect(fitDuration(12, { min: 4, max: 10, durations: [] })).toEqual({ durationSec: 10, note: "Script asks 12 s. This model makes up to 10 s. Set to 10 s so it can be made. Carry on, or change the scene yourself." });
    expect(fitDuration(5, { min: 4, max: 8, durations: [4, 6, 8] })).toEqual({ durationSec: 6, note: "Script asks 5 s. This model makes 4, 6 or 8 s. Set to 6 s so it can be made. Carry on, or change the scene yourself." });
    expect(fitDuration(5, null)).toEqual({ durationSec: 5, note: null });
  });

  it("a script longer than the limit keeps the first twenty scenes", () => {
    const long = Array.from({ length: 23 }, (_, i) => `${i + 1}. Beat ${i + 1}.`).join("\n");
    const read = readScript(long);
    if (read.kind !== "script") throw new Error("not a script");
    const merged = mergeScriptPlan(read.scenes, [], null);
    expect(merged.shots).toHaveLength(20);
    expect(merged.truncated).toBe(true);
  });

  describe("long text with no markers", () => {
    const blocks = ["Dawn on the harbour.", "A fisher unties a boat.", "The boat leaves.", "Gulls follow it.", "Fog closes in."];
    const at = (paragraph: number | undefined, over: Partial<PlannedShot> = {}): PlannedShot => ({ prompt: "1", durationSec: 6, cameraPreset: "push-in", mood: "quiet", lighting: "", cut: "continue", references: [], ...(paragraph ? { paragraph } : {}), ...over });
    it("the model returns starts only, and each shot keeps its paragraphs word for word", () => {
      const prompt = textPlanPrompt(blocks, []);
      expect(prompt).toContain("split into 5 numbered paragraphs");
      expect(prompt).toContain("[2] A fisher unties a boat.");
      expect(prompt).toContain("Do not copy any text.");
      const merged = mergeTextPlan(blocks, [at(1), at(3, { cut: "hard" })]);
      expect(merged.shots.map((shot) => shot.prompt)).toEqual(["Dawn on the harbour.\n\nA fisher unties a boat.", "The boat leaves.\n\nGulls follow it.\n\nFog closes in."]);
      expect(merged.shots[1]).toMatchObject({ cut: "hard", durationSec: 6 });
      expect(merged.evenSplit).toBe(false);
      expect(textPlanPrompt(blocks, [])).toContain("Also set visual for each shot");
      const filmed = mergeTextPlan(blocks, [at(1, { visual: "A fisher in a yellow coat unties a small boat at a grey harbour at dawn." }), at(3)]);
      expect(filmed.shots[0]!.prompt).toBe("A fisher in a yellow coat unties a small boat at a grey harbour at dawn.\nDawn on the harbour.\n\nA fisher unties a boat.");
      expect(filmed.shots[1]!.prompt).toBe("The boat leaves.\n\nGulls follow it.\n\nFog closes in.");
    });
    it("an unusable reply groups the paragraphs evenly and loses none", () => {
      for (const reply of [[], [at(undefined)], [at(2), at(3)], [at(1), at(1)], [at(1), at(9)]]) {
        const merged = mergeTextPlan(blocks, reply);
        expect(merged.evenSplit).toBe(true);
        expect(merged.shots.map((shot) => shot.prompt).join("\n\n")).toBe(blocks.join("\n\n"));
      }
    });
    it("more than twenty paragraphs are grouped into twenty shots", () => {
      const many = Array.from({ length: 33 }, (_, i) => `P${i + 1}`);
      const merged = mergeTextPlan(many, []);
      expect(merged.shots).toHaveLength(20);
      expect(merged.shots.map((shot) => shot.prompt).join("\n\n")).toBe(many.join("\n\n"));
    });
  });
});
