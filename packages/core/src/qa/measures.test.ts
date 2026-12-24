import { describe, expect, it } from "vitest";
import { asksForPerformance, clipMeasures, frozenTake, hardlyMoves, measureFindings, measureLine, motionWord, stillShare, type ClipMeasures } from "./measures.js";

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

/** What ffmpeg prints for each frame: its difference from the one before, then how much that difference jumped. */
const frames = (rows: Array<[number, number]>) => rows.map(([diff, score], i) => `frame:${i} pts:${i} pts_time:${i / 24}\nlavfi.signalstats.YDIF=${diff}\nlavfi.scene_score=${score}`).join("\n");

describe("how much a clip moves", () => {
  // A fight at one steady, high speed: every frame far from the last, and none a surprise.
  const fast = clipMeasures({ durationSec: 4, log: "", scores: frames([[0, 0], ...Array.from({ length: 40 }, (): [number, number] => [9, 0.02]), [60, 0.8], ...Array.from({ length: 40 }, (): [number, number] => [9, 0.02])]) });
  const posed = clipMeasures({ durationSec: 4, log: "", scores: frames([[0, 0], ...Array.from({ length: 80 }, (): [number, number] => [0.6, 0.02])]) });
  it("is told by how far each frame is from the last, cuts left out, and not by how sharply that changes", () => {
    expect(fast.motion).toBe(posed.motion);
    expect(fast.travel).toBe(9);
    expect(posed.travel).toBe(0.6);
    expect(fast.cuts).toHaveLength(1);
    // A log without the figure is read as before it was measured.
    expect(clipMeasures({ durationSec: 1, log: "", scores: "frame:0 pts_time:0.5\nlavfi.scene_score=0.1" })).not.toHaveProperty("travel");
  });
  it("counts against a fight that hardly moves, and against nothing else", () => {
    const fight = { leastTravel: 4 };
    expect(measureFindings(posed, 0, fight).map(measureLine)).toEqual(["Hardly moves, for a fight."]);
    expect(measureFindings(posed, 0)).toEqual([]);
    expect(motionWord(fast.motion, fast.travel)).toBe("Lots of movement");
    expect(motionWord(fast.motion)).toBe("Gentle movement");
  });
  it("a cut inside a fight's clip is how it is made; only a clip that never cuts has left its list of angles", () => {
    const fight = { leastTravel: 4 };
    expect(measureFindings(fast, 5, fight)).toEqual([]);
    expect(measureFindings({ ...fast, cuts: [] }, 5, fight).map(measureLine)).toEqual(["Cuts 0 of 5 planned times."]);
    expect(measureFindings({ ...fast, cuts: [] }, 0, fight)).toEqual([]);
    // Every other clip is one view, and says so.
    expect(measureFindings(fast, 0).map(measureLine)).toEqual(["Cuts 1 time where none was planned."]);
  });
  it("a kind that is one view is told of a cut nobody planned", () => {
    const photo = { leastTravel: 0.5, oneView: true };
    expect(measureFindings(fast, 0, photo).map(measureLine)).toEqual(["Cuts 1 time where none was planned."]);
    expect(measureFindings({ ...fast, cuts: [] }, 0, photo)).toEqual([]);
  });
  it("is held to its own kind's least, and Review names that kind", () => {
    const phone = { leastTravel: 2, of: "for a creator's ad", jumpCuts: true }, slow = { ...posed, travel: 1.4 };
    expect(measureFindings(slow, 3, phone).map(measureLine)).toEqual(["Hardly moves, for a creator's ad."]);
    expect(measureFindings({ ...slow, travel: 2.1 }, 3, phone)).toEqual([]);
    // A jump cut goes to nearly the same view, so a clip of them is never said to have no cuts.
    expect(measureFindings({ ...slow, travel: 2.1 }, 3, { leastTravel: 2 }).map((row) => row.kind)).toEqual(["cuts"]);
  });
  it("tells a take where next to nothing moves from one that only moves gently", () => {
    expect(hardlyMoves(posed)).toBe(true);
    expect(hardlyMoves({ ...posed, travel: 1.4 })).toBe(false);
    const { travel: _none, ...before } = posed;
    expect(hardlyMoves(before)).toBe(false);
  });
});
