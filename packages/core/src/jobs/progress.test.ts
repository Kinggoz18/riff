import { describe, expect, it } from "vitest";
import { formatEta, jobNeedsYou, outcomeLabel, progressCopy, workLine } from "./progress.js";

describe("progress copy", () => {
  it("maps job status to outcome words", () => {
    expect(outcomeLabel("queued")).toBe("Queued");
    expect(outcomeLabel("running")).toBe("Working");
    expect(outcomeLabel("succeeded")).toBe("Ready");
    expect(outcomeLabel("failed")).toBe("Failed");
    expect(outcomeLabel("cancelled")).toBe("Failed");
    expect(outcomeLabel("running", true)).toBe("Needs you");
    expect(outcomeLabel("failed", true)).toBe("Needs you");
    expect(jobNeedsYou({ status: "failed", error: { code: "budget" } })).toBe(true);
    expect(jobNeedsYou({ status: "failed", error: { code: "timeout" } })).toBe(false);
    expect(jobNeedsYou({ status: "failed", error: { code: "likeness_rejected" } })).toBe(false);
    expect(jobNeedsYou({ status: "succeeded", error: null })).toBe(false);
  });

  it("writes a user progress line without a percent or stage id", () => {
    expect(progressCopy({ kind: "video", etaSec: 120 })).toBe("Making your draft · about 2 min left");
    expect(progressCopy({ kind: "video", quality: "final", etaSec: 40 })).toBe("Making it HD · about 40 s left");
    expect(progressCopy({ kind: "image" })).toBe("Making your still");
    expect(workLine("plan")).toBe("Planning shots");
    expect(workLine("plan", null, "improve")).toBe("Improving the prompt");
    expect(workLine("plan", null, "scene")).toBe("Drafting the layout");
    expect(workLine("plan", null, "tailor")).toBe("Tailoring the direction");
  });

  it("formats leftover time in plain words", () => {
    expect(formatEta(120)).toBe("about 2 min left");
    expect(formatEta(50)).toBe("under a minute left");
    expect(formatEta(12)).toBe("about 12 s left");
    expect(formatEta(null)).toBeNull();
  });
});
