import { expect, it } from "vitest";
import { recastReplacementReview } from "./recast-quality.js";
it.each([[null, "stop"], [0, "stop"], [49, "stop"], [50, "review"], [60, "review"], [69, "review"], [70, "pass"], [100, "pass"]] as const)("replacement score %s is %s", (score, state) => {
  expect(recastReplacementReview(score).state).toBe(state);
});
it("does not let a lower review setting bypass the minimum", () => {
  expect(recastReplacementReview(40, 20).state).toBe("stop");
});

it("judges the requested change and preserves source identity in outfit/style modes", async () => {
  const { recastReplacementPrompt, recastCheckMap } = await import("./recast-quality.js");
  const { bindPersonMap } = await import("../persons/map.js");
  const original = [1, 0], still = [0, 1];
  const map = bindPersonMap({ sourceAssetId: "source", sourceHash: "hash", analysisKey: "hash", analysis: { version: 1, durationSec: 4, modelHash: "model", sampleFps: 8, persons: [{ id: "P1", embeddings: [original], observations: [], firstClearX: 0.5, visibleSec: 4, clearFaceArea: 0.1 }] }, characters: [{ key: "ref", name: "Character 1", references: [], embeddings: [still] }] }, { allowFaceless: true });
  expect(recastCheckMap(map, "transfer", null)).toBe(map);
  expect(recastCheckMap(map, "swap", "character")).toBe(map);
  expect(recastCheckMap(map, "swap", "outfit").characters[0]!.embeddings).toEqual([original]);
  expect(recastCheckMap(map, "restyle", null).characters[0]!.embeddings).toEqual([original]);
  expect(map.characters[0]!.embeddings).toEqual([still]);
  expect(recastReplacementPrompt("swap", "outfit")).toContain("preserve the original face");
  expect(recastReplacementPrompt("restyle", null)).toContain("preserve original identities");
});

it("does not accept recognizable cast performing unrelated motion", () => {
  expect(recastReplacementReview(90, 70, 35).state).toBe("stop");
  expect(recastReplacementReview(90, 70, 60).state).toBe("review");
  expect(recastReplacementReview(90, 70, Number.NaN).state).toBe("stop");
});
