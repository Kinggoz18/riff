import { describe, expect, it } from "vitest";
import { checkFastTrack, checkMaskCoverage, maskRetryMax } from "./mask-check.js";

describe("recast mask check", () => {
  it("Fast with no faces on a faceless clip is a pass", () => {
    const empty = checkFastTrack({ faceCount: 0, lostAtSec: 0, landmarksPath: "", samples: [] }, false);
    expect(empty.ok).toBe(true);
    const zeros = checkFastTrack({
      faceCount: 0,
      lostAtSec: null,
      landmarksPath: "",
      samples: [
        { tSec: 0, faces: [] },
        { tSec: 0.5, faces: [] },
      ],
    }, false);
    expect(zeros.ok).toBe(true);
  });

  it("Fast with a missing frame asks for Advanced + face", () => {
    const result = checkFastTrack({
      faceCount: 1,
      lostAtSec: 0.5,
      landmarksPath: "",
      samples: [
        { tSec: 0, faces: [{ x: 0.4, y: 0.4 }] },
        { tSec: 0.5, faces: [] },
      ],
    }, false);
    expect(result.ok).toBe(false);
    expect(result.timecode).toBe("00:00:00");
  });

  it("Keep it anyway skips the floor", () => {
    expect(checkFastTrack({ faceCount: 0, lostAtSec: 0, landmarksPath: "", samples: [] }, true).ok).toBe(true);
  });

  it("retries stay off unless the setting is on", () => {
    expect(maskRetryMax(false, 3)).toBe(0);
    expect(maskRetryMax(true, 3)).toBe(3);
  });

  it("lists pick-who when several instances exist", () => {
    const result = checkMaskCoverage({ coverage: 0, instances: 2, keepAnyway: false });
    expect(result.fixes).toEqual(["advanced-face", "pick", "keep"]);
  });

  it("Fast with two faces on every sample is a pass", () => {
    const result = checkFastTrack({
      faceCount: 2,
      lostAtSec: null,
      landmarksPath: "",
      samples: [
        { tSec: 0, faces: [{ x: 0.2, y: 0.4 }, { x: 0.8, y: 0.4 }] },
        { tSec: 0.5, faces: [{ x: 0.21, y: 0.41 }, { x: 0.79, y: 0.4 }] },
      ],
    }, false);
    expect(result.ok).toBe(true);
  });
});
