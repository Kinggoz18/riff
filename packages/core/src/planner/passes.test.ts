import { describe, expect, it } from "vitest";
import { applyPlanEdits, beatsPrompt, parseBeats, parseReview, parseTreatment, planLints, reviewPrompt, shotsContext, treatmentPrompt } from "./passes.js";
import type { PlannedShot } from "./parse.js";
import { FAKE_BEATS, FAKE_REVIEW, FAKE_TREATMENT } from "../provider/fake/scenarios.js";

const shot = (over: Partial<PlannedShot> = {}): PlannedShot => ({ prompt: "Mia walks to the pier", durationSec: 4, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], motion: "She walks left to right", ...over });

describe("planning in passes", () => {
  it("reads each pass with notes written before its JSON", () => {
    expect(parseTreatment(FAKE_TREATMENT)?.scenes.map((s) => s.name)).toEqual(["Street", "Harbour"]);
    expect(parseBeats(FAKE_BEATS)).toHaveLength(3);
    expect(parseReview(FAKE_REVIEW, 3)).toEqual([{ shot: 1, shotType: "wide", cameraMotion: "slow push in" }]);
    expect(parseTreatment("no json here")).toBeNull();
    expect(parseReview('{"edits":[{"shot":9,"shotType":"wide"},{"shot":1,"shotType":"sideways"}]}', 3)).toEqual([]);
  });

  it("gives each pass one worked example and carries the story into the shots", () => {
    expect(treatmentPrompt("a boat").match(/Example/g)).toHaveLength(1);
    const t = parseTreatment(FAKE_TREATMENT)!;
    expect(beatsPrompt("a boat", t)).toContain("Street (Launch the boat)");
    const ctx = shotsContext(t, parseBeats(FAKE_BEATS)!);
    expect(ctx).toContain("1. [Street] A child sets the boat on the stream (hope)");
    expect(ctx).toContain("Cover each scene");
    expect(reviewPrompt([shot()], [{ shot: 1, problem: "x" }], { words: 300, motion: 120 })).toContain("Shot 1: x");
  });
});

describe("free plan checks", () => {
  it("finds a repeated size and angle, a close shot before its place, two speakers, a screen flip and a still shot", () => {
    const shots = [
      shot({ shotType: "close", location: "Pier", prompt: "Mia on frame-left looks out" }),
      shot({ shotType: "close", location: "Pier", prompt: "Mia stands frame-right" }),
      shot({ shotType: "wide", location: "Pier", dialogue: [{ who: "Mia", line: "Hi." }, { who: "Sam", line: "Hey." }] }),
      shot({ shotType: "medium", location: "Pier", motion: undefined, cameraMotion: "static" }),
    ];
    const problems = planLints(shots).map((l) => `${l.shot}: ${l.problem.split(" ").slice(0, 3).join(" ")}`);
    expect(problems).toContain("1: Goes close before");
    expect(problems).toContain("2: Same size and");
    expect(problems).toContain("2: Mia switches from");
    expect(problems).toContain("3: Two people speak");
    expect(problems).toContain("4: Nothing happens: no");
    expect(planLints([shot({ shotType: "wide", location: "Pier" }), shot({ shotType: "close", location: "Pier" })])).toEqual([]);
  });
});

describe("review edits", () => {
  it("land by shot number, fitted to the planned sizes, and never rewrite a script's own words", () => {
    const fit = (t: string, max: number) => t.slice(0, max);
    const edits = [{ shot: 2, shotType: "wide", prompt: "A much longer prompt than allowed", motion: "x".repeat(50) }];
    const idea = applyPlanEdits([shot(), shot()], edits, { words: 10, motion: 20, fit });
    expect(idea[1]).toMatchObject({ shotType: "wide", prompt: "A much lon", motion: "x".repeat(20) });
    const script = applyPlanEdits([shot(), shot()], edits, { words: 10, motion: 20, fit, keepWords: true });
    expect(script[1]).toMatchObject({ shotType: "wide", prompt: "Mia walks to the pier", motion: "She walks left to right" });
  });
});

describe("a film speaks one way: its video model's own sound, else a voice track", () => {
  it("keeps a route saved while it was a choice, and what was decided for the film wins over the model as it is now", async () => {
    const { effectiveTalking, parseSound } = await import("./world.js");
    expect(effectiveTalking({ talking: "voice" }, "native")).toBe("voice");
    expect(effectiveTalking({ talking: "native" }, "voice-track")).toBe("native");
    expect(effectiveTalking({ talking: "model" }, "native")).toBe("native");
    expect(effectiveTalking({ talking: "model" }, "voice-track")).toBe("voice");
    expect(effectiveTalking({ talking: "model", modelSpeech: "native" })).toBe("native");
    expect(effectiveTalking({ talking: "model" })).toBe("voice");
    expect(parseSound({ talking: "model", modelSpeech: "native" })).toMatchObject({ talking: "model", modelSpeech: "native" });
    // Decided once: a film that started on a voice track stays on it when the model changes to one that speaks.
    expect(effectiveTalking({ talking: "model", modelSpeech: "voice-track" }, "native")).toBe("voice");
    expect(effectiveTalking({ talking: "model", modelSpeech: "native" }, "voice-track")).toBe("native");
    // A film with nothing saved follows its model; a route saved as a choice stays.
    expect(parseSound({ talking: "shout" })!.talking).toBe("model");
    expect(parseSound({})!.talking).toBe("model");
    expect(parseSound({ talking: "voice" })!.talking).toBe("voice");
  });
});
