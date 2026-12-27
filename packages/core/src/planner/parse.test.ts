import { describe, expect, it } from "vitest";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { predictionText } from "../provider/models.js";
import { parsePlan, plannerCameraIds, plannerSystem } from "./parse.js";
import { PLAN_FIELD_FLOORS, SHOT_ROOM_FLOOR, planFieldRoom, shotPromptRoom } from "./room.js";

const shot = {
  prompt: "A paper boat on rain-wet asphalt",
  durationSec: 4,
  cameraPreset: "push-in",
  mood: "",
  lighting: "",
  cut: "continue" as const,
  references: [],
};

/** An ad style that older projects still have: the one kind of film planned as single views. */
const ONE_VIEW = "talking-head";

describe("parsePlan", () => {
  it("parser strips one fence", () => {
    const text = "```json\n" + JSON.stringify({ shots: [shot] }) + "\n```";
    expect(parsePlan(text)).toEqual({ shots: [shot], story: "" });
  });

  it("parser drops an unknown camera", () => {
    const text = JSON.stringify({ shots: [{ ...shot, cameraPreset: "crash-zoom" }] });
    const parsed = parsePlan(text);
    expect(parsed).toEqual({ shots: [{ ...shot, cameraPreset: null }], story: "" });
  });

  it("reads every shot, action, line, person and place the planner wrote", () => {
    const row = { ...shot, beats: Array.from({ length: 6 }, (_, i) => `Action ${i + 1}`), dialogue: Array.from({ length: 5 }, (_, i) => ({ who: "Ada", line: `Line ${i + 1} ${"and on ".repeat(60)}`.trim() })) };
    const parsed = parsePlan(JSON.stringify({ shots: Array.from({ length: 44 }, (_, i) => ({ ...row, prompt: `Shot ${i + 1}` })), characters: Array.from({ length: 11 }, (_, i) => ({ name: `P${i}`, look: "tall" })), places: Array.from({ length: 11 }, (_, i) => ({ name: `Place ${i}`, setting: "a room" })) }));
    if ("error" in parsed) throw new Error("unreadable");
    expect(parsed.shots).toHaveLength(44);
    expect(parsed.shots[43]).toMatchObject({ prompt: "Shot 44", beats: row.beats, dialogue: row.dialogue });
    expect(parsed.characters).toHaveLength(11);
    expect(parsed.places).toHaveLength(11);
  });

  it("a shot of the writer's own text says which parts it shows and copies none of them", () => {
    const parsed = parsePlan(JSON.stringify({ shots: [{ durationSec: 4, from: { scene: 2, parts: [3, "1", 3, 0, "x"] } }, { durationSec: 4, start: 5 }, { durationSec: 4, from: { scene: 1 } }, { durationSec: 4 }] }));
    if ("error" in parsed) throw new Error("unreadable");
    expect(parsed.shots.map((row) => [row.prompt, row.from, row.paragraph])).toEqual([["", { scene: 2, parts: [1, 3] }, undefined], ["", undefined, 5], ["", { scene: 1, parts: [] }, undefined]]);
  });

  it("prose returns unreadable", () => {
    expect(parsePlan("here are some shots in a rainy city")).toEqual({ error: "unreadable" });
  });

  it("reads JSON after surrounding prose", () => {
    const text = "Here is the plan.\n" + JSON.stringify({ shots: [shot], story: "A boat." });
    expect(parsePlan(text)).toEqual({ shots: [shot], story: "A boat." });
  });

  it("reads JSON after a thinking prefix", () => {
    const text = predictionText(["Hmm {scratch}", "</think>", JSON.stringify({ shots: [shot], story: "A boat." })]);
    expect(parsePlan(text)).toEqual({ shots: [shot], story: "A boat." });
  });

  it("drops empty prompts and sub-one durations", () => {
    const text = JSON.stringify({
      shots: [
        { prompt: "   ", durationSec: 4, cameraPreset: "static", references: [] },
        { prompt: "Keep", durationSec: 0.4, cameraPreset: "static", references: [] },
        { prompt: "Keep this", durationSec: 3.6, cameraPreset: "static", references: [] },
      ],
    });
    expect(parsePlan(text)).toEqual({
      shots: [{ prompt: "Keep this", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [] }],
      story: "",
    });
  });

  it("parser reads mood lighting and cut", () => {
    const text = JSON.stringify({
      story: "A paper boat finds the sea.",
      shots: [{ ...shot, mood: "quiet", lighting: "neon rain", cut: "hard" }],
    });
    expect(parsePlan(text)).toEqual({
      shots: [{ ...shot, mood: "quiet", lighting: "neon rain", cut: "hard" }],
      story: "A paper boat finds the sea.",
    });
  });

  it("parser cameras come from CAMERA_PRESETS", () => {
    const ids = plannerCameraIds();
    expect(ids).toEqual(CAMERA_PRESETS.map((row) => row.id));
    const views = (cameras: string[]) => plannerSystem(cameras, { limits: null, format: ONE_VIEW });
    expect(views(ids)).toContain(ids[0]!);
    // Only the moves offered are offered, and the example uses no other.
    expect(views(["only-cam"])).toContain("cameraPreset: one of only-cam.");
    expect(views(["only-cam"])).not.toContain('"push-in"');
    expect(views(["static", "push-in"])).toContain('"cameraPreset":"push-in"');
    // In a film cut inside its clips every angle says its own camera, and no pick stands for all of them.
    expect(plannerSystem(["only-cam"], { limits: null })).not.toMatch(/cameraPreset|only-cam/);
    const parsed = parsePlan(JSON.stringify({ shots: [{ ...shot, cameraPreset: "push-in" }] }), ["only-cam"]);
    expect(parsed).toEqual({ shots: [{ ...shot, cameraPreset: null }], story: "" });
  });
});


