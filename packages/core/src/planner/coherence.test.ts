import { describe, expect, it } from "vitest";
import { castByWords, coherentShots, oneCamera, onlyHeard, presence, shotIncoherence, SHOT_INVARIANTS, sizeInWords, type CoherenceContext } from "./coherence.js";
import { directShots, type DirectionContext } from "./direct.js";
import { parsePlan, type PlannedShot } from "./parse.js";
import { SOAP_AFTER, SOAP_AFTER_PEOPLE, SOAP_BRIEF, SOAP_FOURTH, SOAP_FOURTH_PEOPLE, SOAP_PLAN, SOAP_THIRD, SOAP_THIRD_PEOPLE } from "./direct.fixture.js";
import { CAST_PLAN_JSON, LONG_LINE_PLAN_JSON, OVER_LIMIT_PLAN_JSON, PLACES_PLAN_JSON, PRODUCT_PLAN_JSON, VALID_PLAN_JSON } from "../provider/fake/scenarios.js";

const shot = (over: Partial<PlannedShot>): PlannedShot => ({ prompt: "Maya walks in.", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], ...over });

/** The fixes, then the check, the way the plan worker runs them: the people it knows plus whoever the fixes found. */
function settle(shots: readonly PlannedShot[], ctx: DirectionContext) {
  const fixed = directShots(shots, ctx);
  const check: CoherenceContext = { keepWords: ctx.keepWords, keepLengths: ctx.keepLengths, limits: ctx.limits, ...(ctx.people ? { people: [...ctx.people, ...fixed.characters] } : {}) };
  return { ...fixed, left: shotIncoherence(fixed.shots, check), check };
}
const before = (shots: readonly PlannedShot[], people?: ReadonlyArray<{ name: string }>) => shotIncoherence(shots, people ? { people } : {});

it("someone whose voice carries on over another angle of a run is still in it, and only a voice in any other shot is not", () => {
  const over = { prompt: "Maya vaults the wall. Kai turns; Maya's voice carries across the roof.", cast: ["Maya", "Kai"] };
  expect(presence(shot({ ...over, angles: [{ sec: 1, action: "Maya vaults the wall" }, { sec: 1, action: "Kai turns; Maya's voice carries across the roof" }] }), "Maya")).toBe("seen");
  expect(presence(shot(over), "Maya")).toBe("off");
  expect(presence(shot({ prompt: "Kai turns; Maya's voice carries across the roof.", angles: [{ sec: 1, action: "Kai turns" }] }), "Maya")).toBe("off");
});

describe("the invariants", () => {
  it("are a written list, each with a name the check reports", () => {
    expect(SHOT_INVARIANTS.map(([id]) => id)).toEqual(["camera", "cast", "single", "size", "listener", "speaker", "recipe", "end", "people", "timing", "side", "facing", "shoulder"]);
    for (const [, line] of SHOT_INVARIANTS) expect(line.length).toBeGreaterThan(30);
  });
});

