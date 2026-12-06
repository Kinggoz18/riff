import { describe, expect, it } from "vitest";
import { animaticSegments, animaticTotal, detectBeats, nextSegment, segmentAt, snapToBeats } from "./animatic.js";

const shots = [{ id: "a", durationSec: 4 }, { id: "b", durationSec: 3, hasDraft: true }, { id: "c", durationSec: 5 }];

describe("animatic timing", () => {
  it("places shots end to end and marks drafts", () => {
    const seg = animaticSegments(shots);
    expect(seg.map((s) => [s.startSec, s.endSec, s.source])).toEqual([[0, 4, "picture"], [4, 7, "draft"], [7, 12, "picture"]]);
    expect(animaticTotal(shots)).toBe(12);
  });
  it("finds the playing shot, keeps the end on the last shot, and continues into the next", () => {
    const seg = animaticSegments(shots);
    expect(segmentAt(seg, 0)!.id).toBe("a");
    expect(segmentAt(seg, 3.99)!.id).toBe("a");
    expect(segmentAt(seg, 4)!.id).toBe("b");
    expect(segmentAt(seg, 99)!.id).toBe("c");
    expect(segmentAt([], 1)).toBeNull();
    expect(nextSegment(seg, "a")!.id).toBe("b");
    expect(nextSegment(seg, "c")).toBeNull();
  });
});

describe("beats", () => {
  function clicks(times: number[], rate = 8000, seconds = 6): Float32Array {
    const out = new Float32Array(rate * seconds);
    for (const t of times) for (let i = 0; i < 400; i++) out[Math.floor(t * rate) + i] = Math.sin(i / 3) * (1 - i / 400);
    return out;
  }
  it("finds clicks in a synthetic track without a provider call", () => {
    const found = detectBeats(clicks([0.5, 1.5, 2.5, 3.5, 4.5]), 8000);
    expect(found).toHaveLength(5);
    found.forEach((b, i) => expect(Math.abs(b - (0.5 + i))).toBeLessThan(0.06));
  });
  it("finds nothing in silence", () => {
    expect(detectBeats(new Float32Array(8000 * 3), 8000)).toEqual([]);
  });
  it("snaps cuts to a near beat, keeps the total, and leaves a cut with no beat nearby", () => {
    const out = snapToBeats([4, 4, 4], [3.8, 8.3, 11], { toleranceSec: 0.5 });
    expect(out).toEqual([3.8, 4.5, 3.7]);
    expect(out.reduce((a, b) => a + b, 0)).toBeCloseTo(12, 5);
    expect(snapToBeats([4, 4], [6], { toleranceSec: 0.5 })).toEqual([4, 4]);
    expect(snapToBeats([5], [2])).toEqual([5]);
  });
  it("never makes a shot shorter than the minimum", () => {
    const out = snapToBeats([2, 2, 2], [0.2, 4.1], { toleranceSec: 2, minSec: 1 });
    expect(Math.min(...out)).toBeGreaterThanOrEqual(1);
    expect(out.reduce((a, b) => a + b, 0)).toBeCloseTo(6, 5);
  });
});

describe("the free animatic", () => {
  it("plays the best free thing each shot has: draft, else its layout, else its picture, else a card", async () => {
    const { animaticSegments } = await import("./animatic.js");
    const segs = animaticSegments([
      { id: "a", durationSec: 4, hasDraft: true, hasLayout: true },
      { id: "b", durationSec: 3, hasLayout: true, hasPicture: true },
      { id: "c", durationSec: 2, hasPicture: true },
      { id: "d", durationSec: 5, hasPicture: false },
      { id: "e", durationSec: 1 },
    ]);
    expect(segs.map((s) => s.source)).toEqual(["draft", "layout", "picture", "card", "picture"]);
    expect(segs.map((s) => [s.startSec, s.endSec])).toEqual([[0, 4], [4, 7], [7, 9], [9, 14], [14, 15]]);
  });

  it("asks for a new approval when any shot's words, length, cut or staging changes", async () => {
    const { filmKey } = await import("./animatic.js");
    const shots = [{ id: "a", prompt: "A boat", durationSec: 4, cut: "hard" }, { id: "b", prompt: "The sea", durationSec: 3, cut: "hard" }];
    const key = filmKey(shots);
    expect(filmKey(shots.map((s) => ({ ...s })))).toBe(key);
    expect(filmKey([{ ...shots[0]!, prompt: "A red boat" }, shots[1]!])).not.toBe(key);
    expect(filmKey([shots[0]!, { ...shots[1]!, durationSec: 4 }])).not.toBe(key);
    expect(filmKey([shots[0]!, { ...shots[1]!, cut: "continue" }])).not.toBe(key);
    expect(filmKey([shots[1]!, shots[0]!])).not.toBe(key);
  });
});