describe("planner extras", () => {
  const shot = (extra: Record<string, unknown>) => JSON.stringify({ story: "", shots: [{ prompt: "A boat", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], ...extra }] });
  it("keeps known framing and lens and trims blocking", () => {
    const out = parsePlan(shot({ framing: "close-up", lens: "35MM", blocking: "x".repeat(300), endState: "The boat rests." }));
    if ("error" in out) throw new Error("unreadable");
    expect(out.shots[0]).toMatchObject({ framing: "close-up", lens: "35mm", endState: "The boat rests." });
    expect(out.shots[0]!.blocking).toHaveLength(PLAN_FIELD_FLOORS.blocking);
  });
  it("how a line is said is kept whole when the model has room for it, and ends on a whole phrase when it has not", () => {
    const delivery = "He sets the jar on the table before he speaks, holds one beat after the first sentence, then turns to the camera and adds the second thought with a small tired smile.";
    const said = (room?: number) => { const out = parsePlan(shot({ dialogue: [{ who: "Emeka", line: "It works.", delivery }] }), undefined, room); if ("error" in out) throw new Error("unreadable"); return out.shots[0]!.dialogue![0]!.delivery!; };
    expect(said(2500)).toBe(delivery);
    expect(said()).toBe("He sets the jar on the table before he speaks, holds one beat after the first sentence");
  });
  it("drops unknown ids and parses an old plan unchanged", () => {
    const out = parsePlan(shot({ framing: "dutch-tilt", lens: "14mm" }));
    if ("error" in out) throw new Error("unreadable");
    expect(out.shots[0]).not.toHaveProperty("framing");
    expect(out.shots[0]).not.toHaveProperty("lens");
    const old = parsePlan(shot({}));
    if ("error" in old) throw new Error("unreadable");
    expect(Object.keys(old.shots[0]!).sort()).toEqual(["cameraPreset", "cut", "durationSec", "lighting", "mood", "prompt", "references"]);
  });
});


describe("planner motion", () => {
  it("reads a motion line, shortened to its limit at a whole word", () => {
    const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "p", durationSec: 4, motion: `He turns left. ${"x".repeat(400)}` }] }));
    if ("error" in plan) throw new Error("unreadable");
    // The rest is one unbroken run longer than the field: it is left out whole, never cut part-way.
    expect(plan.shots[0]!.motion).toBe("He turns left.");
    const long = parsePlan(JSON.stringify({ shots: [{ prompt: "p", durationSec: 4, motion: "He turns left and walks on. ".repeat(40) }] }));
    if ("error" in long) throw new Error("unreadable");
    expect(long.shots[0]!.motion!.length).toBeLessThanOrEqual(PLAN_FIELD_FLOORS.motion);
    expect(long.shots[0]!.motion!.length).toBeGreaterThan(PLAN_FIELD_FLOORS.motion - 28);
    expect(long.shots[0]!.motion!.endsWith("walks on.")).toBe(true);
  });

  it("asks for what happens as the actions in order, which are the movement the clip plays", () => {
    expect(plannerSystem(["static"], { limits: null, format: ONE_VIEW })).toContain("This is all the movement the clip plays. Each takes about 1.5 seconds, so a 5-second shot holds 3 at most");
    // A style that moves in small held steps reads fewer in the same time.
    expect(plannerSystem(["static"], { limits: null, format: ONE_VIEW, stylePackId: "clay" })).toContain("Each takes about 2 seconds, so a 5-second shot holds 2 at most");
  });
});

