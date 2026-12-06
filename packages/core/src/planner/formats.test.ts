import { describe, expect, it } from "vitest";
import { AD_FORMATS, adFormat } from "./world.js";

describe("ad formats", () => {
  it("five ad formats", () => {
    expect(AD_FORMATS).toHaveLength(5);
    expect(AD_FORMATS.map((row) => row.id)).toEqual([
      "talking-head",
      "podcast-16-9",
      "creator-9-16",
      "lifestyle",
      "greenscreen",
    ]);
    expect(adFormat("talking-head")?.aspect).toBe("9:16");
    expect(adFormat("missing")).toBeNull();
  });
});
