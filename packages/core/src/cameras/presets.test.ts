import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { applyCamera, cameraCap, cameraPhrase, CAMERA_PRESETS } from "./presets.js";

describe("camera presets", () => {
  it("every preset id is unique", () => {
    const ids = CAMERA_PRESETS.map((row) => row.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(15);
    expect(CAMERA_PRESETS.find((row) => row.id === "tilt-up")?.label).toBe("Tilt up");
    expect(ids).not.toContain("crash-zoom");
  });

  it("unknown id returns null", () => {
    expect(cameraPhrase(null)).toBeNull();
    expect(cameraPhrase("")).toBeNull();
    expect(cameraPhrase("crash-zoom")).toBeNull();
    expect(cameraPhrase("push-in")).toBe("slow push in");
  });

  it("applyCamera appends the phrase and throws when the prompt is full", () => {
    expect(applyCamera("a paper boat", null)).toBe("a paper boat");
    expect(applyCamera("a paper boat", "crash-zoom")).toBe("a paper boat");
    expect(applyCamera("a paper boat", "push-in")).toBe("a paper boat. slow push in");
    expect(applyCamera("a paper boat. slow push in", "push-in")).toBe("a paper boat. slow push in");
    expect(applyCamera("a paper boat. orbit left", "push-in")).toBe("a paper boat. slow push in");
    const full = "x".repeat(1000);
    expect(() => applyCamera(full, "push-in")).toThrow();
    expect(() => applyCamera("short", "static", 10)).toThrow();
    try {
      applyCamera(full, "push-in");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
    }
    // The model's own limit wins either way; Riff's cap is only the fallback for a model that lists none.
    expect(cameraCap(800, 1000)).toBe(800);
    expect(cameraCap(2000, 1000)).toBe(2000);
    expect(cameraCap(null, 4000)).toBe(4000);
  });
});
