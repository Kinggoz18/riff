import { describe, expect, it } from "vitest";
import { angleTiming, craftFor } from "./craft.js";
import { directShots, directionLints } from "./direct.js";
import type { PlannedShot } from "./parse.js";
import { applyPlanEdits, beatsPrompt, parseReview, planLints, reviewPrompt, shotsContext } from "./passes.js";
import { scriptPlanPrompt } from "./script-plan.js";
import { filmFacts, shownRules, storyboardSystem, type StoryboardAsk } from "./storyboard.js";
import { fitPromptLength } from "./lint.js";
import { planFieldRoom } from "./room.js";
import { parsePlan } from "./parse.js";

const KLING = "kwaivgi/kling-v4.5-preview", OTHER = "google/veo-3.1";
const ask = (over: Partial<StoryboardAsk> = {}): StoryboardAsk => ({ source: "idea", genre: "action", stylePackId: "cel", format: null, cameras: ["static", "push-in"], fields: planFieldRoom(null), limits: { min: 3, max: 45, durations: [], modelId: KLING }, ...over });

describe("how a kind of film is shot", () => {
  it("is asked of the genre, the style and the video model together", () => {
    expect(craftFor({ genre: "action", stylePackId: "cel", modelId: KLING })).toMatchObject({ angles: 10, bigMoves: true });
    expect(craftFor({ genre: "action", stylePackId: "cel", modelId: OTHER })).toMatchObject({ angles: 1, bigMoves: true });
    // Footage of a whole-body stunt warps on a model that is not known to hold one, and on this one it does not.
    expect(craftFor({ genre: "action", stylePackId: null, modelId: OTHER })).toMatchObject({ bigMoves: false });
    expect(craftFor({ genre: "action", stylePackId: null, modelId: KLING })).toMatchObject({ bigMoves: true });
  });
  it("is left to the step for every other genre, and for a style with no way of its own to fight", () => {
    for (const genre of ["drama", "comedy", "thriller", "romance", "documentary", "sci-fi", "commercial", null]) expect(craftFor({ genre, stylePackId: "cel", modelId: KLING }), String(genre)).toBeNull();
    for (const stylePackId of ["watercolor", "painterly", "clay", "pixel"]) expect(craftFor({ genre: "action", stylePackId, modelId: KLING }), stylePackId).toBeNull();
  });
});

it("a line of a fight is timed at the pace fights are spoken at until the film has a voice of its own", () => {
  const craft = craftFor({ genre: "action", stylePackId: "cel", modelId: KLING });
  expect(angleTiming(craft)).toEqual({ leastSec: 0.8, pace: 4 });
  expect(angleTiming(craft, 2.6)).toEqual({ leastSec: 0.8, pace: 2.6 });
  expect(angleTiming(null)).toEqual({ leastSec: 0.8, pace: null });
});

