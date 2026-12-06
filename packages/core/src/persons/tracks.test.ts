import { expect, it } from "vitest";
import { collapsePersonTracks, linkPersonFrame, syntheticSubject, type PersonTrack, type PersonObservation } from "./tracks.js";
const hit = (tSec: number, x: number, embedding: number[]): PersonObservation => ({ tSec, box: [x, 0, x + 0.1, 0.8], faceBox: [x, 0, x + 0.1, 0.1], faceArea: 0.01, embedding, clothing: [x, 1], mask: `${tSec}-${x}.png` });
it("re-identifies two people across a cut, crossing positions and long exits", () => {
  const people: PersonTrack[] = [];
  linkPersonFrame(people, [hit(0, 0.1, [1, 0, 0]), hit(0, 0.7, [0, 1, 0])], 0.125);
  linkPersonFrame(people, [hit(5, 0.1, [0, 1, 0]), hit(5, 0.7, [1, 0, 0])], 0.125);
  linkPersonFrame(people, [hit(20, 0.4, [1, 0, 0])], 0.125);
  expect(people).toHaveLength(2);
  expect(people[0]!.observations.map(row => row.tSec)).toEqual([0, 5, 20]);
  expect(people[1]!.observations.map(row => row.box[0])).toEqual([0.7, 0.1]);
});
it("creates a new person on no match, assigns each track once and bounds the bank", () => {
  const people: PersonTrack[] = [];
  for (let t = 0; t < 10; t++) linkPersonFrame(people, [hit(t, 0.1, [1, 0, 0])], 0.125);
  linkPersonFrame(people, [hit(10, 0.1, [0, 0, 1]), hit(10, 0.2, [1, 0, 0])], 0.125);
  expect(people).toHaveLength(2);
  expect(people[0]!.embeddings).toHaveLength(5);
  expect(people[1]!.id).toBe("P2");
  expect(people[0]!.observations.filter(row => row.tSec === 10)).toHaveLength(1);
});
it("collapses face fragments of one subject and keeps two people who share a frame", () => {
  const a: PersonTrack = { id: "P1", embeddings: [[1, 0]], visibleSec: 1, firstClearX: 0.2, clearFaceArea: 0.1, observations: [hit(0, 0.2, [1, 0])] };
  const b: PersonTrack = { id: "P2", embeddings: [[1, 0]], visibleSec: 1, firstClearX: 0.21, clearFaceArea: 0.1, observations: [hit(2, 0.21, [1, 0])] };
  const c: PersonTrack = { id: "P3", embeddings: [[0, 1]], visibleSec: 1, firstClearX: 0.8, clearFaceArea: 0.1, observations: [hit(0, 0.8, [0, 1])] };
  const merged = collapsePersonTracks([a, b, c]);
  expect(merged.map((row) => row.id)).toEqual(["P1", "P3"]);
  expect(merged[0]!.observations).toHaveLength(2);
  const sameFrame = collapsePersonTracks([
    { ...a, observations: [hit(0, 0.2, [1, 0])] },
    { id: "P4", embeddings: [[1, 0]], visibleSec: 1, firstClearX: 0.5, clearFaceArea: 0.1, observations: [hit(0, 0.5, [1, 0])] },
  ]);
  expect(sameFrame).toHaveLength(2);
  const stacked = collapsePersonTracks([
    { ...a, observations: [hit(0, 0.2, [1, 0])] },
    { id: "P5", embeddings: [[1, 0]], visibleSec: 1, firstClearX: 0.21, clearFaceArea: 0.1, observations: [hit(0, 0.21, [1, 0])] },
  ]);
  expect(stacked.map((row) => row.id)).toEqual(["P1"]);
  const overlapNoFace = collapsePersonTracks([
    { ...a, observations: [hit(0, 0.2, [1, 0])] },
    { id: "P6", embeddings: [[0, 1]], visibleSec: 1, firstClearX: 0.21, clearFaceArea: 0.1, observations: [hit(0, 0.21, [0, 1])] },
  ]);
  expect(overlapNoFace).toHaveLength(2);
});
it("collapses adjacent faceless boxes and mints a full-frame subject", () => {
  const left: PersonTrack = { id: "P2", embeddings: [], visibleSec: 1, firstClearX: 0.4, clearFaceArea: 0, observations: [{ tSec: 0, box: [0.3, 0.2, 0.5, 0.8], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0 }] };
  const right: PersonTrack = { id: "P5", embeddings: [], visibleSec: 1, firstClearX: 0.45, clearFaceArea: 0, observations: [{ tSec: 0.2, box: [0.35, 0.2, 0.55, 0.8], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0 }] };
  expect(collapsePersonTracks([left, right]).map((row) => row.id)).toEqual(["P2"]);
  const subject = syntheticSubject(2, 1);
  expect(subject.id).toBe("P1");
  expect(subject.embeddings).toEqual([]);
  expect(subject.observations.map((row) => row.box)).toEqual([[0, 0, 1, 1], [0, 0, 1, 1]]);
});
