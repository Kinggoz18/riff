import { describe, expect, it } from "vitest";
import { bindPersonMap } from "../persons/map.js";
import { compactIdentityMap } from "../persons/map.js";
import { recastReplacementReview, worstShotReview } from "./recast-quality.js";
import { RECAST_PAIRING_RULE, recastPairing, recastPairingPicks, recastSent } from "./recast-sent.js";

const seen = (tSec: number, x: number) => ({ tSec, box: [x - 0.1, 0.2, x + 0.1, 0.8] as [number, number, number, number], faceBox: null as [number, number, number, number] | null, faceArea: 0, truncated: false, embedding: null, clothing: [], mask: "" });
const person = (id: string, visibleSec: number, firstClearX: number, observations: ReturnType<typeof seen>[] = []) => ({ id, observations, embeddings: [[1, 0], [1, 0], [1, 0]], visibleSec, firstClearX, clearFaceArea: 0.05 });
const character = (key: string, name: string) => ({ key, name, references: [], embeddings: [[1, 0], [1, 0], [1, 0]] });
// The shape of a recorded job: two men seen for seconds, four faces caught for a frame or two.
const persons = [person("P1", 3.5, 0.56, [seen(0.25, 0.56), seen(0.375, 0.57)]), person("P5", 0.125, 0.09), person("P6", 0.125, 0.59), person("P7", 0.375, 0.55), person("P9", 0.25, 0.28), person("P10", 1.625, 0.49, [seen(0.5, 0.31)])];
const map = bindPersonMap({ sourceAssetId: "s", sourceHash: "h", analysisKey: "k", analysis: { version: 1, durationSec: 29.7, sampleFps: 8, modelHash: "m", persons }, characters: [character("A", "Ada"), character("B", "Bo")] }, { allowFaceless: true });

describe("a Recast take says who became whom", () => {
  it("names every character in the person's cast order, with where and when their person is first seen", () => {
    const lines = recastPairing(map);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Ada \(your first character\) replaces the person \d+% from the left at \d+\.\d s\.$/);
    expect(lines[1]).toMatch(/^Bo \(your second character\) replaces the person \d+% from the left at \d+\.\d s\.$/);
    // The pairing said is the pairing made: each line's person is the one the map binds that character to.
    for (const [index, key] of ["A", "B"].entries()) {
      const bound = persons.find((row) => row.id === map.bindings.find((binding) => binding.characterKey === key)!.personId)!;
      expect(lines[index]).toContain(`${Math.round(bound.observations[0]!.box[0] * 100 + 10)}% from the left at ${bound.observations[0]!.tSec.toFixed(1)} s`);
    }
  });
  it("still says a place when only the saved, compact map is at hand, and says so when a character has no one", () => {
    const compact = recastPairing(compactIdentityMap(map));
    expect(compact[0]).toMatch(/^Ada \(your first character\) replaces the person about \d+% from the left when first seen clearly\.$/);
    const alone = bindPersonMap({ sourceAssetId: "s", sourceHash: "h", analysisKey: "k", analysis: { version: 1, durationSec: 5, sampleFps: 8, modelHash: "m", persons: [persons[0]!] }, characters: [character("A", "Ada"), character("B", "Bo")] }, { allowFaceless: true });
    expect(recastPairing(alone)[1]).toBe("Bo (your second character) replaces no one: no person was found for them.");
  });
  it("the rule is said in the person's terms, with no positions or timings", () => {
    expect(RECAST_PAIRING_RULE).toMatch(/shows you who becomes whom before it starts/);
    expect(RECAST_PAIRING_RULE).not.toMatch(/%|left to right|\d s\b/);
  });
  it("picks, for the pictures shown before a take, each character's person at the moment their face is clearest", () => {
    const big = { ...seen(2, 0.56), faceBox: [0.4, 0.1, 0.7, 0.6] as [number, number, number, number], faceArea: 0.15 };
    const cut = { ...seen(3, 0.56), faceBox: [0.8, 0.1, 1, 0.9] as [number, number, number, number], faceArea: 0.4, truncated: true };
    const small = { ...seen(0.25, 0.56), faceBox: [0.5, 0.2, 0.6, 0.4] as [number, number, number, number], faceArea: 0.02 };
    const clear = bindPersonMap({ sourceAssetId: "s", sourceHash: "h", analysisKey: "k", analysis: { version: 1, durationSec: 5, sampleFps: 8, modelHash: "m", persons: [person("P1", 3.5, 0.56, [small, big, cut])] }, characters: [character("A", "Ada"), character("B", "Bo")] }, { allowFaceless: true });
    const picks = recastPairingPicks(clear);
    // The largest face that is not cut off by the frame's edge; a character with no person has no moment.
    expect(picks).toEqual([{ key: "A", name: "Ada", personId: "P1", at: { tSec: 2, box: [0.4, 0.1, 0.7, 0.6] } }, { key: "B", name: "Bo", personId: null, at: null }]);
    // The same people the lines name: one map, two ways of saying it.
    expect(recastPairingPicks(map).map((pick) => pick.personId)).toEqual(["A", "B"].map((key) => map.bindings.find((binding) => binding.characterKey === key)!.personId));
  });
});