describe("the brief for a fight", () => {
  it("says what a shot is, and nowhere asks for a pose, a still camera or a last view", () => {
    for (const source of ["idea", "script", "text"] as const) {
      const said = storyboardSystem(ask({ source }));
      expect(said).toContain("up to 10 angles, about one for every 1.7 seconds, the exchanges long and the details short");
      expect(said).toContain('"angles":[{"sec"');
      // A raised hand and a staff, with nobody told which hand held it, was drawn as a man with three.
      expect(said).toContain("what every body is doing and which hand holds what");
      // A view of the empty place is one of a run's angles: a clip that starts from it never learns what anyone looks like.
      expect(said).toContain("a view of the place alone, or of one of them, is a later angle and never a shot of its own");
      for (const old of ["starting pose", "before anything has happened", "endState", "One simple move at most", "hardly any while someone speaks", "The camera only holds", "one speaker in each shot"]) expect(said, `${source}: ${old}`).not.toContain(old);
    }
  });
  it("makes a scene two clips when it needs more angles than the model's clip holds", () => {
    expect(storyboardSystem(ask({ source: "script" }))).toContain("So is one that needs more than 10 angles to show its blows: cut it in the middle of a move.");
  });
  it("opens and ends a shot on a move and never on someone talking, and its example does", () => {
    expect(storyboardSystem(ask({ source: "script" }))).toContain("no line starts in its first one or its last");
    const example = JSON.parse(storyboardSystem(ask()).split('"shots":').at(-1)!)[0] as { angles: Array<{ says?: string }> };
    expect(example.angles.some((angle) => angle.says)).toBe(true);
    for (const edge of [example.angles[0], example.angles.at(-1)]) expect(edge).not.toHaveProperty("says");
  });
  it("asks for the moves themselves and for the hit on the body, and its example shows both", () => {
    for (const modelId of [KLING, OTHER]) {
      const said = storyboardSystem(ask({ source: "script", limits: { min: 3, max: modelId === KLING ? 45 : 8, durations: [], modelId } }));
      expect(said, modelId).toContain("one angle holds three to five linked moves in their order");
      expect(said, modelId).toContain("The heaviest blow of each exchange is seen where it lands");
      expect(said, modelId).toContain("move by move in the order it is seen");
      // One wide angle was given ten events, the heaviest cut of the film among them.
      expect(said, modelId).toContain("and never more: what follows is the next angle");
      expect(said, modelId).toContain("the blows never do");
    }
    const example = JSON.parse(storyboardSystem(ask()).split('"shots":').at(-1)!)[0] as { angles: Array<{ sec: number; size: string; action: string }> };
    const exchange = example.angles.find((angle) => angle.action.split(";").length >= 4)!, details = example.angles.filter((angle) => angle.sec < 1);
    expect(exchange).toMatchObject({ size: "medium" });
    expect(exchange.sec).toBeGreaterThanOrEqual(2);
    expect(details.length).toBeGreaterThanOrEqual(2);
    // The blow that ends the exchange is seen on the body it lands on, near.
    expect(example.angles[example.angles.indexOf(exchange) + 1]).toMatchObject({ size: "close", action: expect.stringMatching(/lands in the side of its head/) });
  });
  it("says how many angles the seconds hold, so a scene is not cut into more than can be seen", () => {
    expect(storyboardSystem(ask({ source: "script" }))).toContain("about one for every 1.7 seconds of durationSec and at most 10");
    const scenes = [{ text: "Mara vaults the wall.\nMARA: \"Late.\"", durationSec: 6, cut: null, endState: null }] as never;
    const said = scriptPlanPrompt(scenes, [], ["static"], false, { genre: "action", stylePackId: "cel", limits: { min: 3, max: 45, modelId: KLING } });
    expect(said).toContain("Scene 1 (6 seconds in all, room for about 4 angles)");
    expect(said).toMatch(/\[2\] \(0\.\d s to say\) MARA: "Late\."/);
    // A long line is told, where it stands, to leave its speaker. A model whose clip is one view has nowhere to cut to.
    const long = [{ text: "MARA: \"You came a very long way to be thrown off my roof tonight.\"\nMara vaults the wall.", durationSec: 6, cut: null, endState: null }] as never;
    const briefed = (modelId: string) => scriptPlanPrompt(long, [], ["static"], false, { genre: "action", stylePackId: "cel", limits: { min: 3, max: 45, modelId } });
    expect(briefed(KLING)).toMatch(/\[1\] \(3\.\d s to say: starts in one angle and runs on over the next one\) MARA:/);
    expect(briefed(OTHER)).toMatch(/\[1\] \(3\.\d s to say\) MARA:/);
    // A film that is not a fight is told what its scenes hold as it always was.
    expect(scriptPlanPrompt(scenes, [], ["static"], false, { genre: "drama", stylePackId: "cel", limits: { min: 3, max: 45, modelId: KLING } })).toMatch(/Scene 1 \(at most 2 shots; 6 seconds in all, which its shots add up to\)\n  \[1\] Mara vaults the wall\.\n  \[2\] MARA: "Late\."/);
  });
  it("keeps a script's lines where its writer put them, and leaves the order of an idea to the planner", () => {
    for (const source of ["script", "text"] as const) expect(storyboardSystem(ask({ source })), source).toContain("it starts after what is written before it has been seen");
    expect(storyboardSystem(ask({ source: "idea" }))).not.toContain("it starts after what is written before it");
  });
  it("asks for one angle a clip where the model is not known to follow a list", () => {
    const said = storyboardSystem(ask({ limits: { min: 4, max: 8, durations: [4, 6, 8], modelId: OTHER } }));
    expect(said).toContain("So a shot here is one angle on one piece of the action.");
    expect(said).toContain("exactly one");
  });
  it("reaches the steps before the shots, the review and Improve", () => {
    const style = { genre: "action", stylePackId: "cel" }, limits = { min: 3, max: 45, modelId: KLING };
    expect(filmFacts(style, limits).join("\n")).toContain("Somebody is always moving.");
    // Careful's steps group a fight's beats into runs, and give nobody a shot for each of them.
    const story = { logline: "", treatment: "They fight.", tone: "", scenes: [], world: { places: [], wardrobe: [], props: [] } };
    expect(beatsPrompt("a duel", story, { runs: true }, [6, 11])).toContain("Its shots are runs of action that hold several beats each, and a film of this length has room for 6 to 11 of them");
    expect(beatsPrompt("a talk", story, {}, [6, 11])).toContain("Most beats get one shot of their own, so a film of this length has room for 6 to 11 of them");
    expect(shotsContext(story, [], true)).toContain("Beats that follow one another in one place are one run of action");
    expect(shotsContext(story, [])).toContain("A beat that needs two views is two shots");
    const craft = craftFor({ ...style, modelId: KLING });
    expect(shownRules(style, true, true, craft).join("\n")).toContain("Cut on the blow");
    const review = reviewPrompt([RUN], [], { words: null, motion: 200 }, { craft, keepWords: true });
    expect(review).toContain("An angle where anyone stands, poses, waits or only talks");
    expect(review).not.toContain("it opens on one view and ends on another");
  });
});

