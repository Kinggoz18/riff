import { describe, expect, it } from "vitest";
import { anglePhrase, parseCameraAngle } from "./camera-angle.js";

describe("camera angle", () => {
  it("says the angle in one plain sentence", () => {
    expect(anglePhrase({ azimuth: "three-quarter-left", elevation: "low", zoom: "closer" })).toBe("Seen three-quarters from the left, from a low angle, framed closer.");
    expect(anglePhrase({ azimuth: "front", elevation: "eye", zoom: "same" })).toBe("Seen from the front, at eye level.");
  });
  it("reads only listed values", () => {
    expect(parseCameraAngle({ azimuth: "back", elevation: "high", zoom: "wider" })).toEqual({ azimuth: "back", elevation: "high", zoom: "wider" });
    expect(parseCameraAngle({ azimuth: "up", elevation: "high", zoom: "wider" })).toBeNull();
    expect(parseCameraAngle(null)).toBeNull();
  });
});
