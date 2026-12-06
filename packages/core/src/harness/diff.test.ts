import { describe, expect, it } from "vitest";
import { addsLine, sentDiff } from "./diff.js";

describe("sent diff", () => {
  it("leaves the user's words plain and marks only additions", () => {
    const parts = sentDiff("A fox runs.", "A fox runs. Wide shot. Camera: static.");
    expect(parts.filter((p) => p.kind !== "added").map((p) => p.text).join("")).toBe("A fox runs.");
    expect(parts.filter((p) => p.kind === "added").map((p) => p.text).join("").trim()).toBe("Wide shot. Camera: static.");
    expect(parts.some((p) => p.kind === "removed")).toBe(false);
  });
  it("strikes removals and keeps the rest", () => {
    const parts = sentDiff("A fox, 8k, runs.", "A fox, runs.");
    expect(parts.filter((p) => p.kind === "removed").map((p) => p.text.trim())).toEqual(["8k,"]);
    expect(parts.map((p) => p.text).join("")).toContain("A fox,");
  });
  it("is all same when nothing changed, and rebuilds both texts", () => {
    expect(sentDiff("same words", "same words")).toEqual([{ text: "same words", kind: "same" }]);
    const parts = sentDiff("one two three", "one three four");
    expect(parts.filter((p) => p.kind !== "added").map((p) => p.text).join("")).toBe("one two three");
    expect(parts.filter((p) => p.kind !== "removed").map((p) => p.text).join("")).toBe("one three four");
  });
  it("writes the Riff adds line", () => {
    expect(addsLine(["Medium shot.", "Camera: slow dolly back."])).toBe("Riff adds: medium shot, camera: slow dolly back");
    expect(addsLine([])).toBeNull();
  });
});
