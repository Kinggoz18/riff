import { describe, expect, it } from "vitest";
import { parseGenerateMode, parseGenerateStep, writeGenerateQuery } from "./steps";

describe("generate steps", () => {
  it("parses known steps and defaults to shot", () => {
    expect(parseGenerateStep("look")).toBe("look");
    expect(parseGenerateStep("motion")).toBe("motion");
    expect(parseGenerateStep("review")).toBe("review");
    expect(parseGenerateStep("shot")).toBe("shot");
    expect(parseGenerateStep("nope")).toBe("shot");
    expect(parseGenerateStep(null)).toBe("shot");
  });

  it("keeps output and ref when writing the step", () => {
    expect(writeGenerateQuery({ current: "output=still&ref=ref_1", step: "look" })).toBe(
      "/generate?output=still&ref=ref_1&section=look",
    );
    expect(writeGenerateQuery({ current: "section=look", step: "shot" })).toBe("/generate");
    expect(writeGenerateQuery({ current: "section=look", output: "still" })).toBe("/generate?section=look&output=still");
    expect(writeGenerateQuery({ current: "", mode: "style" })).toBe("/generate?mode=style");
    expect(writeGenerateQuery({ current: "mode=style&section=look", mode: "text" })).toBe("/generate?section=look");
    expect(writeGenerateQuery({ current: "", use: "edit" })).toBe("/generate?output=still&use=edit");
    expect(writeGenerateQuery({ current: "output=still&use=edit", output: "video" })).toBe("/generate");
  });

  it("parses style mode", () => {
    expect(parseGenerateMode("style")).toBe("style");
    expect(parseGenerateMode("image")).toBe("image");
    expect(parseGenerateMode("text")).toBe("text");
    expect(parseGenerateMode(null)).toBe("text");
  });
});

describe("contextual generation controls", () => {
  it("uses the same visible steps for tabs and navigation", async () => {
    const { visibleGenerateStep } = await import("./steps");
    expect(visibleGenerateStep("motion", "still")).toBe("look");
    expect(visibleGenerateStep("motion", "video")).toBe("motion");
  });
  it("offers edits with pictures and angles only for subject edits", async () => {
    const { imageUses, canChooseView } = await import("./steps");
    expect(imageUses(false, "keyframe")).toEqual(["keyframe", "sheet"]);
    expect(imageUses(false, "first")).toEqual(["keyframe", "sheet", "first"]);
    expect(imageUses(false, "last")).not.toContain("first");
    expect(imageUses(true, "keyframe")).toContain("edit");
    expect(imageUses(false, "edit")).toContain("edit");
    expect(canChooseView("still", "edit", [{ role: "identity" }])).toBe(true);
    expect(canChooseView("still", "edit", [{ role: "object" }])).toBe(true);
    expect(canChooseView("still", "edit", [])).toBe(false);
    expect(canChooseView("still", "edit", [{ role: "style" }])).toBe(false);
    expect(canChooseView("still", "sheet", [{ role: "identity" }])).toBe(false);
    expect(canChooseView("video", "edit", [{ role: "identity" }])).toBe(false);
  });
});
