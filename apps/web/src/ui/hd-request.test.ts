import { describe, expect, it } from "vitest";
import { hdRequest, suggestedHdMode, type HdDraft } from "./hd-request";

const draft: HdDraft = {
  id: "job_draft",
  payload: { durationSec: 6, aspectRatio: "9:16", prompt: "A paper boat", mode: "image", startImageAssetId: "ast_start", cameraPresetId: "dolly", generateAudio: true, references: [] },
  result: { artifactSha256: "sha", resolution: "720p" },
};

describe("Make it HD", () => {
  it("finishes the exact draft it names, with that draft's own settings", () => {
    expect(hdRequest(draft, "upscale-draft", "key")).toEqual({
      quality: "final", reviewKey: "key", hdMode: "upscale-draft", draftJobId: "job_draft", draftSha256: "sha", durationSec: 6, aspectRatio: "9:16",
      startImageAssetId: "ast_start", lastImageAssetId: null, prompt: "A paper boat", mode: "image", cameraPresetId: "dolly", stylePresetId: null, generateAudio: true, references: [],
    });
  });
  it("leaves the finish to the server when none is chosen, and fills a bare take's defaults", () => {
    const request = hdRequest({ id: "job_bare", payload: {} });
    expect(request).not.toHaveProperty("hdMode");
    expect(request).toMatchObject({ draftSha256: null, durationSec: 4, aspectRatio: "16:9", mode: "text", generateAudio: false, references: [] });
  });
  it("suggests enlarging a 720p draft, re-rendering anything else, and nothing for a photoreal look", () => {
    expect(suggestedHdMode(draft)).toBe("upscale-draft");
    expect(suggestedHdMode({ ...draft, result: { resolution: "480p" } })).toBe("rerender");
    expect(suggestedHdMode({ ...draft, result: null })).toBe("rerender");
    expect(suggestedHdMode({ ...draft, payload: { ...draft.payload, compile: { look: { photoreal: true } } } })).toBeNull();
  });
});
