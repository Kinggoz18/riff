import { describe, expect, it } from "vitest";
import { FAL_SCHEMA_SNAPSHOT } from "../provider/fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../provider/replicate/snapshot.js";
import { editChoices } from "./edit.js";

describe("the Editor's Extend lengths and Reframe shapes follow the edit model picked", () => {
  it("reads each model's own lists, and nothing where it lists none", () => {
    // Kling O1 makes 5 or 10 seconds in three shapes; Gemini Omni 3 to 15 seconds in two; Luma Ray lists neither.
    expect(editChoices(REPLICATE_SCHEMA_SNAPSHOT["kwaivgi/kling-o1"])).toEqual({ seconds: [5, 10], aspects: ["16:9", "9:16", "1:1"] });
    expect(editChoices(REPLICATE_SCHEMA_SNAPSHOT["google/gemini-omni-1.2-flash"])).toEqual({ seconds: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15], aspects: ["16:9", "9:16"] });
    expect(editChoices(FAL_SCHEMA_SNAPSHOT["luma/agent/ray/v3.2/video-to-video"])).toEqual({ seconds: null, aspects: null });
  });
});