describe("four recorded plans of one brief", () => {
  const story = { brief: SOAP_BRIEF, hasScene: true };
  const plans: Array<[string, PlannedShot[], DirectionContext]> = [
    ["the first plan", SOAP_PLAN, story],
    ["the second", SOAP_AFTER, { ...story, genre: "comedy", people: SOAP_AFTER_PEOPLE }],
    ["the third", SOAP_THIRD, { ...story, genre: "comedy", people: SOAP_THIRD_PEOPLE }],
    ["the fourth", SOAP_FOURTH, { ...story, genre: "comedy", people: SOAP_FOURTH_PEOPLE }],
  ];

  it.each(plans)("%s has no shot saying two things after the fixes, and fixing it again changes nothing", (_name, shots, ctx) => {
    const { shots: fixed, left, check } = settle(shots, ctx);
    expect(left).toEqual([]);
    expect(fixed).toHaveLength(shots.length);
    expect(fixed.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line })))).toEqual(shots.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line }))));
    expect(coherentShots(fixed, check).repairs).toEqual([]);
    expect(settle(fixed, ctx).left).toEqual([]);
  });

  it("the fourth plan, as saved, breaks them: a push in beside 'camera still', a pick against its words, a padded cast", () => {
    const broken = before(SOAP_FOURTH, SOAP_FOURTH_PEOPLE);
    const at = (n: number) => broken.filter((row) => row.shot === n).map((row) => row.invariant);
    expect(at(5)).toContain("camera");
    expect(at(9)).toContain("camera");
    expect(at(13)).toContain("single");
    expect(broken.length).toBeGreaterThanOrEqual(5);
  });

  it("the shot whose words say the camera is still has a still pick and no moving recipe", () => {
    const five = settle(SOAP_FOURTH, plans[3]![2]).shots[4]!;
    expect(five.prompt).toContain("camera still");
    expect(five.cameraPreset).toBe("static");
    expect(five.cameraMotion).toBe("static");
    expect(five.recipe).toBeUndefined();
  });

  it("a move the fixes add takes 'camera still' out of the words", () => {
    const eight = Array.from({ length: 8 }, (_, i) => shot({ prompt: `Maya walks to stall ${i + 1}, bright light, camera still.`, cast: ["Maya"], motion: "Maya walks over.", cameraMotion: "static", recipe: "locked-off", purpose: "Next stall" }));
    const { shots, left } = settle(eight, { brief: "x", hasScene: true });
    const moved = shots.filter((row) => row.cameraPreset === "push-in");
    expect(moved).toHaveLength(1);
    expect(moved[0]!.prompt).not.toMatch(/camera still/);
    expect(moved[0]!.recipe).toBeUndefined();
    expect(shots.filter((row) => row.cameraPreset === "static").every((row) => /camera still/.test(row.prompt) && row.recipe === "locked-off")).toBe(true);
    expect(left).toEqual([]);
  });

  it("nobody the words call off screen is in a cast, and a face that fills the frame is one person", () => {
    const { shots } = settle(SOAP_FOURTH, plans[3]![2]);
    for (const row of shots) for (const who of row.cast ?? []) expect(presence(row, who), `${who} in "${row.prompt.slice(0, 50)}"`).not.toBe("off");
    expect(shots[12]!.cast).toEqual(["Rosa"]);
    expect(shots[4]!.cast).toEqual(["Rosa"]);
    // Every listener the fixes add is written into the shot, on their own side.
    for (const row of shots.filter((r) => /Seen over/.test(r.blocking ?? ""))) {
      const who = /Seen over (\w+)'s shoulder/.exec(row.blocking!)![1]!;
      expect(row.cast).toContain(who);
      expect(presence(row, who)).toBe("seen");
      expect(row.blocking).toContain(who === "Miguel" ? "frame-left edge" : "frame-right edge");
      expect(sizeInWords(row.prompt)).not.toBe("close");
    }
    // The count is of what the words show: half or fewer of the shots with people are one person alone.
    const withPeople = shots.filter((row) => (row.cast ?? []).length > 0);
    expect(withPeople.filter((row) => row.cast!.length === 1).length).toBeLessThanOrEqual(Math.floor(withPeople.length / 2));
  });

  it("the picks agree with their words: a pan right is a pan right", () => {
    const { shots } = settle(SOAP_FOURTH, plans[3]![2]);
    expect(shots[8]!.cameraPreset).toBe("pan-right");
    expect(shots[1]!.cameraPreset).toBe("pan-left");
    expect(settle(SOAP_THIRD, plans[2]![2]).shots[1]!.cameraPreset).toBe("pan-right");
  });
});

describe("the fake planner's plans", () => {
  it.each([["a plan", VALID_PLAN_JSON], ["a plan over the cap", OVER_LIMIT_PLAN_JSON], ["a plan that invents a person", CAST_PLAN_JSON], ["a product plan", PRODUCT_PLAN_JSON], ["a plan in several places", PLACES_PLAN_JSON], ["a plan with a long line", LONG_LINE_PLAN_JSON]])("%s is coherent after the fixes", (_name, json) => {
    const plan = parsePlan(json);
    if ("error" in plan) throw new Error("unreadable");
    const people = [...(plan.characters ?? []), ...plan.shots.flatMap((row) => row.cast ?? []).map((name) => ({ name }))];
    expect(settle(plan.shots, { brief: "x", hasScene: true, people }).left).toEqual([]);
  });
});

