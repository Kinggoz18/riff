import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { checkFastTrack } from "../recast/mask-check.js";
import { loadLandmarker, RECAST_LANDMARKER, RECAST_SOURCE_LANDMARKER } from "./detector.js";

describe("local landmarker inference", () => {
  it("tracks several Recast faces", () => {
    expect(RECAST_LANDMARKER.numFaces).toBe(8);
    expect(RECAST_LANDMARKER.runningMode).toBe("VIDEO");
    expect(RECAST_SOURCE_LANDMARKER.numFaces).toBe(8);
    expect(RECAST_SOURCE_LANDMARKER.runningMode).toBe("IMAGE");
  });

  it("detects the face and position in a synthetic frame", async () => {
    const model = await loadLandmarker(fileURLToPath(new URL("./fixtures/", import.meta.url)));
    try {
      const faces = await model.detect(fileURLToPath(new URL("./fixtures/synthetic-face.png", import.meta.url)));
      expect(faces).toHaveLength(1);
      expect(faces[0]!.x).toBeCloseTo(0.5, 1);
      expect(faces[0]!.y).toBeGreaterThan(0.4);
      expect(faces[0]!.y).toBeLessThan(0.65);
      expect(faces[0]!.landmarks.length).toBeGreaterThan(450);
      expect(checkFastTrack({ faceCount: faces.length, samples: [{ tSec: 0, faces }], lostAtSec: null, landmarksPath: "" }, false).ok).toBe(true);
    } finally {
      await model.close();
    }
  }, 30_000);
});
