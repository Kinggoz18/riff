import { describe, expect, it } from "vitest";
import { pieceShots, recastShotLegend, RECAST_NOT_FOUND_RULE } from "./recast-prompt.js";
import { RECAST_REPLACEMENT_PROMPT, recastReplacementPrompt, recastReplacementReview, worstShotReview } from "./recast-quality.js";

describe("who is who is said shot by shot", () => {
  // A 9.8 s piece with cuts at 4.42 and 7.30 s. Two men, then a car with nobody, then the two men in the car.
  const job1 = { durationSec: 9.8, sourceCutOffsetsSec: [4.42, 7.3] };

  it("splits a piece at the source's own cuts, joins a flash cut to the shot before, and keeps at most four", () => {
    expect(pieceShots(job1)).toEqual([{ fromSec: 0, toSec: 4.42 }, { fromSec: 4.42, toSec: 7.3 }, { fromSec: 7.3, toSec: 9.8 }]);
    expect(pieceShots({ durationSec: 10 })).toEqual([{ fromSec: 0, toSec: 10 }]);
    expect(pieceShots({ durationSec: 10, sourceCutOffsetsSec: [3, 3.4, 9.6] })).toEqual([{ fromSec: 0, toSec: 3 }, { fromSec: 3, toSec: 10 }]);
    expect(pieceShots({ durationSec: 12, sourceCutOffsetsSec: [2, 4, 6, 8, 10] })).toHaveLength(4);
    const shots = pieceShots({ durationSec: 12, sourceCutOffsetsSec: [2, 4, 6, 8, 10] });
    expect(shots.at(-1)!.toSec).toBe(12);
    for (const [i, shot] of shots.entries()) expect(shot.fromSec).toBe(i ? shots[i - 1]!.toSec : 0);
  });

  it("names each character's place in each shot, a shot with neither, and the others who stay as they are", () => {
    const legend = recastShotLegend([
      { fromSec: 0, toSec: 4.42, places: [{ name: "Ada", place: "left of centre" }, { name: "Bo", place: "on the right" }], others: 0 },
      { fromSec: 4.42, toSec: 7.3, places: [{ name: "Ada", place: "off screen this window" }, { name: "Bo", place: "off screen this window" }], others: 3 },
      { fromSec: 7.3, toSec: 9.8, places: [{ name: "Ada", place: "on the left" }, { name: "Bo", place: "off screen this window" }], others: 1 },
    ]);
    // Each shot says who was found, who was not, and who else stays. What to do about someone not found is said once for the
    // piece, after its shots, not once a shot.
    expect(legend).toBe([
      "Shot 1 of 3 (0.0 to 4.4 s): Ada is left of centre; Bo is on the right.",
      "Shot 2 of 3 (4.4 to 7.3 s): Ada or Bo were not found by face in this shot. 3 other people are in view: leave each of them exactly as in the source, face, body and clothes.",
      "Shot 3 of 3 (7.3 to 9.8 s): Ada is on the left. Bo was not found by face in this shot. 1 other person is in view: leave them exactly as in the source, face, body and clothes.",
      RECAST_NOT_FOUND_RULE,
    ].join(" "));
    expect(legend.split(RECAST_NOT_FOUND_RULE)).toHaveLength(2);
    expect(RECAST_NOT_FOUND_RULE).toMatch(/turned away, small or partly hidden\), replace them there too, as the same character as in the other shots; if not, add no one\.$/);
    // Not finding a face is never said as absence: no "change no one", no "is not in this shot", for "unknown" as for "off screen".
    expect(legend).not.toMatch(/change no one|is not in this shot|none of the mapped/);
    expect(recastShotLegend([{ fromSec: 0, toSec: 3, places: [{ name: "Ada", place: "presence unknown this window" }], others: 0 }, { fromSec: 3, toSec: 6, places: [{ name: "Ada", place: "40% from the left" }], others: 0 }])).toBe(`Shot 1 of 2 (0.0 to 3.0 s): Ada was not found by face in this shot. Shot 2 of 2 (3.0 to 6.0 s): Ada is 40% from the left. ${RECAST_NOT_FOUND_RULE}`);
    // A piece where everyone is found in every shot says no rule at all.
    expect(recastShotLegend([{ fromSec: 0, toSec: 3, places: [{ name: "Ada", place: "40% from the left" }], others: 1 }, { fromSec: 3, toSec: 6, places: [{ name: "Ada", place: "50% from the left" }], others: 0 }])).not.toContain("not found");
    // One shot with nobody else in view needs no shot words at all.
    expect(recastShotLegend([{ fromSec: 0, toSec: 5, places: [{ name: "Ada", place: "centre" }], others: 0 }])).toBe("Ada is centre.");
  });
});

