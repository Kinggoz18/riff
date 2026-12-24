import { describe, expect, it } from "vitest";
import { fitDuration, mergeScriptPlan, mergeTextPlan, scriptPlanPrompt, textPlanPrompt } from "./script-plan.js";
import { readScript } from "./script.js";
import type { PlannedShot } from "./parse.js";

const SCRIPT = "Scene 1 (0:00–0:03)\nA gull lands on a rail.\nCAMERA: static wide.\nScene 2 (0:03–0:09)\nThe gull takes off over grey water.\nEND: Only sky is left.";
const scenes = (() => { const read = readScript(SCRIPT); if (read.kind !== "script") throw new Error("not a script"); return read.scenes; })();
const reply = (over: Partial<PlannedShot> = {}): PlannedShot => ({ prompt: "A seagull, rewritten by the model", durationSec: 8, cameraPreset: "push-in", mood: "quiet", lighting: "overcast", cut: "continue", references: [], ...over });

describe("script planning", () => {
  it("gives each scene in numbered parts with what the writer fixed, and asks for no copy of it", () => {
    const prompt = scriptPlanPrompt(scenes, ["Format: Lifestyle."]);
    expect(prompt).toContain("THE SCRIPT, 2 scenes, each in numbered parts");
    expect(prompt).toContain("Never copy the words: the app puts them in.");
    expect(prompt).toContain("Scene 1 (3 seconds in all, which its shots add up to)\n  [1] A gull lands on a rail.\n  [2] CAMERA: static wide.");
    expect(prompt).toContain("  Its last shot ends with: Only sky is left.");
    expect(prompt).toContain("Format: Lifestyle.");
    expect(prompt).not.toContain("Previous output was unreadable.");
    expect(scriptPlanPrompt(scenes, [], undefined, true)).toContain("Previous output was unreadable.");
    // Three seconds hold one shot on a model that makes no less.
    expect(scriptPlanPrompt(scenes, [], undefined, false, { limits: { min: 3, max: 15 } })).toContain("Scene 1 (one shot, as the writer made it: one view that holds all of it, as close as that allows; 3 seconds in all)");
    expect(scriptPlanPrompt(scenes, [], undefined, false, { limits: { min: 3, max: 15 } })).toContain("Scene 2 (at most 2 shots; 6 seconds in all, which its shots add up to)");
  });

  it("tells the planner what the writer says about the whole film", () => {
    const prompt = scriptPlanPrompt(scenes, [], undefined, false, { note: "Pike the fox-man robs a fort." });
    expect(prompt).toContain("WHAT THE WRITER SAYS ABOUT THE FILM\nPike the fox-man robs a fort.");
    expect(scriptPlanPrompt(scenes, [])).not.toContain("WHAT THE WRITER SAYS");
  });

  it("a stated length is shared between the scenes, and a stated number of shots never makes one shot of a scene that asks for cuts", () => {
    const film = { shots: [2, 2] as [number, number], seconds: [26, 35] as [number, number], from: "brief" as const, counted: true as const };
    const prompt = scriptPlanPrompt(scenes, [], undefined, false, { limits: { min: 3, max: 15, film } });
    expect(prompt).toContain("The whole film runs 26 seconds to 35 seconds, lines included: the length the writer asks for. Share that time between the scenes, and keep to it.");
    expect(prompt).not.toMatch(/plan exactly that many|Films like this usually take/);
  });

  it("a script that gives no time hears how long its kind of film usually runs; one with times of its own does not", () => {
    const untimed = scenes.map((scene) => ({ ...scene, durationSec: null }));
    expect(scriptPlanPrompt(untimed, [], undefined, false, { format: "short-story" })).toContain("Films of this kind usually run 30 seconds to 1:15. Take the time the script needs, and no more");
    expect(scriptPlanPrompt(untimed, [])).not.toContain("usually run");
    expect(scriptPlanPrompt(scenes, [], undefined, false, { format: "short-story" })).not.toContain("usually run");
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
  });

  it("a line its writer gave nobody is whoever's the planner says, and quoted words nobody says stay words", () => {
    const own = readScript('Scene 1 (4s): Selfie, in the car. "Okay stop scrolling."\nScene 2 (4s): The sign over the door reads "OPEN". "This one. Two sprays."');
    if (own.kind !== "script") throw new Error("not a script");
    const said = (line: string, who = "Mara") => ({ who, line, delivery: "quick" });
    const { shots } = mergeScriptPlan(own.scenes, [reply({ from: { scene: 1, parts: [1] }, dialogue: [said("Okay stop scrolling.")] }), reply({ from: { scene: 2, parts: [1] }, dialogue: [said("This one. Two sprays.")] })], null);
    expect(shots.map((shot) => shot.dialogue)).toEqual([[said("Okay stop scrolling.")], [said("This one. Two sprays.")]]);
    expect(shots[1]!.prompt).toContain('reads "OPEN"');
    // With nobody named by either, it stays as the writer has it.
    expect(mergeScriptPlan(own.scenes, [reply(), reply()], null).shots[0]).not.toHaveProperty("dialogue");
    // Given back sentence by sentence it is one line still, and one the planner passed over is said all the same. A sign is not.
    const both = readScript('Scene 1 (8s): She sprays. "Two sprays, flip it over, scrunch it. That is the whole routine, I promise."\nShe laughs at the sign that reads "OPEN". "Link is down there."\nScene 2 (2s): She waves.');
    if (both.kind !== "script") throw new Error("not a script");
    expect(mergeScriptPlan(both.scenes.slice(0, 1), [reply({ from: { scene: 1, parts: [1, 2, 3] }, dialogue: [said("Two sprays, flip it over, scrunch it."), said("That is the whole routine, I promise.")] })], null).shots.flatMap((shot) => shot.dialogue ?? [])).toEqual([said("Two sprays, flip it over, scrunch it. That is the whole routine, I promise."), { who: "Mara", line: "Link is down there." }]);
    // A take of a creator's video puts each line in an angle, and its one person says it.
    const angles = [{ sec: 2, action: "She holds the bottle up", says: ["Okay stop scrolling."] }, { sec: 2, action: "She twists the cap" }];
    expect(mergeScriptPlan(own.scenes.slice(0, 1), [reply({ from: { scene: 1, parts: [1] }, cast: ["Mara"], angles })], null).shots[0]).toMatchObject({ dialogue: [{ who: "Mara", line: "Okay stop scrolling." }], angles: [{ says: ["Okay stop scrolling."] }, {}] });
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

  it("a long script keeps every scene", () => {
    const long = Array.from({ length: 43 }, (_, i) => `${i + 1}. Beat ${i + 1}.`).join("\n");
    const read = readScript(long);
    if (read.kind !== "script") throw new Error("not a script");
    expect(mergeScriptPlan(read.scenes, [], null).shots.map((shot) => shot.prompt)).toEqual(read.scenes.map((scene) => scene.text));
  });

  describe("a scene is as many shots as it takes", () => {
    const ONE = 'Night. A fort stands over black waves. Two figures drop onto the wall: Rook lands first and cracks the stone, Pike rolls out of the landing. PIKE: "Quick now. Don\'t be late."';
    const open: (typeof scenes)[number] = { ...scenes[0]!, text: ONE, durationSec: null, startSec: null, endSec: null, camera: "", endState: "The two crouch on the wall.", cut: "hard" };
    const from = (scene: number, parts: number[], over: Partial<PlannedShot> = {}): PlannedShot => reply({ prompt: "", from: { scene, parts }, durationSec: 4, cut: "hard", ...over });
    const words = (reply: PlannedShot[], scene = open, limits: Parameters<typeof mergeScriptPlan>[2] = null) => mergeScriptPlan([scene], reply, limits);

    it("each shot carries the writer's own words for the parts it shows, and all of them are shown, in order", () => {
      const merged = words([from(1, [1, 2]), from(1, [3, 4]), from(1, [5]), from(1, [6], { visual: "Pike looks back over his shoulder.", dialogue: [{ who: "Pike", line: "quick now, don't be late", delivery: "low, amused" }] })]);
      expect(merged.shots.map((shot) => shot.prompt)).toEqual([
        "Night. A fort stands over black waves.", "Two figures drop onto the wall: Rook lands first and cracks the stone.", "Pike rolls out of the landing.",
        'Pike looks back over his shoulder.\nPIKE: "Quick now. Don\'t be late."',
      ]);
      expect(merged.sceneOf).toEqual([0, 0, 0, 0]);
      // The line is the writer's; how it is said is the planner's. The scene's own ending belongs to its last shot.
      expect(merged.shots[3]!.dialogue).toEqual([{ who: "PIKE", line: "Quick now. Don't be late.", delivery: "low, amused" }]);
      expect(merged.shots.map((shot) => shot.endState)).toEqual([undefined, undefined, undefined, "The two crouch on the wall."]);
    });
    it("a part the planner forgot goes with the shot before it, whatever order the reply came in", () => {
      const merged = words([from(1, [5]), from(1, [1])]);
      expect(merged.shots.map((shot) => shot.prompt)).toEqual(["Night. A fort stands over black waves. Two figures drop onto the wall: Rook lands first and cracks the stone.", 'Pike rolls out of the landing. PIKE: "Quick now. Don\'t be late."']);
    });
    it("a part several shots share is told to each as its own piece of it, and its line is said once", () => {
      const scene = { ...open, text: 'The crew bursts in from every side as PIKE yells. PIKE: "Now!"' };
      const merged = words([from(1, [1], { visual: "Rook smashes through the wall." }), from(1, [1, 2], { visual: "Pike swings in through the window." })], scene);
      expect(merged.shots.map((shot) => shot.prompt)).toEqual(["Rook smashes through the wall.", 'Pike swings in through the window.\nPIKE: "Now!"']);
      expect(merged.shots.map((shot) => shot.dialogue?.length ?? 0)).toEqual([0, 1]);
      // With no words of its own for it, the first gets the writer's sentence, and a shot left with nothing goes.
      expect(words([from(1, [1]), from(1, [1]), from(1, [2])], scene).shots).toHaveLength(2);
    });
    it("the planner's sentence stands in for the writer's only where the writer's own is not there: the clip is told a thing once", () => {
      const scene = { ...open, text: "Rook fires and a drone bursts. Pike cuts one in two. Fast cuts, speed lines." };
      const merged = words([from(1, [1, 3], { visual: "Rook's cannon blows a drone apart." }), from(1, [2, 3], { visual: "Pike cleaves a drone in mid-air." })], scene);
      expect(merged.shots.map((shot) => shot.prompt)).toEqual(["Rook fires and a drone bursts.", "Pike cuts one in two."]);
    });
    it("a scene the writer made one shot stays one, with everything the planner wrote for it", () => {
      const merged = words([from(1, [1], { beats: ["Rook lands"] }), from(1, [2, 3], { beats: ["Pike rolls"], endState: "Both stand." })], { ...open, endState: "", single: true });
      expect(merged.shots).toHaveLength(1);
      expect(merged.shots[0]).toMatchObject({ prompt: ONE, beats: ["Rook lands", "Pike rolls"], endState: "Both stand." });
    });
    it("a written time is shared: the shots add up to it, at lengths the model makes, and there are never more than it holds", () => {
      const timed = { ...open, durationSec: 10 };
      const merged = words([from(1, [1, 2], { durationSec: 5 }), from(1, [3, 4], { durationSec: 5 }), from(1, [5, 6], { durationSec: 5 })], timed, { min: 3, max: 15, durations: [] });
      expect(merged.shots.map((shot) => shot.durationSec).reduce((a, b) => a + b, 0)).toBe(10);
      expect(merged.shots.every((shot) => shot.durationSec >= 3)).toBe(true);
      expect(merged.notes).toEqual([null, null, null]);
      expect(words([from(1, [1]), from(1, [2]), from(1, [3]), from(1, [5])], { ...open, durationSec: 7 }, { min: 3, max: 15, durations: [] }).shots).toHaveLength(2);
      const listed = words([from(1, [1, 2]), from(1, [3, 4])], timed, { min: null, max: null, durations: [4, 8] });
      expect(listed.notes[0]).toBe("Script asks 10 s for this scene. Its 2 shots make 12 s.");
    });
    describe("a line is always heard to its end", () => {
      const KLING = { min: 3, max: 15, durations: [] };
      const loaf: (typeof scenes)[number] = { ...open, text: "Mara lifts a loaf out of the oven, as hard as a brick, and raps on it. It sounds like wood.\nMARA: I baked it a whole hour.", durationSec: 6, endState: "" };
      const plan = (scene: typeof loaf, reply: PlannedShot[], limits: Parameters<typeof mergeScriptPlan>[2] = KLING) => mergeScriptPlan([scene], reply, limits, { beatSec: 2 });
      it("a scene made as one shot takes the time its line needs, and says so", () => {
        const merged = plan(loaf, [from(1, [1, 2, 3], { beats: ["Mara lifts out the loaf", "Mara raps on it"], durationSec: 6 })]);
        expect(merged.shots.map((shot) => shot.durationSec)).toEqual([7]);
        expect(merged.notes).toEqual(["Script asks 6 s. Its lines need 7 s to be heard to the end, so it is set to 7 s. Carry on, or change the scene yourself."]);
      });
      it("where the scene is several shots, the time comes from the others first", () => {
        const roomy = plan({ ...loaf, durationSec: 9 }, [from(1, [1], { beats: ["Mara lifts out the loaf"], durationSec: 6 }), from(1, [2, 3], { beats: ["Mara raps on it"], durationSec: 3 })]);
        expect(roomy.shots.map((shot) => shot.durationSec)).toEqual([4, 5]);
        expect(roomy.notes).toEqual([null, null]);
        // Split at the model's shortest clip there is nothing left to take: the scene runs over, and says why.
        const tight = plan(loaf, [from(1, [1], { beats: ["Mara lifts out the loaf"], durationSec: 3 }), from(1, [2, 3], { beats: ["Mara raps on it"], durationSec: 3 })]);
        expect(tight.shots.map((shot) => shot.durationSec)).toEqual([3, 5]);
        expect(tight.notes).toEqual(["Script asks 6 s for this scene. Its 2 shots make 8 s, so every line is heard to its end.", null]);
      });
      it("a scene with room for its line keeps the writer's time, and so does one where nobody speaks", () => {
        expect(plan({ ...loaf, durationSec: 8 }, [from(1, [1, 2, 3], { beats: ["a", "b"] })])).toMatchObject({ shots: [{ durationSec: 8 }], notes: [null] });
        const silent = { ...loaf, text: "Pip climbs up. Pip slips. Pip climbs up again.", durationSec: 4 };
        expect(plan(silent, [from(1, [1, 2, 3], { beats: ["a", "b", "c"] })])).toMatchObject({ shots: [{ durationSec: 4 }], notes: [null] });
      });
      it("a silent scene cut between angles keeps its writer's time, whatever the planner filled it with", () => {
        const silent = { ...loaf, text: "Pip climbs up. Pip slips. Pip climbs up again.", durationSec: 4 }, inAngles = { leastSec: 0.8 }, does = (n: number) => Array.from({ length: n }, (_row, i) => ({ sec: 1, action: `Pip does thing ${i + 1}` }));
        const made = mergeScriptPlan([silent], [from(1, [1, 2, 3], { angles: does(7) })], KLING, { angles: inAngles });
        expect(made).toMatchObject({ shots: [{ durationSec: 4 }], notes: [null] });
        const kept = made.shots[0]!.angles!;
        expect(kept).toHaveLength(5);
        expect(kept.every((angle) => angle.sec >= 0.8)).toBe(true);
        for (let i = 1; i <= 7; i += 1) expect(kept.map((angle) => angle.action).join(" ")).toContain(`thing ${i}`);
        // Only what is said may ask for more, and then the person is told that it is the lines.
        const spoken = mergeScriptPlan([{ ...loaf, durationSec: 3 }], [from(1, [1, 2, 3], { angles: [{ sec: 1.5, action: "Mara raps on the loaf" }, { sec: 1.5, action: "She turns it over", says: ["I baked it a whole hour."] }] })], KLING, { angles: inAngles });
        expect(spoken.shots[0]!.durationSec).toBeGreaterThan(3);
        expect(spoken.notes[0]).toMatch(/^Script asks 3 s\. Its lines need \d+ s to be heard to the end/);
      });
      it("is made at a length the model has", () => {
        expect(plan(loaf, [from(1, [1, 2, 3], { beats: ["a", "b"] })], { min: null, max: null, durations: [5, 10] }).shots.map((shot) => shot.durationSec)).toEqual([10]);
      });
    });
    it("a reply that names no scene is still one shot for each, in order", () => {
      const merged = mergeScriptPlan(scenes, [reply(), reply()], null);
      expect(merged.sceneOf).toEqual([0, 1]);
    });
  });

  describe("long text with no markers", () => {
    const blocks = ["Dawn on the harbour.", "A fisher unties a boat.", "The boat leaves.", "Gulls follow it.", "Fog closes in."];
    const at = (paragraph: number | undefined, over: Partial<PlannedShot> = {}): PlannedShot => ({ prompt: "1", durationSec: 6, cameraPreset: "push-in", mood: "quiet", lighting: "", cut: "continue", references: [], ...(paragraph ? { paragraph } : {}), ...over });
    it("the model returns starts only, and each shot keeps its paragraphs word for word", () => {
      const prompt = textPlanPrompt(blocks, []);
      expect(prompt).toContain("THE TEXT, in 5 numbered parts");
      expect(prompt).toContain("[2] A fisher unties a boat.");
      expect(prompt).toContain("Never copy the words");
      const merged = mergeTextPlan(blocks, [at(1), at(3, { cut: "hard" })]);
      expect(merged.shots.map((shot) => shot.prompt)).toEqual(["Dawn on the harbour.\n\nA fisher unties a boat.", "The boat leaves.\n\nGulls follow it.\n\nFog closes in."]);
      expect(merged.shots[1]).toMatchObject({ cut: "hard", durationSec: 6 });
      expect(merged.evenSplit).toBe(false);
      expect(textPlanPrompt(blocks, [])).toContain("- visual");
      const filmed = mergeTextPlan(blocks, [at(1, { visual: "A fisher in a yellow coat unties a small boat at a grey harbour at dawn." }), at(3)]);
      expect(filmed.shots[0]!.prompt).toBe("A fisher in a yellow coat unties a small boat at a grey harbour at dawn.\nDawn on the harbour.\n\nA fisher unties a boat.");
      expect(filmed.shots[1]!.prompt).toBe("The boat leaves.\n\nGulls follow it.\n\nFog closes in.");
    });
    it("a shot cut between angles knows whose each of the writer's lines is, so it is said in one of them", () => {
      const own = ["She climbs the wall.", 'MARA: "Late again."', "The guard turns.", "She drops behind him."];
      const angles = [{ sec: 1, action: "Mara climbs", says: ["Late again."] }, { sec: 1, action: "The guard turns" }];
      expect(mergeTextPlan(own, [reply({ paragraph: 1, angles })]).shots[0]).toMatchObject({ dialogue: [{ who: "MARA", line: "Late again." }], angles: [{ says: ["Late again."] }, {}] });
      expect(mergeTextPlan(own, [reply({ paragraph: 1 })]).shots[0]).not.toHaveProperty("dialogue");
    });
    it("an unusable reply groups the paragraphs evenly and loses none", () => {
      for (const reply of [[], [at(undefined)], [at(2), at(3)], [at(1), at(1)], [at(1), at(9)]]) {
        const merged = mergeTextPlan(blocks, reply);
        expect(merged.evenSplit).toBe(true);
        expect(merged.shots.map((shot) => shot.prompt).join("\n\n")).toBe(blocks.join("\n\n"));
      }
    });
    it("a long text keeps every paragraph, and a paragraph with several moments may be several shots", () => {
      const many = Array.from({ length: 33 }, (_, i) => `P${i + 1}`);
      expect(mergeTextPlan(many, []).shots).toHaveLength(33);
      const long = ["Dawn breaks. A fisher unties a boat. The rope slips.", "Fog closes in."];
      const merged = mergeTextPlan(long, [at(1), at(2), at(4)]);
      expect(merged.shots.map((shot) => shot.prompt)).toEqual(["Dawn breaks.", "A fisher unties a boat. The rope slips.", "Fog closes in."]);
      expect(merged.sceneOf).toEqual([0, 0, 1]);
      expect(textPlanPrompt(long, [])).toContain("[4] Fog closes in.");
    });
  });
});