describe("planner craft rules and place", () => {
  it("keeps an empty cast, which means nobody is in the shot", () => {
    const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "River.", durationSec: 4, cast: [] }, { prompt: "Two.", durationSec: 4 }] }));
    if ("error" in plan) throw new Error("unreadable");
    expect(plan.shots[0]!.cast).toEqual([]);
    expect(plan.shots[1]).not.toHaveProperty("cast");
  });

  it("reads the one place the short is set in, only when its setting is written", () => {
    const set = parsePlan(JSON.stringify({ scene: { setting: "turquoise river between stone cliffs", colours: "cyan, cobalt" }, shots: [{ prompt: "p", durationSec: 4 }] }));
    if ("error" in set) throw new Error("unreadable");
    expect(set.scene).toEqual({ setting: "turquoise river between stone cliffs", lighting: "", props: "", colours: "cyan, cobalt", camera: "" });
    const empty = parsePlan(JSON.stringify({ scene: { setting: " " }, shots: [{ prompt: "p", durationSec: 4 }] }));
    if ("error" in empty) throw new Error("unreadable");
    expect(empty).not.toHaveProperty("scene");
  });

  it("asks for the prompt order, no contradictions, simple timed camera moves, and a size that leaves room for the app's lines", () => {
    const text = plannerSystem(["static"], { limits: { min: 4, max: 15, promptMax: 1000 }, format: ONE_VIEW });
    expect(text).toContain("who or what (the subject), what it does, where, the mood and light, then the camera");
    expect(text).toContain("Never contradict yourself");
    expect(text).toContain("say how long it lasts");
    expect(text).toContain(`under ${planFieldRoom(shotPromptRoom(1000)).words} characters`);
    expect(plannerSystem(["static"], { limits: { min: 4, max: 15, promptMax: 4000 }, format: ONE_VIEW })).toContain(`under ${planFieldRoom(shotPromptRoom(4000)).words} characters`);
    // Where the angles say what happens, the shot's own words leave them room, and both grow with the model.
    const sized = (promptMax: number) => Number(/Keep every shot prompt under (\d+) characters/.exec(plannerSystem(["static"], { limits: { min: 4, max: 15, promptMax } }))![1]);
    expect(sized(4000)).toBeLessThan(planFieldRoom(shotPromptRoom(4000)).words!);
    expect(sized(1000)).toBeLessThan(sized(2500)); expect(sized(2500)).toBeLessThan(sized(4000));
    // A model with room for pages is given no figure: a figure reads as a target.
    expect(plannerSystem(["static"], { limits: { min: 4, max: 15, promptMax: 52_000 } })).not.toMatch(/Keep every shot prompt under/);
    // A model that lists no limit gets the named fallback, the same one the send path uses.
    expect(plannerSystem(["static"], { limits: { min: 4, max: 15 }, format: ONE_VIEW })).toContain(`under ${planFieldRoom(shotPromptRoom(null)).words} characters`);
    expect(shotPromptRoom(100)).toBe(SHOT_ROOM_FLOOR);
  });

  it("plays to the model the video will be made with", () => {
    expect(plannerSystem(["static"], { limits: { min: 3, max: 30, modelId: "kwaivgi/kling-v4.0" } })).toContain("cinematic motion and character acting");
    expect(plannerSystem(["static"], { limits: { min: 4, max: 15, modelId: "bytedance/seedance-2.0" } })).toContain("takes one camera move to an angle");
    expect(plannerSystem(["static"], { limits: { min: 4, max: 15, modelId: "bytedance/seedance-2.0" }, format: ONE_VIEW })).toContain("product shots, environments");
    expect(plannerSystem(["static"], { limits: { min: 4, max: 8, modelId: "google/veo-3.1" } })).toContain("say who speaks and how");
    expect(plannerSystem(["static"], { limits: { min: 4, max: 8, modelId: "google/veo-3.1" }, format: ONE_VIEW })).toContain("lip-sync");
    expect(plannerSystem(["static"], { limits: { min: 4, max: 8, modelId: "alibaba/wan-3.0/reference-to-video" } })).not.toContain("strongest at");
  });

  it("tells an idea plan the exact lengths a model lists, and its longest", () => {
    const listed = plannerSystem(["static"], { limits: { min: 4, max: 8, durations: [4, 6, 8] } });
    expect(listed).toContain("only makes shots of 4, 6, 8 seconds");
    expect(listed).toContain("split into two shots");
    expect(plannerSystem(["static"], { limits: { min: 4, max: 15 } })).toContain("or longer than 15");
  });

  it("tells an idea plan the model's shortest shot and the shot rules, and leaves them out of a script plan", () => {
    const idea = plannerSystem(["static"], { limits: { min: 4, max: 15 } });
    expect(idea).toContain("never plan a shot shorter than 4 seconds");
    expect(idea).toContain("Everybody keeps their own side of the frame");
    const views = plannerSystem(["static"], { limits: { min: 4, max: 15 }, format: ONE_VIEW });
    expect(views).toContain("Use hard by default");
    expect(views).toContain("Keep each person on their own side of the frame");
    expect(plannerSystem(["static"], { limits: null })).not.toContain("shorter than");
    expect(plannerSystem(["static"])).not.toContain("Plan as many shots as the story needs");
  });
});
