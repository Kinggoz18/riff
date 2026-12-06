import { describe, expect, it } from "vitest";
import { outputUrls, predictionText } from "./models.js";

describe("predictionText", () => {
  it("joins concatenate iterators and drops a thinking prefix", () => {
    expect(predictionText(["Here", " you", " go"])).toBe("Here you go");
    expect(predictionText(["scratch {no}", "</think>", '{"shots":[]}'])).toBe('{"shots":[]}');
    expect(predictionText({ text: ["a", "b"] })).toBe("ab");
  });
});

describe("outputUrls", () => {
  it("keeps a uri string and a uri list in order", () => {
    expect(outputUrls("https://files.example/out.mp4")).toEqual(["https://files.example/out.mp4"]);
    expect(outputUrls(["https://files.example/a.mp4", "https://files.example/b.mp4"])).toEqual([
      "https://files.example/a.mp4",
      "https://files.example/b.mp4",
    ]);
  });

  it("prefers named media files over leftover stems and zips", () => {
    expect(
      outputUrls({
        residual: { url: "https://files.example/rest.wav" },
        target: { url: "https://files.example/vocals.wav" },
      }),
    ).toEqual(["https://files.example/vocals.wav", "https://files.example/rest.wav"]);
    expect(
      outputUrls({
        drums: { url: "https://files.example/drums.wav" },
        vocals: { url: "https://files.example/vocals.wav" },
      }),
    ).toEqual(["https://files.example/vocals.wav", "https://files.example/drums.wav"]);
    expect(
      outputUrls({
        boundingbox_frames_zip: { url: "https://files.example/boxes.zip" },
        video: { url: "https://files.example/mask.mp4" },
      }),
    ).toEqual(["https://files.example/mask.mp4", "https://files.example/boxes.zip"]);
  });
});
