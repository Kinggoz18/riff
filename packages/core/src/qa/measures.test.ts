import { describe, expect, it } from "vitest";
import { asksForPerformance, frozenTake, stillShare, type ClipMeasures } from "./measures.js";

const clip = (durationSec: number, still: Array<[number, number]>): ClipMeasures => ({ durationSec, still: still.map(([start, end]) => ({ start, end })), blank: [], cuts: [], motion: 0.5 });

describe("what a take is judged on", () => {
  it("a shot that asks for talking in place is a performance; one that asks for travel is not", () => {
    expect(asksForPerformance('The presenter holds the bottle up and says: "It remembers."', 1)).toBe(true);
    expect(asksForPerformance("She talks to the lens, one hand raised")).toBe(true);
    expect(asksForPerformance("Maya nods and smiles", 1)).toBe(true);
    // Travel in the action is travel, whoever speaks.
    expect(asksForPerformance('Kemi strides down the corridor and says: "We eat it cold."', 1)).toBe(false);
    expect(asksForPerformance("A courier rides through the rain")).toBe(false);
    // Travel words inside the spoken line are words, not action.
    expect(asksForPerformance('The presenter says: "I run every morning."', 1)).toBe(true);
    // Nobody speaks: judged as before.
    expect(asksForPerformance("A paper boat on rain-wet asphalt")).toBe(false);
  });
  it("a take that stands still for nearly all of its length is frozen", () => {
    expect(frozenTake(clip(6, [[0, 6]]))).toBe(true);
    expect(frozenTake(clip(6, [[0.4, 5.8]]))).toBe(true);
    expect(stillShare(clip(6, [[0, 1.2]]))).toBeCloseTo(0.2);
    // A presenter who pauses is not frozen: the three T1 takes had no still span at all.
    expect(frozenTake(clip(6, [[0, 1.2], [4, 5]]))).toBe(false);
    expect(frozenTake(clip(6, []))).toBe(false);
    expect(frozenTake(clip(0, []))).toBe(false);
  });
});
