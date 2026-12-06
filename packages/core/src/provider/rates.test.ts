import { describe, expect, it } from "vitest";
import { estimateVideo } from "./rates.js";

const input = { durationSec: 4, resolution: "720p", mode: "text" as const, generateAudio: false, referenceImages: 0 };

describe("estimateVideo", () => {
  it("cents per 720p second times duration", () => {
    expect(estimateVideo({ rates: { cents_per_video_output_second_720p: "3" } }, input)).toBe(120_000);
  });

  it("token-only rates return null", () => {
    expect(estimateVideo({ rates: { video_tokens: "0.002" } }, input)).toBeNull();
  });

  it("missing rates return null", () => {
    expect(estimateVideo({ rates: {} }, input)).toBeNull();
  });

  it("prefers a listed audio tariff when generateAudio is on", () => {
    const rates = { usd_per_second: "0.20", usd_per_second_with_audio: "0.40" };
    expect(estimateVideo({ rates }, input)).toBe(800_000);
    expect(estimateVideo({ rates }, { ...input, generateAudio: true })).toBe(1_600_000);
  });
});