describe("edge cases", () => {
  const two = [{ name: "Ada", look: "30s, red coat" }, { name: "Ben", look: "40s, grey suit" }];
  const one = (row: Partial<PlannedShot>, ctx: Partial<DirectionContext> = {}) => { const out = settle([shot(row)], { brief: "x", hasScene: true, people: two, ...ctx }); expect(out.left).toEqual([]); return out.shots[0]!; };

  it("two speakers in one close shot stay two, and nobody is added", () => {
    const out = one({ prompt: "Close shot of Ada and Ben, heads together.", shotType: "close", cast: ["Ada", "Ben"], dialogue: [{ who: "Ada", line: "Now?" }, { who: "Ben", line: "Now." }] });
    expect(out.cast).toEqual(["Ada", "Ben"]);
    expect(out.blocking ?? "").not.toMatch(/Seen over/);
  });

  it("a voice from off screen is heard, not cast", () => {
    const out = one({ prompt: "Medium shot of Ada at the door, listening. Ben's voice comes from off screen.", cast: ["Ada", "Ben"], dialogue: [{ who: "Ben", line: "Is anyone there?" }] });
    expect(out.cast).toEqual(["Ada"]);
    expect(one({ prompt: "Ada stares camera-left at Ben offscreen.", cast: ["Ada", "Ben"] }).cast).toEqual(["Ada"]);
  });

  it("a shot with nobody has nobody in its cast", () => {
    expect(one({ prompt: "Wide shot of the empty street at dawn, no people visible.", shotType: "wide", cast: ["Ada"] }).cast).toEqual([]);
  });

  it("an object insert keeps its framing and takes the size its words give", () => {
    const out = one({ prompt: "Close shot of a brass key on the table.", framing: "insert", shotType: "medium", cast: [] });
    expect([out.framing, out.shotType]).toEqual(["insert", "close"]);
  });

  it("a twin becomes a second person with a look", () => {
    const out = settle([shot({ prompt: "Wide shot: Ada frame-left; a man, Carl, identical to Ben, leans in the doorway frame-right.", shotType: "wide", cast: ["Ada"], dialogue: [{ who: "Carl", line: "Evening." }] })], { brief: "x", hasScene: true, people: two });
    expect(out.left).toEqual([]);
    expect(out.characters).toEqual([{ name: "Carl", look: "40s, grey suit" }]);
    expect(out.shots[0]!.cast).toEqual(["Ada", "Carl"]);
    expect(out.shots[0]!.prompt).not.toMatch(/identical/);
  });

  it("a script shot keeps its words and its length, and its fields follow its words", () => {
    const words = "Close-up. Ada reads the letter, camera still. Ben waits off-screen.";
    const out = one({ prompt: words, durationSec: 9, shotType: "medium", cast: ["Ada", "Ben"], cameraPreset: "push-in", cameraMotion: "push in", recipe: "lean-in" }, { keepWords: true });
    expect(out.prompt).toBe(words);
    expect(out.durationSec).toBe(9);
    expect([out.cameraPreset, out.shotType, out.cast, out.recipe]).toEqual(["static", "close", ["Ada"], undefined]);
  });

  it("a music-video shot keeps its length, and a move said to outlast it is cut to it", () => {
    const out = one({ prompt: "The singer on the roof at dawn, the camera orbits left over 12 seconds.", durationSec: 8, cast: [], cameraPreset: "static" }, { format: "music-video", keepLengths: true, people: [] });
    expect(out.durationSec).toBe(8);
    expect(out.cameraPreset).toBe("orbit-left");
    expect(out.prompt).toContain("over 8 seconds");
  });

  it("a product shot keeps the product and its framing", () => {
    const out = one({ prompt: "The bottle turns on a plinth as the camera orbits right.", framing: "product", cast: ["the bottle"], cameraPreset: "static", cameraMotion: "static" }, { format: "product-demo", people: [{ name: "the bottle" }] });
    expect([out.framing, out.cast, out.cameraPreset]).toEqual(["product", ["the bottle"], "orbit-right"]);
  });

  it("a staged recipe that fits is kept, and one that does not is taken off", () => {
    expect(one({ prompt: "Wide shot: Ada shoves Ben, who falls backwards onto the mat.", shotType: "wide", cast: ["Ada", "Ben"], recipe: "fall" }).recipe).toBe("fall");
    expect(one({ prompt: "Medium shot of Ada and Ben at the table.", cast: ["Ada", "Ben"], recipe: "two-shot-push", cameraPreset: "push-in", cameraMotion: "push in over 4 seconds" }).recipe).toBe("two-shot-push");
    expect(one({ prompt: "Ada sits and reads.", cast: ["Ada"], recipe: "fall" }).recipe).toBeUndefined();
    expect(one({ prompt: "Ada walks the corridor as the camera tracks back.", cast: ["Ada"], recipe: "locked-off", cameraPreset: "pull-out" }).recipe).toBeUndefined();
  });

  it("a still pick beside words that move takes the move", () => {
    const out = one({ prompt: "Ada crosses the hall.", cast: ["Ada"], cameraPreset: "static", cameraMotion: "pull back to reveal the room" });
    expect(out.cameraPreset).toBe("pull-out");
  });

  it("where someone holds still is not a still camera, and keeps every word", () => {
    const stays = { prompt: "Juno stands beside the covered bowl as the camera pushes in.", cast: ["Juno"], cameraPreset: "push-in", cameraMotion: "push in", motion: "Juno looks toward the camera still resting both hands on the table.", endState: "Juno holds still frame-left beside the risen bowl frame-right." };
    const kept = one(stays);
    expect(kept).toMatchObject({ cameraPreset: "push-in", motion: stays.motion, endState: stays.endState });
    expect(one({ ...stays, endState: "The view narrows frame-right, still frame-left on her." }).endState).toBe("The view narrows frame-right, still frame-left on her.");
    for (const said of ["Juno waits, camera still.", "Juno waits in a still frame.", "The camera holds still on Juno."]) expect(oneCamera(shot({ prompt: said, cast: ["Juno"], cameraPreset: "push-in" })), said).toMatchObject({ still: true });
    expect(oneCamera(shot({ prompt: "Juno holds still camera-left.", cast: ["Juno"], cameraPreset: "push-in" }))).toMatchObject({ still: false });
  });

  it("camera words are kept whole up to a phrase, never cut inside a word", () => {
    const cameraMotion = "walks backward at eye level at the pace of the two of them, keeping the cart and the door behind them in the frame";
    expect(oneCamera(shot({ prompt: "Juno pushes the cart.", cast: ["Juno"], cameraPreset: null, cameraMotion: `tracks and ${cameraMotion}` })).cameraMotion).toBe(`tracks and ${cameraMotion}`);
  });

  it("a move pick beside words that say still is still", () => {
    expect(one({ prompt: "Ada waits by the lift, camera still.", cast: ["Ada"], cameraPreset: "push-in", cameraMotion: "static" }).cameraPreset).toBe("static");
    // A pick with no camera words at all is kept, and its words are written.
    expect(oneCamera(shot({ cameraPreset: "push-in" }))).toMatchObject({ cameraPreset: "push-in", still: false });
  });

  it("a person named only in how the shot ends is in its cast", () => {
    expect(one({ prompt: "Medium shot of Ada waiting at the door.", cast: ["Ada"], endState: "Ben stands beside Ada in the doorway." }).cast).toEqual(["Ada", "Ben"]);
  });

  it("who the words show: a look at someone is not that person in frame; a part of them is", () => {
    const names = ["Ada", "Ben"];
    expect(castByWords(shot({ prompt: "Ada points camera-right at Ben.", cast: ["Ada"] }), names)).toEqual(["Ada"]);
    expect(castByWords(shot({ prompt: "Ada frame-left, the back of Ben's head in the foreground.", cast: ["Ada"] }), names)).toEqual(["Ada", "Ben"]);
    expect(castByWords(shot({ prompt: "Ada leans on Ben's truck.", cast: ["Ada"] }), names)).toEqual(["Ada"]);
    // In a wide shot someone only looked at may well be in frame: the cast the planner gave is kept.
    expect(castByWords(shot({ prompt: "Wide shot: Ada waves at Ben.", cast: ["Ada", "Ben"] }), names)).toEqual(["Ada", "Ben"]);
  });
});

