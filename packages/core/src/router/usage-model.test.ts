import { describe, expect, it } from "vitest";
import { usageFromPaid } from "./role.js";

const model = (id: string, version: string | null) => usageFromPaid({
  userId: "local", jobId: "job_1", role: "videoEdit", pick: { provider: "fal", id, version } as never,
  result: { predictionId: "call_1", costMicroUsd: 1, costSource: "reported" } as never,
}).model;

describe("the model a cost is filed under", () => {
  it("is its name, with a version only when the provider gives one of its own", () => {
    expect(model("luma/agent/ray/v3.2/video-to-video", "luma/agent/ray/v3.2/video-to-video")).toBe("luma/agent/ray/v3.2/video-to-video");
    expect(model("owner/name", "0a1b2c")).toBe("owner/name:0a1b2c");
    expect(model("owner/name", null)).toBe("owner/name");
  });
});
