import { describe, expect, it } from "vitest";
import { blendAt, blendLook, firstWholeMs, overlapMs, speckle } from "./blend.js";
import { clipStartsMs, positionInSequence, shotSpanMs } from "./timeline.js";
import type { ClipTransition } from "./effects.js";

const clip = (id: string, over: Partial<{ trimInMs: number; trimOutMs: number | null; durationMs: number; speed: number; transition: ClipTransition }> = {}) => ({
  id, trimInMs: over.trimInMs ?? 0, trimOutMs: over.trimOutMs ?? null, durationMs: over.durationMs ?? 4000, speed: over.speed,
  transitionMs: over.transition?.durationMs, effects: { ...(over.transition ? { transitionIn: over.transition } : {}) },
});
const fade = (durationMs: number): ClipTransition => ({ kind: "fade", durationMs });

describe("where two clips overlap", () => {
  it("is as long as the transition, and nothing where a clip starts on a cut or first", () => {
    const shots = [clip("a", { transition: fade(500) }), clip("b", { transition: fade(800) }), clip("c")];
    expect([0, 1, 2].map(i => overlapMs(shots, i))).toEqual([0, 800, 0]);
  });
  it("is never longer than either clip, while an edge is being dragged", () => {
    const shots = [clip("a", { trimOutMs: 300 }), clip("b", { transition: fade(800) })];
    expect(overlapMs(shots, 1)).toBe(300);
  });
  it("leaves a clip on its own from the end of its transition, in the clip's own time", () => {
    expect(firstWholeMs([clip("a"), clip("b", { trimInMs: 1000, speed: 2, transition: fade(500) })], 1)).toBe(2000);
    expect(firstWholeMs([clip("a"), clip("b", { trimInMs: 1000 })], 1)).toBe(1000);
    // A slow clip gives up less of its own footage.
    expect(firstWholeMs([clip("a"), clip("b", { speed: 0.5, transition: fade(500) })], 1)).toBe(250);
  });
  it("puts that moment where the overlap ends on the edit", () => {
    const shots = [clip("a"), clip("b", { trimInMs: 700, speed: 1.5, transition: fade(800) })];
    const at = positionInSequence(shots, "b", firstWholeMs(shots, 1))!;
    expect(at.timelineMs).toBe(clipStartsMs(shots)[0]! + shotSpanMs(shots[0]!));
  });
});

describe("what plays at a moment of a clip", () => {
  const a = clip("a", { trimInMs: 500, trimOutMs: 3500, speed: 2 }), b = clip("b", { trimInMs: 1000, transition: { kind: "wipeleft", durationMs: 400 } });
  it("is one clip outside the overlap", () => {
    expect(blendAt(null, a, b, 600)).toBeNull();
    expect(blendAt(a, b, null, 1400)).toBeNull();
    expect(blendAt(null, a, clip("c"), 3499)).toBeNull();
  });
  it("is the end of one clip under the start of the next, seen from either of them", () => {
    // Halfway: 200 ms before the end of `a`, which runs at double speed, and 200 ms into `b`.
    const out = blendAt(null, a, b, 3100)!, into = blendAt(a, b, null, 1200)!;
    expect(out).toEqual({ side: "out", kind: "wipeleft", ms: 400, progress: 0.5, otherMs: 1200 });
    expect(into).toEqual({ side: "in", kind: "wipeleft", ms: 400, progress: 0.5, otherMs: 3100 });
  });
  it("starts with all of the first clip and ends with all of the second", () => {
    expect(blendAt(null, a, b, 2700)).toMatchObject({ progress: 0, otherMs: 1000 });
    expect(blendAt(null, a, b, 3500)).toMatchObject({ progress: 1, otherMs: 1400 });
    expect(blendAt(a, b, null, 1000)).toMatchObject({ progress: 0, otherMs: 2700 });
  });
  it("does not start again for the last rounded millisecond of the overlap", () => {
    const slow = clip("s", { speed: 0.75, transition: fade(500) }), shots = [clip("a"), slow];
    expect(blendAt(shots[0]!, slow, null, firstWholeMs(shots, 1))).toBeNull();
  });
});

describe("how a transition looks and sounds", () => {
  it("fades the next clip in over the one before", () => {
    expect(blendLook("fade", 0.25)).toMatchObject({ over: { opacity: 0.25, cutLeft: 0, down: 0 }, under: { up: 0 } });
  });
  it("wipes from the right edge to the left", () => {
    expect(blendLook("wipeleft", 0.25)).toMatchObject({ over: { opacity: 1, cutLeft: 0.75, down: 0 }, under: { up: 0 } });
  });
  it("slides both up together, the next clip following the one before off the top", () => {
    expect(blendLook("slideup", 0.25)).toMatchObject({ over: { opacity: 1, cutLeft: 0, down: 0.75 }, under: { up: 0.25 } });
  });
  it("speckles a dissolve, and never fades it", () => {
    expect(blendLook("dissolve", 0.25)).toMatchObject({ speckled: true, over: { opacity: 1 } });
    expect(blendLook("fade", 0.25).speckled).toBe(false);
  });
  it("crosses the two sounds over in a straight line", () => {
    for (const kind of ["fade", "dissolve", "wipeleft", "slideup"] as const) {
      expect(blendLook(kind, 0.25).sound).toEqual({ under: 0.75, over: 0.25 });
    }
  });
  it("turns about the share of the picture that is due, the same specks every time", () => {
    const width = 160, height = 90;
    let turned = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) { const v = speckle(x, y); expect(v).toBeGreaterThanOrEqual(0); expect(v).toBeLessThan(1); if (v < 0.3) turned++; }
    expect(turned / (width * height)).toBeCloseTo(0.3, 1);
    expect(speckle(12, 34)).toBe(speckle(12, 34));
  });
});
