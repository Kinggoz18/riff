import { describe, expect, it } from "vitest";
import { applyView, viewAngle } from "./angles.js";

describe("view angles", () => {
  it("appends a known angle and ignores an unknown id", () => {
    expect(applyView("A red coat", "side")).toBe("A red coat. side view, eye level, plain background");
    expect(applyView("A red coat", "nope")).toBe("A red coat");
    expect(viewAngle("front")?.label).toBe("Front");
  });
});
