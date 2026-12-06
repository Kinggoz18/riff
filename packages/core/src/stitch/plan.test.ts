import { describe, expect, it } from "vitest";
import { stitchPlan } from "./plan.js";

const clip = (over: Partial<Parameters<typeof stitchPlan>[0][number]> = {}) => ({
  id: "sht_1",
  assetId: "ast_1",
  width: 64,
  height: 64,
  codec: "h264",
  hasAudio: true,
  ...over,
});

describe("stitchPlan", () => {
  it("matching probes copy", () => {
    expect(stitchPlan([clip(), clip({ id: "sht_2", assetId: "ast_2" })])).toEqual({
      mode: "copy",
      padAspect: null,
      mixAudio: false,
    });
  });

  it("a size mismatch encodes", () => {
    expect(stitchPlan([clip(), clip({ id: "sht_2", assetId: "ast_2", width: 128, height: 72 })])).toEqual({
      mode: "encode",
      padAspect: "64:64",
      mixAudio: false,
    });
  });

  it("mixed audio sets mixAudio and encode", () => {
    expect(stitchPlan([clip({ hasAudio: true }), clip({ id: "sht_2", assetId: "ast_2", hasAudio: false })])).toEqual({
      mode: "encode",
      padAspect: null,
      mixAudio: true,
    });
  });

  it("all silent still copies when size matches", () => {
    expect(stitchPlan([clip({ hasAudio: false }), clip({ id: "sht_2", assetId: "ast_2", hasAudio: false })])).toEqual({
      mode: "copy",
      padAspect: null,
      mixAudio: false,
    });
  });
});
