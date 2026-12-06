import { expect, it } from "vitest";
import { capabilitiesFromSchema, type ModelCapabilities } from "../provider/schema.js";
import { planVideoPieces } from "./pieces.js";
const caps = (min = 3, max = 10): ModelCapabilities => ({ ...capabilitiesFromSchema(null), sourceClip: { min, max, totalMax: max, count: 1, sizeMb: null, pxRange: null, minFps: null }, output: { min, max, step: 1, durations: [], resolutions: "none" } });
it.each([true, false])("splits 20 seconds into two equal 10-second calls with source=%s", hasSource => {
  const plan = planVideoPieces({ durationSec: 20, caps: caps(), hasSource });
  expect(plan.pieces.map(piece => piece.durationSec)).toEqual([10, 10]);
  expect(plan.pieces.map(piece => piece.callSec)).toEqual([10, 10]);
  expect(plan.pieces[1]!.overlapSec).toBe(0);
});
it("prefers nearby shot cuts to pauses and uses overlap only on other cuts with room", () => {
  const shot = planVideoPieces({ durationSec: 18, caps: caps(), hasSource: true, hints: { shots: [8.5], pauses: [9] } });
  expect(shot.pieces[1]).toMatchObject({ startSec: 8.5, shotCut: true, overlapSec: 0 });
  const pause = planVideoPieces({ durationSec: 18, caps: caps(), hasSource: true, hints: { shots: [], pauses: [9] } });
  expect(pause.pieces[1]).toMatchObject({ startSec: 8.5, overlapSec: 0.5 });
  expect(pause.pieces.reduce((sum, piece) => sum + piece.durationSec - piece.overlapSec, 0)).toBe(18);
});
it("does not produce undersized tails and rejects an impossible minimum", () => {
  expect(planVideoPieces({ durationSec: 21, caps: caps(4), hasSource: true }).pieces.map(piece => piece.durationSec)).toEqual([7, 7.5, 7.5]);
  expect(() => planVideoPieces({ durationSec: 11, caps: caps(8), hasSource: true })).toThrow(/between 8 and 10/);
});
it("uses actual discrete output durations while preserving the planned source windows", () => {
  const limits = caps(4, 8); limits.output.durations = [4, 6, 8];
  const plan = planVideoPieces({ durationSec: 20, caps: limits, hasSource: false });
  expect(plan.pieces).toHaveLength(3);
  expect(plan.pieces.every(piece => [4, 6, 8].includes(piece.callSec))).toBe(true);
});
it("adds legal pieces rather than cutting during an entrance or exit", () => {
  const observation = { tSec: 9.9, box: [0, 0, 1, 1] as [number, number, number, number], faceBox: null, embedding: [1, 0], clothing: [1], mask: "mask", faceArea: 0.1 };
  const map: import("./map.js").IdentityMap = { version: 1, sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", characters: [], bindings: [], margin: 0.08, analysis: { version: 1, durationSec: 20, sampleFps: 8, modelHash: "model", persons: [{ id: "P1", observations: [observation], embeddings: [[1, 0]], visibleSec: 0.125, firstClearX: 0.5, clearFaceArea: 0.1 }] } };
  const plan = planVideoPieces({ durationSec: 20, caps: caps(), hasSource: true, map });
  expect(plan.pieces).toHaveLength(3);
  expect(plan.pieces.slice(1).every(piece => Math.abs(piece.startSec - 9.9) > 0.5)).toBe(true);
});
it("keeps real source cuts even when face tracks change at those cuts", () => {
  const row = { tSec: 6.875, box: [0.1, 0.1, 0.3, 0.4] as [number, number, number, number], faceBox: null, embedding: [1, 0], clothing: [], mask: "", faceArea: 0.1 };
  const map: import("./map.js").IdentityMap = { version: 1, sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", characters: [], bindings: [], margin: 0.08, analysis: { version: 1, durationSec: 21.042, sampleFps: 8, modelHash: "model", persons: [{ id: "P1", observations: [row, { ...row, tSec: 14.166667 }], embeddings: [[1, 0]], visibleSec: 1, firstClearX: 0.2, clearFaceArea: 0.1 }] } };
  const plan = planVideoPieces({ durationSec: 21.042, caps: caps(), hasSource: true, map, hints: { shots: [6.875, 14.166667, 16.125, 17.875, 19.416667], pauses: [] } });
  expect(plan.pieces.map(piece => piece.startSec)).toEqual([0, 6.875, 14.166667]);
  expect(plan.pieces.slice(1).map(piece => [piece.shotCut, piece.overlapSec])).toEqual([[true, 0], [true, 0]]);
});

// A signer's hands cross the face, so the face track drops out and comes back many times. Nobody enters or leaves.
const faceRow = (tSec: number) => ({ tSec, box: [0.3, 0.1, 0.7, 0.9] as [number, number, number, number], faceBox: null, embedding: [1, 0], clothing: [1], mask: "mask", faceArea: 0.1 });
const mapOf = (durationSec: number, tracks: number[][]): import("./map.js").IdentityMap => ({ version: 1, sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", characters: [], bindings: [], margin: 0.08, analysis: { version: 1, durationSec, sampleFps: 8, modelHash: "model", persons: tracks.map((times, i) => ({ id: `P${i + 1}`, observations: times.map(faceRow), embeddings: [[1, 0]], visibleSec: times.length / 8, firstClearX: 0.5, clearFaceArea: 0.1 })) } });
/** One person on screen from start to end, seen for `on` seconds and lost for `off` seconds, again and again. */
const flicker = (durationSec: number, on: number, off: number) => { const times: number[] = []; for (let t = 0; t < durationSec; t += 0.125) if (t % (on + off) < on) times.push(Math.round(t * 1000) / 1000); return times; };

it("does not read a face that drops out for under a second as someone leaving and entering", async () => {
  const { personTransitions, TRACK_BRIDGE_SEC } = await import("./pieces.js");
  for (const off of [0.25, 0.5, 0.75]) expect(personTransitions(mapOf(30, [flicker(30, 0.5, off)])), `gap ${off}`).toEqual([]);
  // A person who really leaves for longer than the bridge and returns still counts, at both moments.
  const away = personTransitions(mapOf(30, [[...flicker(10, 1, 0), ...flicker(30, 1, 0).filter((t) => t >= 14)]]));
  expect(away).toHaveLength(2);
  expect(TRACK_BRIDGE_SEC).toBe(1);
});

it("plans a signing clip in the fewest pieces, with no join marked as close", () => {
  const plan = planVideoPieces({ durationSec: 30, caps: caps(), hasSource: true, map: mapOf(30, [flicker(30, 0.5, 0.5)]) });
  expect(plan.pieces).toHaveLength(3);
  expect(plan.closeCuts).toBeUndefined();
});

it("never refuses a clip for where people enter and leave: it cuts at the quietest point and says so", () => {
  // Someone enters or leaves every 0.6 s for the whole clip: no join can be half a second clear, with three pieces or four.
  const busy = mapOf(30, Array.from({ length: 24 }, (_, i) => flicker(30, 1, 0).filter((t) => t >= i * 1.2 && t < i * 1.2 + 0.6 + (i % 2) * 2.4)));
  const plan = planVideoPieces({ durationSec: 30, caps: caps(), hasSource: true, map: busy });
  expect(plan.pieces.length).toBeLessThanOrEqual(4);
  expect(plan.closeCuts?.length).toBeGreaterThan(0);
  for (const cut of plan.closeCuts!) expect(cut.clearSec).toBeLessThanOrEqual(0.5);
  expect(plan.pieces.reduce((sum, piece) => sum + piece.endSec - piece.startSec - piece.overlapSec, 0)).toBeCloseTo(30, 3);
  for (const piece of plan.pieces) expect(piece.durationSec).toBeLessThanOrEqual(10 + 1e-6);
});
