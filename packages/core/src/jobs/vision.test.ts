import { describe, expect, it } from "vitest";
import { schemaForPin } from "../provider/fake/catalog.js";
import { imageOnlyVisionSchema, mediaVisionSchema } from "../provider/fake/schemas.js";
import { presetFor } from "../provider/presets.js";
import { buildVisionInput, visionSlotLabel, withVisionLabels } from "./vision.js";

const images = ["https://files.example/fake/assets/a", "https://files.example/fake/assets/b"];

describe("buildVisionInput", () => {
  it("sends images for the stills schema and omits unknown keys", () => {
    const input = buildVisionInput(imageOnlyVisionSchema(), { prompt: "score this", images });
    expect(input).toEqual({ prompt: "score this", images });
    expect(input).not.toHaveProperty("media");
    expect(input).not.toHaveProperty("video");
  });

  it("sends image urls and the listed model for the Fal vision schema", () => {
    const pin = presetFor("qaVision", "fal", "medium");
    const input = buildVisionInput(schemaForPin(pin!), { prompt: "score this", images, modelId: pin!.version });
    expect(input).toEqual({ prompt: "score this", image_urls: images, model: "google/gemini-2.5-flash" });
  });

  it("sends media for the chosen low vision schema", () => {
    const input = buildVisionInput(mediaVisionSchema(), { prompt: "score this", images });
    expect(input).toEqual({ prompt: "score this", media: images[0] });
    expect(input).not.toHaveProperty("images");
  });

  it("labels frames and reference roles in order", () => {
    expect(visionSlotLabel({ url: "https://files.example/a", role: "identity", strength: 0.3 })).toBe(
      "Character weight 0.3",
    );
    expect(visionSlotLabel({ url: "https://files.example/b", role: "colour", strength: 1 })).toBe("Colour weight 1");
    expect(
      withVisionLabels("score this", [
        { url: "https://files.example/f", label: "10 percent frame" },
        { url: "https://files.example/a", label: "Character weight 0.3" },
      ]),
    ).toBe("score this\n\nImages:\n1. 10 percent frame\n2. Character weight 0.3");
  });
});
