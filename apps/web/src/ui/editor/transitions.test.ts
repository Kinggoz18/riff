import { describe, expect, it } from "vitest";
import { followBeside } from "./beside";
import { fitted, specksAcross } from "./specks";
import { joinName, withFittingJoins } from "./transitions";
import type { EditorShotView } from "./types";

const ready = { readyState: 4, seeking: false, paused: true, currentTime: 0 };

describe("the clip beside the one in view", () => {
  it("waits, loaded and still, at the moment it is needed from", () => {
    expect(followBeside(ready, { on: false, playing: true, started: false, toS: 0 })).toEqual({ wait: false, seekTo: null, turn: null, pace: 1 });
    expect(followBeside(ready, { on: false, playing: false, started: false, toS: 1.2 })).toEqual({ wait: false, seekTo: 1.2, turn: null, pace: 1 });
  });
  it("starts with the transition, and is left to run while it keeps up", () => {
    expect(followBeside(ready, { on: true, playing: true, started: false, toS: 0.01 })).toEqual({ wait: false, seekTo: null, turn: "play", pace: 1 });
    expect(followBeside({ ...ready, paused: false, currentTime: 0.4 }, { on: true, playing: true, started: true, toS: 0.41 })).toEqual({ wait: false, seekTo: null, turn: null, pace: 1 });
    expect(followBeside({ ...ready, paused: false, currentTime: 0.1 }, { on: true, playing: true, started: true, toS: 0.5 }).seekTo).toBe(0.5);
  });
  it("makes up the moment it took to start, and waits for the other when it is ahead", () => {
    const at = (currentTime: number) => followBeside({ ...ready, paused: false, currentTime }, { on: true, playing: true, started: true, toS: 0.5 });
    expect(at(0.44).pace).toBeCloseTo(1.24, 5);
    expect(at(0.3).pace).toBe(1.25);
    expect(at(0.55).pace).toBeCloseTo(0.8, 5);
    expect(at(0.44).seekTo).toBeNull();
  });
  it("holds the picture while it is still loading, and never once it has started", () => {
    const loading = { ...ready, readyState: 1 };
    expect(followBeside(loading, { on: true, playing: true, started: false, toS: 0 })).toEqual({ wait: true, seekTo: null, turn: null, pace: 1 });
    expect(followBeside({ ...loading, readyState: 2, paused: false }, { on: true, playing: true, started: true, toS: 0 }).wait).toBe(false);
    // Nothing to hold while the edit is paused, or outside the transition.
    expect(followBeside(loading, { on: true, playing: false, started: false, toS: 0 }).wait).toBe(false);
    expect(followBeside(loading, { on: false, playing: true, started: false, toS: 0 }).wait).toBe(false);
  });
  it("stops and is put on the exact frame when the edit pauses inside the transition", () => {
    expect(followBeside({ ...ready, paused: false, currentTime: 0.36 }, { on: true, playing: false, started: true, toS: 0.4 })).toEqual({ wait: false, seekTo: 0.4, turn: "pause", pace: 1 });
  });
  it("is not asked to move again while it is still moving to a place, or before it knows its length", () => {
    expect(followBeside({ ...ready, seeking: true }, { on: true, playing: false, started: false, toS: 0.4 }).seekTo).toBeNull();
    expect(followBeside({ ...ready, readyState: 0 }, { on: true, playing: false, started: false, toS: 0.4 }).seekTo).toBeNull();
  });
});

describe("the specks of a dissolve", () => {
  it("lay the clip in its frame as the picture itself is laid", () => {
    expect(fitted({ width: 160, height: 90 }, { width: 90, height: 90 }, "pad")).toEqual({ x: 35, y: 0, width: 90, height: 90 });
    expect(fitted({ width: 160, height: 90 }, { width: 90, height: 90 }, "crop")).toEqual({ x: 0, y: -35, width: 160, height: 160 });
  });
  it("are a pixel of the clip each, within reason", () => {
    expect([128, 848, 1920, 0].map(specksAcross)).toEqual([320, 848, 1280, 320]);
  });
});

const shot = (id: string, lengthMs: number, durationMs?: number) => ({
  id, trimInMs: 0, trimOutMs: null, durationMs: lengthMs, transitionMs: durationMs, effects: durationMs ? { volume: 0.5, transitionIn: { kind: "fade", durationMs } } : undefined,
}) as unknown as EditorShotView;

describe("a transition on the timeline", () => {
  it("is named by its style and its length", () => {
    expect(joinName({ kind: "slideup", durationMs: 800 })).toBe("Slide up, 0.8 s");
  });
  it("goes when a trim leaves its clips too short for it, and the clip's other settings stay", () => {
    const kept = [shot("a", 1000), shot("b", 1000, 500)];
    expect(withFittingJoins(kept)).toEqual(kept);
    const [, cut] = withFittingJoins([shot("a", 900), shot("b", 1000, 500)]);
    expect(cut!.transitionMs).toBeUndefined();
    expect(cut!.effects).toEqual({ volume: 0.5 });
  });
  it("goes from a clip that has become the first", () => {
    expect(withFittingJoins([shot("b", 1000, 500), shot("a", 1000)])[0]!.effects).toEqual({ volume: 0.5 });
  });
});
