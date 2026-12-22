import { describe, expect, it } from "vitest";
import { directionLints, directShots } from "./direct.js";
import type { PlannedShot } from "./parse.js";
import { actionWords, inPlainMarks, pieceText, setPiece, settleBeats, wordPieces } from "./words.js";
import { coherentShots } from "./coherence.js";
import { parsePlan } from "./parse.js";
import { parseReview } from "./passes.js";

const shot = (over: Partial<PlannedShot> = {}): PlannedShot => ({ prompt: "Ada waits at the bench.", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], cast: ["Ada"], purpose: "x", ...over });

describe("every line of a shot that is sent is a line the checks read", () => {
  it("lists the description, the opening, each action and the ending, in the order they are told", () => {
    expect(wordPieces(shot({ openState: "o", beats: ["a", "b"], endState: "e" }))).toEqual(["prompt", "openState", "motion", "blocking", "beat:0", "beat:1", "endState", "visual"]);
    const s = shot({ beats: ["Ada stands", "Ada sighs"], endState: "Ada is up." });
    setPiece(s, "beat:1", ""); setPiece(s, "endState", "");
    expect(pieceText(s, "beat:0")).toBe("Ada stands");
    settleBeats(s);
    expect(s.beats).toEqual(["Ada stands"]);
    expect(s).not.toHaveProperty("endState");
  });
  it("says what happens from the actions, else the one line of motion, else the one action", () => {
    expect(actionWords({ beats: ["Ada stands.", "Ada leaves"], motion: "She goes." })).toBe("Ada stands. Ada leaves.");
    expect(actionWords({ beats: ["Ada stands"], motion: "She goes." })).toBe("She goes.");
    expect(actionWords({ beats: ["Ada stands"] })).toBe("Ada stands.");
    expect(actionWords({})).toBe("");
  });
  it("holds the opening and the actions to the same rules as the description", () => {
    const said = shot({ openState: "Ada sits frame-left under a sign reading \"OPEN\", tears on her cheeks.", beats: ["Ada slowly stands with quiet dread", "Ada holds the cup for two seconds"] });
    const kinds = new Set(directionLints([said], { brief: "x" }).map((row) => row.kind));
    for (const kind of ["sign", "micro", "feeling", "slow", "clock"] as const) if (kind !== "sign") expect(kinds, kind).toContain(kind);
    const [fixed] = directShots([said], { brief: "x" }).shots;
    expect(fixed!.openState).toMatch(/Ada sits frame-left/);
    expect(fixed!.openState).not.toMatch(/OPEN|tears/);
    expect(fixed!.beats).toEqual([expect.stringMatching(/^Ada stands\.?$/), expect.stringMatching(/^Ada holds the cup\.?$/)]);
  });
});