const RUN: PlannedShot = { prompt: "Mara runs at the giant.", durationSec: 6, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], cast: ["Mara", "Giant"], openState: "Mara frame-left mid-leap; the giant frame-right swinging.",
  beats: ["Mara is hurled past the giant, spinning, and drops to her knees frame-right", "The giant's fist fills the frame, still coming"],
  angles: [{ sec: 3, size: "wide", camera: "flying back with her", action: "Mara is hurled past the giant, spinning, and drops to her knees frame-right" }, { sec: 3, size: "extreme-close", camera: "shaking", action: "The giant's fist fills the frame, still coming" }] };

describe("a run of action in the free checks", () => {
  const ctx = { brief: "Mara fights a giant.", genre: "action", stylePackId: null, craft: { bigMoves: true }, limits: { min: 3, max: 45, durations: [] }, people: [{ name: "Mara" }, { name: "Giant" }] };
  it("keeps its moves, its angles, its sides and its length", () => {
    const { shots, fixes } = directShots([RUN], ctx);
    expect(shots[0]).toMatchObject({ angles: RUN.angles, durationSec: 6 });
    expect(shots[0]!.cameraPreset ?? null).toBeNull();
    expect(fixes.filter((row) => ["stunt", "side", "facing", "portrait", "pace", "still"].includes(row.kind))).toEqual([]);
    expect(directionLints([RUN], ctx).filter((row) => ["stunt", "side", "facing", "portrait", "pace", "still"].includes(row.kind))).toEqual([]);
    expect(planLints([RUN, RUN])).toEqual([]);
  });
  it("in one view, the same words are still made smaller on a medium that warps them", () => {
    const { angles: _angles, ...view } = RUN;
    expect(directShots([view], { ...ctx, craft: null }).fixes.some((row) => row.kind === "stunt")).toBe(true);
  });
  it("is corrected by the review angle by angle, with every line kept in one", () => {
    const spoken = { ...RUN, dialogue: [{ who: "Mara", line: "Missed." }] };
    const edits = parseReview('{"edits":[{"shot":1,"angles":[{"sec":2,"size":"medium","camera":"racing beside her","action":"Mara dives under the fist"},{"sec":4,"size":"wide","camera":"swinging round","action":"She comes up behind it","says":"Missed."}]}]}', 1)!;
    const [next] = applyPlanEdits([spoken], edits, { words: null, motion: 200, keepWords: true, fit: fitPromptLength });
    expect(next!.angles!.map((row) => row.says ?? [])).toEqual([[], ["Missed."]]);
    expect(next!.beats).toEqual(["Mara dives under the fist", "She comes up behind it"]);
  });
  it("is read from a planner's reply with its actions as the shot's own", () => {
    const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "x", durationSec: 6, angles: RUN.angles, cut: "hard" }] }));
    if ("error" in plan) throw new Error("unreadable");
    expect(plan.shots[0]).toMatchObject({ angles: RUN.angles, beats: RUN.beats });
  });
});