describe("a piece is scored shot by shot, and the others are scored too", () => {
  it("lets the worst shot decide and says which one, with what passed", () => {
    const good = recastReplacementReview(82, 70, 90), bad = recastReplacementReview(30, 70, 90);
    const review = worstShotReview([{ fromSec: 0, toSec: 4.42, review: good }, { fromSec: 4.42, toSec: 7.3, review: good }, { fromSec: 7.3, toSec: 9.8, review: bad }]);
    expect(review.state).toBe("stop");
    expect(review.score).toBe(30);
    expect(review.message).toMatch(/^Shot 3 of 3 in this piece \(7\.3 to 9\.8 s\): Replacement score 30\/100 is below the minimum of 50\./);
    expect(review.message).toMatch(/2 other shots in the piece passed\.$/);
    // The lowest score is not always the shot that failed (an empty shot can score 0), so every shot that did not pass is named.
    const masked = worstShotReview([{ fromSec: 0, toSec: 4.42, review: good }, { fromSec: 4.42, toSec: 7.3, review: recastReplacementReview(0, 70, 90) }, { fromSec: 7.3, toSec: 9.8, review: recastReplacementReview(35, 70, 90) }]);
    expect(masked.message).toMatch(/^Shot 2 of 3 in this piece \(4\.4 to 7\.3 s\): Replacement score 0\/100/);
    expect(masked.message).toContain("Also: Shot 3 of 3 in this piece (7.3 to 9.8 s) scored 35/100.");
    expect(masked.message).toMatch(/1 other shot in the piece passed\.$/);
    expect(worstShotReview([{ fromSec: 0, toSec: 5, review: bad }, { fromSec: 5, toSec: 10, review: recastReplacementReview(60, 70, 90) }]).message).toContain("Also: Shot 2 of 2 in this piece (5.0 to 10.0 s) scored 60/100 (needs your review).");
    // One shot, or every shot passing, reads as before.
    expect(worstShotReview([{ fromSec: 0, toSec: 10, review: bad }])).toMatchObject(bad);
    expect(worstShotReview([{ fromSec: 0, toSec: 5, review: good }, { fromSec: 5, toSec: 10, review: good }])).toMatchObject(good);
    // Every shot's own score is kept with the piece, in time order, whatever the piece's result.
    expect(masked.shots).toEqual([{ fromSec: 0, toSec: 4.42, score: good.score, state: "pass" }, { fromSec: 4.42, toSec: 7.3, score: 0, state: "stop" }, { fromSec: 7.3, toSec: 9.8, score: 35, state: "stop" }]);
    expect(worstShotReview([{ fromSec: 0, toSec: 10, review: bad }]).shots).toEqual([{ fromSec: 0, toSec: 10, score: 30, state: "stop" }]);
    expect(worstShotReview([{ fromSec: 0, toSec: 5, review: good }, { fromSec: 5, toSec: 10, review: good }]).shots).toHaveLength(2);
    expect(worstShotReview([]).state).toBe("stop");
  });

  it("stops when someone who was not to be changed was changed, whatever the replacement scored", () => {
    const review = recastReplacementReview(88, 70, 90, 20);
    expect(review).toMatchObject({ state: "stop", score: 20 });
    expect(review.message).toMatch(/^Someone who was not to be changed was changed/);
    expect(recastReplacementReview(88, 70, 90, 100).state).toBe("pass");
    expect(recastReplacementReview(88, 70, 90, null).state).toBe("pass");
    expect(recastReplacementReview(88, 70, 90).state).toBe("pass");
  });

  it("asks every mode's check for the others score", () => {
    for (const prompt of [RECAST_REPLACEMENT_PROMPT, recastReplacementPrompt("restyle", null), recastReplacementPrompt("swap", "outfit"), recastReplacementPrompt("swap", "product")]) {
      expect(prompt).toContain('"others":100');
      expect(prompt).toContain("NOT a mapped subject");
    }
    // A window with nobody to replace is not a failed replacement (the check sees the frames; it is not decided from face tracks).
    for (const prompt of [RECAST_REPLACEMENT_PROMPT]) {
      expect(prompt).toContain("there is nobody to replace: score identity 100 unless the generated output adds a person");
    }
  });
});
