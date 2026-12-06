import { describe, expect, it } from "vitest";
import { MOTION_GUIDE_HINTS, suggestMotionGuide } from "./suggest.js";

describe("suggestMotionGuide", () => {
  it("picks Fast for one centred talking head", () => {
    const got = suggestMotionGuide({ faceCount: 1, durationSec: 8, width: 720, height: 1280 });
    expect(got.guide).toBe("fast");
    expect(got.reason).toBe(MOTION_GUIDE_HINTS.fast);
  });

  it("picks Advanced + face for one face in a wide moving shot", () => {
    const got = suggestMotionGuide({ faceCount: 1, durationSec: 20, width: 1920, height: 1080 });
    expect(got.guide).toBe("advanced-face");
    expect(got.reason).toBe(MOTION_GUIDE_HINTS["advanced-face"]);
  });

  it("picks Advanced when faces are missing or several", () => {
    expect(suggestMotionGuide({ faceCount: 0, durationSec: 4 }).guide).toBe("advanced");
    expect(suggestMotionGuide({ faceCount: 2, durationSec: 4 }).guide).toBe("advanced");
    expect(suggestMotionGuide({ faceCount: null, durationSec: 4 }).guide).toBe("advanced");
    expect(suggestMotionGuide({ faceCount: null, durationSec: 4 }).reason).toBe(MOTION_GUIDE_HINTS.advanced);
  });
});
