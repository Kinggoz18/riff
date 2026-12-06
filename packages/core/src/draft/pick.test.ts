import { describe, expect, it } from "vitest";
import { capabilitiesFromSchema, type OpenApiSchema } from "../provider/schema.js";
import { hdGateValid, hdNote, openTweak, pickResolutions } from "./pick.js";

function caps(resolutions: string[]) {
  const schema: OpenApiSchema = {
    components: {
      schemas: {
        Input: {
          properties: { prompt: { type: "string" }, duration: { type: "integer" }, resolution: { type: "string", enum: resolutions } },
          required: ["prompt"],
        },
        Output: { type: "string", format: "uri" },
      },
    },
  };
  return capabilitiesFromSchema(schema);
}

describe("draft to hd", () => {
  it("prefers 480p for draft", () => {
    expect(pickResolutions(caps(["1080p", "720p", "480p"])).draftResolution).toBe("480p");
  });

  it("make it hd has no cost line", () => {
    expect(hdNote(true)).toBe("Then upscale.");
    expect(hdNote(false)).toBeNull();
  });

  it("hd refused when draft hash changed", () => {
    expect(hdGateValid("aaa", "aaa")).toBe(true);
    expect(hdGateValid("aaa", "bbb")).toBe(false);
    expect(hdGateValid(null, "aaa")).toBe(false);
  });

  it("tweak creates a new job", () => {
    const inputs = { prompt: "walk" };
    const next = openTweak(inputs);
    expect(next.quality).toBe("draft");
    expect(next.inputs).toEqual(inputs);
    expect(next.inputs).not.toBe(inputs);
  });
});