describe("what a medium draws well is not taken out of it", () => {
  const leap = shot({ prompt: "Ada leaps off the roof.", beats: ["Ada does a backflip over the rail", "Ada lands with tears in her eyes"] });
  it("footage loses the flip and the tears; cel keeps both", () => {
    expect(directionLints([leap], { brief: "x" }).map((row) => row.kind)).toEqual(expect.arrayContaining(["stunt", "micro"]));
    const cel = directionLints([leap], { brief: "x", stylePackId: "cel" }).map((row) => row.kind);
    expect(cel).not.toContain("stunt");
    expect(cel).not.toContain("micro");
    expect(directShots([leap], { brief: "x", stylePackId: "cel" }).shots[0]!.beats).toEqual(leap.beats);
  });
  it("a row of faces is pulled back in footage and stays in a drawn style that acts with its faces", () => {
    const close = (n: number) => shot({ prompt: `Close-up on Ada, look ${n}.`, shotType: "close" });
    const row = [close(1), close(2), close(3)];
    expect(directShots(row, { brief: "x" }).shots.map((s) => s.shotType)).toEqual(["close", "medium", "medium"]);
    expect(directShots(row, { brief: "x", stylePackId: "comic" }).shots.map((s) => s.shotType)).toEqual(["close", "close", "close"]);
    // Watercolour faces do not carry close-ups, so it keeps the rule footage has.
    expect(directShots(row, { brief: "x", stylePackId: "watercolor" }).shots.map((s) => s.shotType)).toEqual(["close", "medium", "medium"]);
  });
  it("holds a silent picture as long as its medium does, and never trims a film that is meant to be slow", () => {
    const quiet = [shot({ durationSec: 9 }), shot({ prompt: "Ada looks at the sea.", durationSec: 9 })];
    const seconds = (over: object) => directShots(quiet, { brief: "Ada waits.", ...over }).shots.map((s) => s.durationSec);
    expect(seconds({})).toEqual([5, 5]);
    expect(seconds({ stylePackId: "cel" })).toEqual([5, 5]);
    for (const stylePackId of ["watercolor", "painterly", "clay"]) expect(seconds({ stylePackId }), stylePackId).toEqual([9, 9]);
    expect(seconds({ genre: "thriller" })).toEqual([9, 9]);
    expect(directShots(quiet, { brief: "A calm morning by the lake" }).shots.map((s) => s.durationSec)).toEqual([9, 9]);
  });
  it("a shot with several actions is given the time they take to read, not five seconds", () => {
    const busy = shot({ durationSec: 9, beats: ["Ada runs in", "Ada grabs the rope", "Ada swings across", "Ada lands"] });
    expect(directShots([busy], { brief: "x" }).shots[0]!.durationSec).toBe(7);
  });
  it("someone acting alone is action, not a portrait: only a conversation is given its listener", () => {
    const fight = [shot({ prompt: "Ada kicks the drone.", cast: ["Ada"] }), shot({ prompt: "Ben cuts the drone.", cast: ["Ben"] }), shot({ prompt: "Ada lands.", cast: ["Ada"] })];
    const ctx = { brief: "x", format: "short-story", people: [{ name: "Ada" }, { name: "Ben" }] };
    expect(directionLints(fight, ctx).filter((row) => row.kind === "alone")).toEqual([]);
    expect(directShots(fight, ctx).shots.map((s) => s.cast)).toEqual([["Ada"], ["Ben"], ["Ada"]]);
  });
  it("a slow camera move keeps its pace; a person moving slowly does not", () => {
    const [fixed] = directShots([shot({ prompt: "Ada slowly turns. The camera slowly pushes in.", cameraMotion: "slow push in" })], { brief: "x" }).shots;
    expect(fixed!.prompt).toBe("Ada turns. The camera slowly pushes in.");
    expect(fixed!.cameraMotion).toBe("slow push in");
  });
});

describe("a planner's reply in plain marks", () => {
  const H = "\u2011", SP = "\u202f";
  it("reads hyphens and spaces that never break as the plain ones, in every field but a spoken line", () => {
    const reply = JSON.stringify({ shots: [{ prompt: `Medium${H}close on Jean${H}Luc, frame${H}left,${SP}at the bar.`, durationSec: 4, shotType: "medium", cast: [`Jean${H}Luc`], beats: [`Jean${H}Luc looks camera${H}right`], openState: `Jean${H}Luc stands frame${H}left`, dialogue: [{ who: `Jean${H}Luc`, line: `An over${H}the${H}top line.`, delivery: `half${H}amused` }] }] });
    const plan = parsePlan(reply);
    if ("error" in plan) throw new Error("unreadable");
    const shot = plan.shots[0]!;
    expect([shot.prompt, shot.cast, shot.beats, shot.openState]).toEqual(["Medium-close on Jean-Luc, frame-left, at the bar.", ["Jean-Luc"], ["Jean-Luc looks camera-right"], "Jean-Luc stands frame-left"]);
    // A script's line is matched to the writer's own, so its marks stay.
    expect(shot.dialogue).toEqual([{ who: "Jean-Luc", line: `An over${H}the${H}top line.`, delivery: "half-amused" }]);
    // The size its words open with is now read, so the size field follows it.
    expect(coherentShots(plan.shots).shots[0]!.shotType).toBe("medium-close");
  });
  it("reads a review's edits the same way", () => {
    expect(parseReview(JSON.stringify({ edits: [{ shot: 1, prompt: `Close${H}up of the card, frame${H}right.` }] }), 1)).toEqual([{ shot: 1, prompt: "Close-up of the card, frame-right." }]);
  });
  it("leaves numbers, nulls and plain text as they are", () => {
    expect(inPlainMarks({ a: 1, b: null, c: ["x-y"], line: `a${H}b` })).toEqual({ a: 1, b: null, c: ["x-y"], line: `a${H}b` });
  });
});
