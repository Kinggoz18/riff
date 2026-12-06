import { expect, it } from "vitest";
import { bindPersonMap, castGroups } from "./map.js";
import type { PersonAnalysis } from "./tracks.js";
const analysis: PersonAnalysis = { version: 1, durationSec: 20, sampleFps: 8, modelHash: "model", persons: [
  { id: "P1", visibleSec: 10, clearFaceArea: 0.1, firstClearX: 0.1, embeddings: [[1, 0]], observations: [] },
  { id: "P2", visibleSec: 20, clearFaceArea: 0.1, firstClearX: 0.8, embeddings: [[0, 1]], observations: [] },
  { id: "P3", visibleSec: 10, clearFaceArea: 0.2, firstClearX: 0.9, embeddings: [[0, 0]], observations: [] },
] };
it("freezes cast order onto visible time, face size and position while keeping extra people original", () => {
  const groups = castGroups(["A", "B"].map(id => ({ source: { type: "asset", id }, role: "identity", strength: 1 })));
  const map = bindPersonMap({ sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", analysis, characters: groups.map(group => ({ ...group, embeddings: [[1, 0], [1, 0], [1, 0]] })) });
  expect(map.bindings).toEqual([{ personId: "P1", characterKey: null }, { personId: "P2", characterKey: "asset:A" }, { personId: "P3", characterKey: "asset:B" }]);
  analysis.persons[0]!.visibleSec = 100;
  expect(map.analysis.persons[0]!.visibleSec).toBe(10);
  expect(JSON.parse(JSON.stringify(map))).toEqual(map);
});
it("Recast binds face stills left to right and leaves extra people original", () => {
  const groups = castGroups(["A", "B"].map(id => ({ source: { type: "asset", id }, role: "identity", strength: 1 })));
  const map = bindPersonMap({ sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", analysis, characters: groups.map(group => ({ ...group, embeddings: [[1, 0], [1, 0], [1, 0]] })) }, { allowFaceless: true });
  expect(map.bindings).toEqual([{ personId: "P1", characterKey: "asset:A" }, { personId: "P2", characterKey: "asset:B" }, { personId: "P3", characterKey: null }]);
});
it("Recast binds two stills onto ten faces and one still onto five extras", () => {
  const crowd: PersonAnalysis = { version: 1, durationSec: 8, sampleFps: 8, modelHash: "model", persons: Array.from({ length: 10 }, (_, i) => ({ id: `P${i + 1}`, visibleSec: 8, clearFaceArea: 0.1, firstClearX: i / 10, embeddings: [[1, 0]], observations: [] })) };
  const two = bindPersonMap({ sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", analysis: crowd, characters: ["A", "B"].map((id) => ({ key: `asset:${id}`, name: id, references: [], embeddings: [[1], [1], [1]] })) }, { allowFaceless: true });
  expect(two.bindings.filter((row) => row.characterKey).map((row) => row.personId)).toEqual(["P1", "P2"]);
  expect(two.bindings.filter((row) => !row.characterKey)).toHaveLength(8);
  const extras: PersonAnalysis = { ...crowd, persons: crowd.persons.slice(0, 5) };
  const one = bindPersonMap({ sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", analysis: extras, characters: [{ key: "asset:A", name: "A", references: [], embeddings: [[1], [1], [1]] }] }, { allowFaceless: true });
  expect(one.bindings).toEqual([{ personId: "P1", characterKey: "asset:A" }, { personId: "P2", characterKey: null }, { personId: "P3", characterKey: null }, { personId: "P4", characterKey: null }, { personId: "P5", characterKey: null }]);
});
it("Recast binds a faceless still to a faceless subject and skips extra stills", () => {
  const analysis: PersonAnalysis = { version: 1, durationSec: 4, sampleFps: 8, modelHash: "model", persons: [
    { id: "P1", visibleSec: 4, clearFaceArea: 0.2, firstClearX: 0.2, embeddings: [[1, 0]], observations: [] },
    { id: "P2", visibleSec: 4, clearFaceArea: 0, firstClearX: 0.7, embeddings: [], observations: [] },
  ] };
  const map = bindPersonMap({ sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", analysis, characters: [
    { key: "asset:car", name: "Car", references: [], embeddings: [] },
    { key: "asset:spare", name: "Spare", references: [], embeddings: [] },
  ] }, { allowFaceless: true });
  expect(map.bindings).toEqual([{ personId: "P1", characterKey: null }, { personId: "P2", characterKey: "asset:car" }]);
});
it("groups all existing character views without grouping equal display names", () => {
  const group = castGroups(["a", "a", "b"].map((id, i) => ({ source: { type: "asset", id: String(i) }, character: "Alex", characterSource: id, role: "identity", strength: 1 })));
  expect(group.map(row => row.references.length)).toEqual([2, 1]);
});

// A job with six face tracks, two of them the men in the clip (3.5 s and 1.6 s) and four fragments of 0.125 to 0.375 s.
it("binds characters to the people seen longest, never to a fragment while a longer track goes unbound", async () => {
  const { bindPersonMap } = await import("./map.js");
  const person = (id: string, visibleSec: number, firstClearX: number) => ({ id, observations: [], embeddings: [[1, 0], [1, 0], [1, 0]], visibleSec, firstClearX, clearFaceArea: 0.05 });
  const character = (key: string) => ({ key, name: key, references: [], embeddings: [[1, 0], [1, 0], [1, 0]] });
  const persons = [person("P1", 3.5, 0.62), person("P5", 0.125, 0.1), person("P6", 0.125, 0.9), person("P7", 0.375, 0.5), person("P9", 0.25, 0.2), person("P10", 1.6, 0.7)];
  const map = bindPersonMap({ sourceAssetId: "s", sourceHash: "h", analysisKey: "k", analysis: { version: 1, durationSec: 29.7, sampleFps: 8, modelHash: "m", persons }, characters: [character("A"), character("B")] }, { allowFaceless: true });
  const bound = map.bindings.filter((row) => row.characterKey);
  expect(bound.map((row) => row.personId).sort()).toEqual(["P1", "P10"]);
  // Left to right among those chosen: P1 stands left of P10.
  expect(bound.find((row) => row.personId === "P1")!.characterKey).toBe("A");
  const shortestBound = Math.min(...bound.map((row) => persons.find((p) => p.id === row.personId)!.visibleSec));
  for (const row of map.bindings.filter((b) => !b.characterKey)) expect(persons.find((p) => p.id === row.personId)!.visibleSec).toBeLessThanOrEqual(shortestBound);
});
