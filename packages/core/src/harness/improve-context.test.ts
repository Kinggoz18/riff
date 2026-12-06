import { describe, expect, it } from "vitest";
import { improvableWords, improveSystem, parseImprove, takeContext } from "./improve.js";
import { resolveProfile } from "./profiles/index.js";
import { withContext } from "../jobs/edit.js";
import type { CastItem } from "./memory.js";

const item = (id: string, name: string, kind: CastItem["kind"], description = ""): CastItem => ({ id, name, kind, sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description, pin: "named", identityAssets: [] });
const cast = [item("c1", "Maya", "person", "30s, short black hair, green bomber jacket"), item("c2", "Ines", "person", "red coat"), item("p1", "the light blue smartphone", "product", "a light blue phone with three cameras")];

describe("what an improvement keeps", () => {
  it("names the people and product in the take, and its place, and nobody else", () => {
    const text = takeContext({ cast, words: "Maya taps the phone on a bench", subjectIds: ["p1"], setting: "a sunny park" });
    expect(text).toBe("Maya: 30s, short black hair, green bomber jacket. Keep Maya looking exactly the same: face, hair, skin tone and clothes. Keep the light blue smartphone exactly as it is (a light blue phone with three cameras). Setting: a sunny park.");
    expect(text).not.toContain("Ines");
    expect(takeContext({ cast, words: "Rain on a window" })).toBe("");
  });
  it("a Planner shot keeps its labelled lines; only its description is rewritten", () => {
    const shot = "Maya waves at the door Lens: 35mm. Motion: She waves. Ends with: She steps out.\nPeople in frame are limited to Maya (at most one person). Setting: Hall: a long hall.";
    const split = improvableWords(shot);
    expect(split.words).toBe("Maya waves at the door");
    expect(split.rejoin("Medium shot. Maya waves warmly at the open door.")).toBe("Medium shot. Maya waves warmly at the open door. Lens: 35mm. Motion: She waves. Ends with: She steps out.\nPeople in frame are limited to Maya (at most one person). Setting: Hall: a long hall.");
    expect(improvableWords("A fox runs.").words).toBe("A fox runs.");
  });
  it("Improve is told the media, who is in it and the model's limit, and its answer is kept under that limit", () => {
    const still = improveSystem(resolveProfile("bytedance/seedream-4.5"), { imageToVideo: false, castNames: ["Maya"], media: "image", context: "Maya: green jacket.", maxChars: 300 });
    expect(still).toContain("picture prompt");
    expect(still).toContain("No camera motion");
    expect(still).toContain("Keep these true and call them by these names: Maya: green jacket.");
    expect(still).toContain("under 300 characters");
    const long = `${"Maya walks along the river at dusk. ".repeat(20)}`.trim();
    const read = parseImprove(JSON.stringify({ prompt: long }), "Maya walks.", ["Maya"], 120);
    expect(read.prompt.length).toBeLessThanOrEqual(120);
  });
  it("an edit's context is cut at whole sentences to fit, and the change is never cut", () => {
    expect(withContext("Change this: smile.", "Maya: green jacket. Setting: a park.", 45)).toBe("Change this: smile. Maya: green jacket.");
    expect(withContext("Change this: smile.", "Maya: green jacket.", 10)).toBe("Change this: smile.");
    expect(withContext("Change this: smile.", "", 100)).toBe("Change this: smile.");
  });
});