it("a storyteller who is only heard is nobody of the shot, and whoever speaks in it is", () => {
  const race: PlannedShot = { prompt: "A long-legged HARE skids to a stop.\nHERON (V.O.): The tortoise cheated.", durationSec: 4, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], dialogue: [{ who: "Heron", line: "The tortoise cheated." }], angles: [{ sec: 4, action: "The Hare skids to a stop" }] };
  expect(onlyHeard(race, "Heron")).toBe(true);
  expect(onlyHeard({ ...race, cast: ["Hare"] }, "Hare")).toBe(false);
  // Seen in an angle, or listed in the first frame, they are there whatever the mark beside their line.
  expect(onlyHeard({ ...race, angles: [{ sec: 4, action: "Far below, the Heron looks up" }] }, "Heron")).toBe(false);
  expect(onlyHeard({ ...race, openPeople: ["Hare", "Heron"] }, "Heron")).toBe(false);
  // With no such mark, the plan's own list of who is in the shot says it; without a list, a speaker is taken to be there.
  const said = { ...race, prompt: "The Hare skids to a stop." };
  expect(onlyHeard({ ...said, cast: ["Hare"] }, "Heron")).toBe(true);
  expect(onlyHeard(said, "Heron")).toBe(false);
  expect(onlyHeard({ ...said, dialogue: [{ who: "Heron", line: "The tortoise cheated.", delivery: "voice-over, a low croak" }] }, "Heron")).toBe(true);
  // Somebody who only looks away while they speak is there.
  for (const delivery of ["quick, glancing off camera", "to somebody off screen"]) expect(onlyHeard({ ...said, dialogue: [{ who: "Heron", line: "The tortoise cheated.", delivery }] }, "Heron"), delivery).toBe(false);
  // A word that is also their name puts nobody in the shot, and their name does.
  const tells = (who: string, action: string) => onlyHeard({ ...said, prompt: `${action}.`, cast: [], dialogue: [{ who, line: "Nobody came that year." }], angles: [{ sec: 4, action }] }, who);
  for (const [who, action] of [["Mark", "Her thumb rubs at a mark on the glass"], ["Rose", "A rose drops its last petal on the table"], ["Storm", "The storm tears the awning off the shop"]] as const) expect(tells(who, action), action).toBe(true);
  for (const [who, action] of [["Mark", "Mark rubs at the glass"], ["Rose", "The door opens and Rose comes in"]] as const) expect(tells(who, action), action).toBe(false);
});
