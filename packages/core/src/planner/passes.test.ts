import { describe, expect, it } from "vitest";
import { applyPlanEdits, beatsPrompt, parseBeats, parseReview, parseReviewCharacters, parseTreatment, planLints, reviewPrompt, REVIEW_OPENING, shotsContext, treatmentPrompt } from "./passes.js";
import { SHOT_MAKING } from "./storyboard.js";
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
    // A drawn or modelled film's style sets its lens-less finish, so its look is asked for as colours and light alone.
    expect(treatmentPrompt("a boat")).toContain('"look":{"palette":"","lens":"","light":"","texture":"","grade":""}');
    const drawn = treatmentPrompt("a boat", { drawn: true });
    expect(drawn).toContain('"look":{"palette":"","light":""}');
    expect(drawn).not.toMatch(/\d+mm|grain|tungsten|"lens"|"grade"/);
    for (const text of [treatmentPrompt("a boat"), drawn]) expect(() => JSON.parse(/^Example[^{]*(\{.*\})$/m.exec(text)![1]!)).not.toThrow();
    const t = parseTreatment(FAKE_TREATMENT)!;
    expect(beatsPrompt("a boat", t)).toContain("Street (Launch the boat)");
    const ctx = shotsContext(t, parseBeats(FAKE_BEATS)!);
    expect(ctx).toContain("1. [Street] A child sets the boat on the stream (hope)");
    expect(ctx).toContain("The film shows every beat, in this order, inside its time.");
    expect(reviewPrompt([shot()], [{ shot: 1, problem: "x" }], { words: 300, motion: 120 })).toContain("Shot 1: x");
  });
});

describe("the review reads the storyboard as the planner was told to write it", () => {
  const ask = (over: Parameters<typeof reviewPrompt>[3] = {}, shots = [shot({ motion: undefined })]) => reviewPrompt(shots, [], { words: 300, motion: 120, blocking: 200 }, over);
  it("is told how a shot is made in the same words, what to look for, then what to send back, with the storyboard last", () => {
    const text = ask({ brief: "A boat race.", rules: ["No twins.", "No signs."] });
    expect(text.startsWith(REVIEW_OPENING)).toBe(true);
    expect(text).toContain(SHOT_MAKING);
    const at = ["HOW A SHOT IS MADE", "WHAT TO LOOK FOR", "WHAT THE FILM IS HELD TO\n- No twins.\n- No signs.", "WHAT TO RETURN", "THE BRIEF, whose tone every shot keeps\n---\nA boat race.\n---", "The free checks found no problems.", "THE STORYBOARD"].map((part) => text.indexOf(part));
    expect(at.every((n) => n > 0)).toBe(true);
    expect(at).toEqual([...at].sort((a, b) => a - b));
  });
  it("never touches a script's words, lengths or lines, and only offers the older fields to a plan that has them", () => {
    const script = ask({ keepWords: true });
    expect(script).toContain("The lines are the writer's: never change one.");
    expect(script).toContain("never change prompt or durationSec");
    expect(script).not.toContain("durationSec (whole seconds)");
    expect(ask()).toContain("durationSec (whole seconds)");
    expect(ask()).not.toMatch(/\bmotion \(under|\bblocking \(under/);
    expect(ask({}, [shot({ blocking: "Mia frame-left" })])).toMatch(/motion \(under 120 characters\), blocking \(under 200 characters\)/);
  });
  it("reads every action, line and person it is sent, each cut at a word", () => {
    const beats = Array.from({ length: 6 }, (_v, i) => `Action ${i + 1}`);
    expect(parseReview(JSON.stringify({ edits: [{ shot: 1, beats, purpose: "why ".repeat(60) }] }), 1)![0]).toMatchObject({ beats, purpose: expect.stringMatching(/why$/) });
    expect(parseReviewCharacters(JSON.stringify({ edits: [], characters: Array.from({ length: 11 }, (_v, i) => ({ name: `P${i}`, look: "tall" })) }))).toHaveLength(11);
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
  it("a line's new delivery has the room the model gives it, and otherwise ends on a whole phrase", () => {
    const delivery = "She watches the boat go before she speaks, holds one beat after the first words, then turns back to him and says the rest with a small tired smile";
    const edits = parseReview(JSON.stringify({ edits: [{ shot: 1, lines: [{ who: "Mia", line: "Go on, then.", delivery }] }] }), 1)!;
    const said = (room?: number) => applyPlanEdits([shot({ dialogue: [{ who: "Mia", line: "Go on then." }] })], edits, { words: null, motion: 240, fit: (t) => t, ...(room ? { delivery: room } : {}) })[0]!.dialogue![0]!.delivery;
    expect(said(400)).toBe(delivery);
    expect(said()).toBe("She watches the boat go before she speaks, holds one beat after the first words");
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

describe("a line written again when a scene is read over", () => {
  const scene: PlannedShot = { prompt: "Ines and Paul carry a chair.", durationSec: 12, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], cast: ["Ines", "Paul"],
    dialogue: [{ who: "Ines", line: "He would have told us that we are doing it wrong." }, { who: "Paul", line: "But we are doing it wrong." }],
    angles: [{ sec: 3, action: "Paul comes down backwards" }, { sec: 2, action: "Her hand finds the dent" }, { sec: 4, action: "Ines stops", says: ["He would have told us that we are doing it wrong."] }, { sec: 3, action: "Paul nods", says: ["But we are doing it wrong."] }] };
  const fresh = [{ who: "Ines", line: "He'd say we are doing it all wrong, you know." }, { who: "Paul", line: "Well, we are doing it wrong." }];
  const after = (edit: Record<string, unknown>) => applyPlanEdits([scene], parseReview(JSON.stringify({ edits: [{ shot: 1, ...edit }] }), 1)!, { words: null, motion: 240, fit: (text) => text })[0]!;
  it("stays in the angle it was said in, whether or not the angles are given again, in its new words or its old", () => {
    const given = (first: string, second: string) => [{ sec: 3, size: "medium", action: "Paul comes down, one boot feeling for the stair" }, { sec: 2, action: "Her hand finds the dent" }, { sec: 4, action: "Ines stops", says: first }, { sec: 3, action: "Paul nods", says: second }];
    for (const edit of [{ lines: fresh }, { lines: fresh, angles: given(fresh[0]!.line, fresh[1]!.line) }, { lines: fresh, angles: given(scene.dialogue![0]!.line, scene.dialogue![1]!.line) }]) {
      const next = after(edit);
      expect(next.dialogue!.map((row) => row.line)).toEqual(fresh.map((row) => row.line));
      expect(next.angles!.map((angle) => angle.says ?? [])).toEqual([[], [], [fresh[0]!.line], [fresh[1]!.line]]);
    }
  });
});