describe("a Recast take keeps what it sent and how each shot scored", () => {
  const good = recastReplacementReview(88, 70, 90);
  const review = worstShotReview([{ fromSec: 0, toSec: 4.4, review: good }, { fromSec: 4.4, toSec: 7.3, review: good }, { fromSec: 7.3, toSec: 9.8, review: recastReplacementReview(35, 70, 90) }]);
  const words = "Replace the two men.\n\nHere: Shot 1 of 3 (0.0 to 4.4 s): Ada is 31% from the left.";
  const checkpoint = {
    pairing: recastPairing(map),
    piecePlan: { pieces: [{ index: 0, startSec: 0, endSec: 9.8, durationSec: 9.8 }, { index: 1, startSec: 9.8, endSec: 19.8, durationSec: 10 }] },
    videoPieces: {
      plan: { pieces: [{ index: 0, startSec: 0, endSec: 9.8, durationSec: 9.8 }, { index: 1, startSec: 9.8, endSec: 19.8, durationSec: 10 }] },
      pieces: { "0": { input: { prompt: words, reference_images: ["https://files.invalid/a.png?sig=secret", "https://files.invalid/b.png?sig=secret"], video_url: "https://files.invalid/guide.mp4?sig=secret", seed: 7 }, replacementReview: review } },
    },
  };
  it("gives each piece's words exactly as sent, its picture count and every shot's score", () => {
    const sent = recastSent(checkpoint)!;
    expect(sent.pairing).toHaveLength(2);
    expect(sent.pieces).toHaveLength(2);
    expect(sent.pieces[0]).toMatchObject({ piece: 1, of: 2, fromSec: 0, toSec: 9.8, words, pictures: 2 });
    expect(sent.pieces[0]!.check).toMatchObject({ state: "stop", score: 35 });
    expect(sent.pieces[0]!.check!.shots).toEqual([{ fromSec: 0, toSec: 4.4, score: 88, state: "pass" }, { fromSec: 4.4, toSec: 7.3, score: 88, state: "pass" }, { fromSec: 7.3, toSec: 9.8, score: 35, state: "stop" }]);
    // The shot named in the stop is the shot whose score is lowest in the record.
    expect(sent.pieces[0]!.check!.message).toMatch(/^Shot 3 of 3/);
    // A piece not made yet is listed with nothing sent.
    expect(sent.pieces[1]).toMatchObject({ piece: 2, words: null, pictures: 0, check: null });
  });
  it("never carries a link or anything else from the request", () => {
    const text = JSON.stringify(recastSent(checkpoint));
    expect(text).not.toMatch(/https?:|sig=|files\.invalid|seed/);
  });
  it("is empty for a take that has not got that far, and for anything that is not a checkpoint", () => {
    expect(recastSent(null)).toBeNull();
    expect(recastSent({ stages: {} })).toBeNull();
    expect(recastSent("x")).toBeNull();
    expect(recastSent({ pairing: ["Ada (your first character) replaces no one: no person was found for them."] })).toEqual({ pairing: ["Ada (your first character) replaces no one: no person was found for them."], pieces: [] });
  });
});
