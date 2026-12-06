import { expect, it } from "vitest";
import { evidenceCoverage, independentTimes, persistentContradiction, recastBoundCast, subjectPresenceAt, windowPresence } from "./presence.js";
import type { IdentityMap } from "./map.js";
import type { PersonTrack } from "./tracks.js";

const p1: PersonTrack = {
  id: "P1",
  embeddings: [[0, 1]],
  visibleSec: 7,
  firstClearX: 0.8,
  clearFaceArea: 0.03,
  observations: [
    { tSec: 0.75, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: [0, 1], clothing: [], mask: "", faceArea: 0.03, presence: "observed", kind: "face" },
    { tSec: 1.5, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: [0, 1], clothing: [], mask: "", faceArea: 0.03, presence: "observed", kind: "face" },
  ],
};

it("treats a missed face as unknown, not an exit", () => {
  expect(subjectPresenceAt(p1, 1, 8).state).toBe("unknown");
  expect(windowPresence(p1, 0.95, 1.05, 8).state).toBe("unknown");
});

it("needs an explicit absent mark to report a confirmed exit", () => {
  const gone: PersonTrack = {
    ...p1,
    observations: [...p1.observations, { tSec: 1, box: [0, 0, 0, 0], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0, presence: "absent", kind: "instance" }],
  };
  expect(subjectPresenceAt(gone, 1, 8).state).toBe("absent");
});

it("requires spaced coverage and persistent contradiction", () => {
  expect(independentTimes([0, 0.125, 0.25], 0.5)).toEqual([0]);
  expect(evidenceCoverage([0, 0.125, 0.25], 10)).toBe(false);
  expect(evidenceCoverage([0, 4, 9], 10)).toBe(true);
  expect(persistentContradiction([5])).toBe(false);
  expect(persistentContradiction([2, 5])).toBe(true);
  expect(persistentContradiction([3, 3.125, 3.25, 3.375])).toBe(true);
});

it("keeps native cast slots in original character order", () => {
  const map = {
    characters: [
      { key: "brown", name: "Character 1", references: [], embeddings: [[1, 0]] },
      { key: "beige", name: "Character 2", references: [], embeddings: [[0, 1]] },
    ],
    bindings: [{ personId: "P1", characterKey: "beige" }, { personId: "P4", characterKey: "brown" }],
  } as unknown as IdentityMap;
  expect(recastBoundCast(map).map((row) => `${row.nativeIndex}:${row.name}:${row.personId}`)).toEqual([
    "1:Character 1:P4",
    "2:Character 2:P1",
  ]);
});

it("does not use stacked face tracks as a co-visible left/right anchor", async () => {
  const { coVisiblePlaces } = await import("./presence.js");
  const first = { ...p1, id: "P1", firstClearX: 0.55, observations: [{ ...p1.observations[0]!, tSec: 8.125, box: [0.15, 0.41, 0.47, 0.63] as [number, number, number, number], faceBox: [0.15, 0.41, 0.47, 0.63] as [number, number, number, number] }] };
  const second = { ...p1, id: "P4", firstClearX: 0.28, observations: [{ ...p1.observations[0]!, tSec: 8.125, box: [0.19, 0.42, 0.48, 0.61] as [number, number, number, number], faceBox: [0.19, 0.42, 0.48, 0.61] as [number, number, number, number] }] };
  const places = coVisiblePlaces([first, second]);
  expect(places.get("P4")).toBeLessThan(places.get("P1")!);
});
