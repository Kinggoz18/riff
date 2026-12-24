import { describe, expect, it } from "vitest";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { LOOK_PRESETS } from "../looks/presets.js";
import { layoutClause, MOTION_LINE, resolveProfile } from "../harness/profiles/index.js";
import { VIDEO_PROMPT_MAX } from "../jobs/limits.js";
import { parsePlan, plannerSystem } from "./parse.js";
import { PLAN_FIELD_FLOORS, planFieldRoom, runFieldRoom, shotPromptReserve, shotPromptRoom, SHOT_ROOM_FLOOR } from "./room.js";

// A family that takes a layout clip, and one id no family matches.
const LAYOUT_MODEL = "minimax/h3-max/3d-to-video";
const PLAIN_MODEL = "acme/unknown-video";

describe("the room a planned shot may use follows the model", () => {
  it("grows one for one with the model's limit, with no ceiling", () => {
    for (const id of [PLAIN_MODEL, LAYOUT_MODEL]) {
      const at = (max: number) => shotPromptRoom(max, id);
      expect(at(2000)).toBeGreaterThan(at(1000));
      expect(at(4000)).toBeGreaterThan(at(2000));
      expect(at(4000) - at(2000)).toBe(2000);
      expect(at(40_000) - at(4000)).toBe(36_000);
    }
  });

  it("never drops under the floor", () => {
    expect(shotPromptRoom(100, PLAIN_MODEL)).toBe(SHOT_ROOM_FLOOR);
    expect(SHOT_ROOM_FLOOR).toBe(250);
  });

  it("uses the named fallback only when the model lists no limit", () => {
    expect(shotPromptRoom(null, PLAIN_MODEL)).toBe(shotPromptRoom(VIDEO_PROMPT_MAX, PLAIN_MODEL));
    expect(shotPromptRoom(undefined)).toBe(shotPromptRoom(VIDEO_PROMPT_MAX));
    expect(shotPromptRoom(0)).toBe(shotPromptRoom(VIDEO_PROMPT_MAX));
  });

  it("reserves what the app adds, worked out from those parts", () => {
    const longest = (rows: readonly { phrase: string }[]) => Math.max(...rows.map((row) => row.phrase.length));
    const plain = shotPromptReserve(PLAIN_MODEL);
    expect(plain).toBeGreaterThan(longest(CAMERA_PRESETS) + longest(LOOK_PRESETS));
    // A model that takes a layout clip also gets the layout sentence and the motion line.
    const layout = resolveProfile(LAYOUT_MODEL).layout;
    const extra = Math.max(layoutClause(layout, false).length, layoutClause(layout, true).length) + 1 + MOTION_LINE.length + 1;
    expect(shotPromptReserve(LAYOUT_MODEL) - plain).toBe(extra);
  });

  it("shares one room between a shot's words and its direction lines, and grows them with the room", () => {
    for (const max of [1000, 2000, 4000, 8000]) {
      const room = shotPromptRoom(max, PLAIN_MODEL);
      const f = planFieldRoom(room);
      // Words, motion, blocking and how it ends, with their labels, fit inside the room the send path fits the shot to.
      const stored = f.words! + " Lens: 85mm.".length + ` Motion: ${"x".repeat(f.motion)}.`.length + ` Blocking: ${"x".repeat(f.blocking)}.`.length + ` Ends with: ${"x".repeat(f.blocking)}.`.length;
      expect(stored).toBeLessThanOrEqual(room);
    }
    const small = planFieldRoom(shotPromptRoom(1000, PLAIN_MODEL));
    const large = planFieldRoom(shotPromptRoom(4000, PLAIN_MODEL));
    for (const key of ["words", "motion", "blocking", "beat", "sound", "visual", "delivery"] as const) expect(large[key]!).toBeGreaterThan(small[key]!);
    // Fields kept outside the shot's text never shrink below today's sizes.
    expect(small.beat).toBe(PLAN_FIELD_FLOORS.beat);
    expect(small.sound).toBe(PLAN_FIELD_FLOORS.sound);
    expect(small.delivery).toBe(PLAN_FIELD_FLOORS.delivery);
  });

  it("keeps today's field sizes when no room is given", () => {
    expect(planFieldRoom(null)).toEqual({ words: null, ...PLAN_FIELD_FLOORS });
  });
});

describe("the planner hears the model-sized room", () => {
  it("states the room in its rule line", () => {
    for (const max of [1000, 2000, 4000]) {
      // A shot of one view. How the room is shared out over angles is below.
      const system = plannerSystem(["static"], { limits: { min: 4, max: 15, promptMax: max, modelId: LAYOUT_MODEL }, format: "talking-head" });
      const { words, blocking } = planFieldRoom(shotPromptRoom(max, LAYOUT_MODEL));
      expect(system).toContain(`Keep every shot prompt under ${words} characters`);
      // The first and the last frame are given a size while it could bind; with room for a paragraph, a figure would only read as a target.
      if (blocking <= 400) expect(system).toContain(`openState (under ${blocking} characters)`);
      else expect(system).toContain("- openState:");
    }
  });

  it("keeps longer fields when the room is larger, and old plans parse as before", () => {
    const long = "He turns left, then walks to the window and stops. ".repeat(80);
    const text = JSON.stringify({ shots: [{ prompt: "A man", durationSec: 4, motion: long, blocking: long, sound: long, beats: [long] }] });
    const room = shotPromptRoom(4000, PLAIN_MODEL);
    const wide = parsePlan(text, undefined, room);
    const plain = parsePlan(text);
    if ("error" in wide || "error" in plain) throw new Error("unreadable");
    // Each field is filled to its size less at most one sentence: it ends where a sentence does, never inside a word.
    const filled = (text: string, size: number) => { expect(text.length).toBeLessThanOrEqual(size); expect(text.length).toBeGreaterThan(size - 51); expect(text.endsWith("stops.")).toBe(true); };
    filled(wide.shots[0]!.motion!, planFieldRoom(room).motion);
    filled(plain.shots[0]!.motion!, PLAN_FIELD_FLOORS.motion);
    filled(plain.shots[0]!.blocking!, PLAN_FIELD_FLOORS.blocking);
    expect(wide.shots[0]!.motion!.length).toBeGreaterThan(plain.shots[0]!.motion!.length);
  });
});

describe("the sizes of a shot told angle by angle", () => {
  it("leave the angles room on a model with a short prompt, and change nothing where there is room for pages", () => {
    const short = shotPromptRoom(2_500, "fal-ai/kling-video/o3/standard/reference-to-video"), sized = planFieldRoom(short), run = runFieldRoom(sized, short, 6);
    expect(run.words!).toBeLessThan(sized.words!);
    // Six angles, each with its clock and its camera, the words and the first frame fit in the room together.
    expect(run.words! + run.blocking + 6 * (run.beat + 80)).toBeLessThanOrEqual(short);
    const long = shotPromptRoom(52_000, "kwaivgi/kling-v4.5-preview");
    expect(runFieldRoom(planFieldRoom(long), long, 9)).toEqual(planFieldRoom(long));
    expect(runFieldRoom(planFieldRoom(null), null, 9)).toEqual(planFieldRoom(null));
  });
});
