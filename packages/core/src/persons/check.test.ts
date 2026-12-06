import { expect, it } from "vitest";
import { checkPieceIdentities, checkRecastPieceIdentities } from "./check.js";
import type { IdentityMap } from "./map.js";
import { syntheticSubject, type PersonAnalysis, type PersonTrack } from "./tracks.js";
const person = (id: string, embedding: number[], seconds: number, swapped = false): PersonTrack => ({ id, embeddings: [embedding, embedding, embedding], visibleSec: seconds, firstClearX: id === "P1" ? 0.2 : 0.8, clearFaceArea: 0.1, observations: Array.from({ length: seconds }, (_, tSec) => { const x = (id === "P1") !== swapped ? 0.1 : 0.7; return { tSec, box: [x, 0.08, x + 0.2, 0.92], faceBox: [x, 0.1, x + 0.12, 0.28], faceArea: 0.02, embedding, clothing: [1], mask: "mask" }; }) });
const analysis = (persons: PersonTrack[], seconds = 20): PersonAnalysis => ({ version: 1, durationSec: seconds, sampleFps: 1, modelHash: "fixture", persons });
const map = (): IdentityMap => ({ version: 1, sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", margin: 0.08, analysis: analysis([person("P1", [0, 0, 1], 20), person("P2", [0, 0, 0, 1], 20)]), characters: [[1, 0], [0, 1]].map((embedding, index) => ({ key: String(index), name: String(index), references: [], embeddings: [embedding, embedding, embedding] })), bindings: [{ personId: "P1", characterKey: "0" }, { personId: "P2", characterKey: "1" }] });
const piece = (index: number) => ({ index, startSec: index * 10, endSec: (index + 1) * 10, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: false });
it("keeps two characters fixed across pieces and source position changes at a cut", () => {
  const frozen = map();
  const first = checkPieceIdentities(frozen, piece(0), analysis([person("P1", [1, 0], 10), person("P2", [0, 1], 10)], 10));
  for (const source of frozen.analysis.persons) for (const row of source.observations) if (row.tSec >= 10) row.box = source.id === "P1" ? [0.7, 0, 0.9, 1] : [0.1, 0, 0.3, 1];
  const checked = checkPieceIdentities(frozen, { ...piece(1), shotCut: true }, analysis([person("P1", [0, 1], 10), person("P2", [1, 0], 10)], 10), first);
  expect(checked.seen).toEqual(["P1", "P2"]);
});
it("rejects a forced swap and missing people instead of matching them by the swapped face", () => {
  expect(() => checkPieceIdentities(map(), piece(0), analysis([person("P1", [0, 1], 10), person("P2", [1, 0], 10)], 10))).toThrow(/P1 crossed/);
  expect(() => checkPieceIdentities(map(), piece(0), analysis([person("P1", [1, 0], 10)], 10))).toThrow(/unmatched|missing/);
});
it("checks the frozen margin and continuity across source-less joins", () => {
  const frozen = map(); frozen.sourceAssetId = null;
  const first = checkPieceIdentities(frozen, piece(0), analysis([person("P1", [1, 0], 10), person("P2", [0, 1], 10)], 10));
  expect(() => checkPieceIdentities(frozen, piece(1), analysis([person("P1", [0, 1], 10), person("P2", [1, 0], 10)], 10), first)).toThrow(/join/);
  const ambiguous = analysis([person("P1", [0.71, 0.70], 10), person("P2", [0, 1], 10)], 10);
  expect(() => checkPieceIdentities(frozen, piece(0), ambiguous)).toThrow(/crossed|matched/);
});

it("rejects an output that loses every person after an initially matching frame", () => {
  const output = analysis([person("P1", [1, 0], 1), person("P2", [0, 1], 1)], 10);
  expect(() => checkPieceIdentities(map(), piece(0), output)).toThrow(/unmatched|missing/);
});
it("Recast matches bound faces to stills and rejects a swap", () => {
  const frozen = map();
  expect(checkRecastPieceIdentities(frozen, piece(0), analysis([person("P1", [1, 0], 10), person("P2", [0, 1], 10)], 10)).seen).toEqual(["P1", "P2"]);
  expect(checkRecastPieceIdentities(frozen, piece(0), analysis([person("P1", [0, 1], 10), person("P2", [1, 0], 10)], 10)).decision?.status).toBe("mismatch");
});
it("Recast occupancy-checks a faceless bound subject and ignores unbound extras", () => {
  const frozen = map();
  frozen.characters[1]!.embeddings = [];
  frozen.bindings[1]!.characterKey = "1";
  const faceless = person("P2", [0, 0], 10);
  faceless.embeddings = [];
  for (const row of faceless.observations) row.embedding = null;
  const extra = person("P3", [0, 0, 1], 10);
  expect(checkRecastPieceIdentities(frozen, piece(0), analysis([person("P1", [1, 0], 10), faceless, extra], 10)).seen).toEqual(["P1", "P2"]);
});
it("Recast rejects a still sprayed onto a second face", () => {
  const frozen = map();
  frozen.bindings = [{ personId: "P1", characterKey: "0" }, { personId: "P2", characterKey: null }];
  frozen.characters = [frozen.characters[0]!];
  expect(checkRecastPieceIdentities(frozen, piece(0), analysis([person("P1", [1, 0], 10), person("P2", [1, 0], 10)], 10)).decision?.status).toBe("duplicate");
  const fragment = person("P3", [1, 0], 10);
  for (const row of fragment.observations) row.box = [0.1, 0, 0.3, 1];
  expect(checkRecastPieceIdentities(frozen, piece(0), analysis([person("P1", [1, 0], 10), fragment], 10)).seen).toEqual(["P1"]);
});

it("Recast compares moving subjects at the same source time inside an overlapping piece", () => {
  const frozen = map();
  const window = { index: 1, startSec: 5.85, endSec: 13.592, durationSec: 7.742, callSec: 8, overlapSec: 0.5, shotCut: false };
  const left = frozen.analysis.persons[0]!;
  const right = frozen.analysis.persons[1]!;
  // The second subject enters after the piece starts; the first moves across the frame.
  left.observations = [0, 1, 2, 3].map(tSec => ({ ...left.observations[0]!, tSec: 5.85 + tSec, box: [tSec < 1 ? 0.1 : 0.7, 0, tSec < 1 ? 0.3 : 0.9, 1] }));
  right.observations = [1, 2, 3].map(tSec => ({ ...right.observations[0]!, tSec: 5.85 + tSec, box: [0.1, 0, 0.3, 1] }));
  const output = analysis([
    { ...person("P8", [1, 0], 1), observations: left.observations.slice(1).map(row => ({ ...row, tSec: row.tSec - 5.85, embedding: [1, 0] })) },
    { ...person("P9", [0, 1], 1), observations: right.observations.map(row => ({ ...row, tSec: row.tSec - 5.85, embedding: [0, 1] })) },
  ], window.durationSec);
  expect(checkRecastPieceIdentities(frozen, window, output).seen).toEqual(["P1", "P2"]);
});

it("Recast checks later observations instead of accepting only the first face", () => {
  const output = analysis([person("P1", [1, 0], 10), person("P2", [0, 1], 10)], 10);
  output.persons[0]!.observations[8]!.embedding = [0, 1];
  expect(checkRecastPieceIdentities(map(), piece(0), output).decision?.status).toBe("uncertain");
});

it("Recast ignores a same-time stacked face but catches a later clone at its new position", () => {
  const frozen = map();
  frozen.bindings[1]!.characterKey = null;
  const output = analysis([person("P1", [1, 0], 10), person("P3", [1, 0], 10)], 10);
  output.persons[1]!.observations[0]!.box = [0.1, 0, 0.3, 1];
  expect(checkRecastPieceIdentities(frozen, piece(0), output).decision?.status).toBe("duplicate");
});

it("Recast does not move an off-screen binding onto another subject", () => {
  const frozen = map();
  frozen.analysis.persons[0]!.observations = frozen.analysis.persons[0]!.observations.slice(0, 10);
  for (const row of frozen.analysis.persons[0]!.observations) row.presence = "observed";
  frozen.analysis.persons[0]!.observations.push({ tSec: 10, box: [0.1, 0, 0.3, 1], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0, presence: "absent", kind: "instance" });
  frozen.bindings[1]!.characterKey = null;
  expect(checkRecastPieceIdentities(frozen, piece(1), analysis([person("P2", [1, 0], 10)], 10)).decision?.status).toBe("duplicate");
});

function patioMap(): IdentityMap {
  const step = 0.125;
  const beige = [0, 1, 0];
  const brown = [1, 0, 0];
  const p1 = person("P1", beige, 1);
  const p4 = person("P4", brown, 1);
  p1.firstClearX = 0.8;
  p4.firstClearX = 0.2;
  p1.embeddings = [beige, beige, beige];
  p4.embeddings = [brown, brown, brown];
  p1.observations = [];
  p4.observations = [];
  for (let tSec = 0; tSec < 7; tSec += step) {
    p1.observations.push({ tSec, box: [0.7, 0.1, 0.95, 0.9], faceBox: tSec === 0 ? [0.92, 0, 1, 0.2] : [0.75, 0.1, 0.9, 0.3], embedding: tSec === 1 ? null : beige, clothing: [], mask: "", faceArea: tSec === 0 ? 0.004 : 0.03, presence: "observed", kind: tSec === 1 ? "instance" : "face", truncated: tSec === 0 });
    p4.observations.push({ tSec, box: [0.15, 0.2, 0.45, 0.85], faceBox: tSec >= 6.875 ? [0.2, 0.2, 0.35, 0.35] : null, embedding: tSec >= 6.875 ? brown : null, clothing: [], mask: "", faceArea: tSec >= 6.875 ? 0.02 : 0, presence: "observed", kind: tSec >= 6.875 ? "face" : "instance" });
  }
  const frozen = map();
  frozen.analysis = { version: 1, durationSec: 7, sampleFps: 8, modelHash: "fixture", persons: [p1, p4] };
  frozen.characters = [
    { key: "brown", name: "Character 1", references: [], embeddings: [brown, brown, brown] },
    { key: "beige", name: "Character 2", references: [], embeddings: [beige, beige, beige] },
  ];
  frozen.bindings = [{ personId: "P1", characterKey: "beige" }, { personId: "P4", characterKey: "brown" }];
  frozen.margin = 0.08;
  return frozen;
}

function unit(x: number, y: number): [number, number, number] {
  const z = Math.sqrt(Math.max(0, 1 - x * x - y * y));
  return [x, y, z];
}

it("does not treat a source face gap plus one output face as a clone", () => {
  const frozen = patioMap();
  const beige = [0, 1, 0];
  const output = analysis([person("P8", beige, 1)], 7);
  output.sampleFps = 8;
  output.durationSec = 7;
  output.persons[0]!.observations = [
    { tSec: 0.75, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03 },
    { tSec: 1, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03 },
    { tSec: 1.5, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03 },
  ];
  frozen.analysis.persons[0]!.observations = [
    { tSec: 0.75, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03 },
    { tSec: 1.5, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03 },
  ];
  const checked = checkRecastPieceIdentities(frozen, { index: 0, startSec: 0, endSec: 7, durationSec: 7, callSec: 7, overlapSec: 0, shotCut: false }, output);
  expect(checked.decision?.status).not.toBe("duplicate");
});

it("does not let three weak frames veto 45 supporting matches, and keeps a persistent swap rejected", () => {
  const frozen = patioMap();
  const times = Array.from({ length: 48 }, (_, i) => i * 0.125);
  const beige = [0, 1, 0];
  const brown = [1, 0, 0];
  const weakAt = new Set([0, 0.125, 3.625]);
  const weakVec = new Map([[0, unit(-0.019, 0.242)], [0.125, unit(0.088, 0.346)], [3.625, unit(0.145, 0.33)]]);
  const output = analysis([person("P8", beige, 1), person("P9", brown, 1)], 7);
  output.sampleFps = 8;
  output.persons[0]!.observations = times.map((tSec) => ({ tSec, box: [0.7, 0.1, 0.95, 0.9], faceBox: tSec === 0 ? [0.93, 0, 1, 0.18] : [0.75, 0.1, 0.9, 0.3], embedding: weakAt.has(tSec) ? weakVec.get(tSec)! : beige, clothing: [], mask: "", faceArea: tSec === 0 ? 0.004 : 0.03, truncated: tSec === 0 || tSec === 0.125 || tSec === 3.625 }));
  output.persons[1]!.observations = times.map((tSec) => ({ tSec, box: [0.15, 0.2, 0.45, 0.85], faceBox: [0.2, 0.2, 0.35, 0.35], embedding: brown, clothing: [], mask: "", faceArea: 0.02 }));
  const own = checkRecastPieceIdentities(frozen, { index: 0, startSec: 0, endSec: 7, durationSec: 7, callSec: 7, overlapSec: 0, shotCut: false }, output);
  expect(own.decision?.status).toBe("pass");
  expect(own.decision?.samples.filter((row) => row.result === "excluded").length).toBeGreaterThanOrEqual(3);
  const swapped = analysis([person("P8", brown, 1), person("P9", beige, 1)], 7);
  swapped.sampleFps = 8;
  swapped.persons[0]!.observations = times.map((tSec) => ({ tSec, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: tSec === 0 ? unit(0.511, 0.303) : brown, clothing: [], mask: "", faceArea: 0.03 }));
  swapped.persons[1]!.observations = times.map((tSec) => ({ tSec, box: [0.15, 0.2, 0.45, 0.85], faceBox: [0.2, 0.2, 0.35, 0.35], embedding: beige, clothing: [], mask: "", faceArea: 0.02 }));
  const bad = checkRecastPieceIdentities(frozen, { index: 0, startSec: 0, endSec: 7, durationSec: 7, callSec: 7, overlapSec: 0, shotCut: false }, swapped);
  expect(bad.decision?.status).toBe("mismatch");
  expect(bad.decision!.samples[0]!.other).toBeGreaterThan(bad.decision!.samples[0]!.own);
  expect(own.decision?.status).not.toBe("mismatch");
});

it("pairs output faces to the closest-time source box when a subject moves", () => {
  const frozen = patioMap();
  const beige = [0, 1, 0];
  const brown = [1, 0, 0];
  frozen.analysis.persons[0]!.observations = [
    { tSec: 6.75, box: [0.7, 0.1, 0.9, 0.8], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03, presence: "observed", kind: "face" },
    { tSec: 6.875, box: [0.1, 0.1, 0.3, 0.8], faceBox: [0.15, 0.1, 0.3, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03, presence: "observed", kind: "face" },
  ];
  frozen.analysis.persons[1]!.observations = [
    { tSec: 6.75, box: [0.15, 0.2, 0.45, 0.85], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0, presence: "observed", kind: "instance" },
    { tSec: 6.875, box: [0.7, 0.1, 0.9, 0.8], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: brown, clothing: [], mask: "", faceArea: 0.03, presence: "observed", kind: "face" },
  ];
  const output = analysis([person("P8", beige, 1), person("P9", brown, 1)], 1);
  output.sampleFps = 8;
  output.persons[0]!.observations = [{ tSec: 1.025, box: [0.1, 0.1, 0.3, 0.8], faceBox: [0.15, 0.1, 0.3, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03 }];
  output.persons[1]!.observations = [{ tSec: 1.025, box: [0.7, 0.1, 0.9, 0.8], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: brown, clothing: [], mask: "", faceArea: 0.03 }];
  const checked = checkRecastPieceIdentities(frozen, { index: 1, startSec: 5.85, endSec: 13.592, durationSec: 7.742, callSec: 8, overlapSec: 0.5, shotCut: false }, output);
  expect(checked.decision?.status).not.toBe("duplicate");
});

it("does not treat an identity pass as a full-appearance verdict", () => {
  const frozen = patioMap();
  const beige = [0, 1, 0];
  const brown = [1, 0, 0];
  const times = Array.from({ length: 48 }, (_, i) => i * 0.125);
  const output = analysis([person("P8", beige, 1), person("P9", brown, 1)], 7);
  output.sampleFps = 8;
  output.persons[0]!.observations = times.map((tSec) => ({ tSec, box: [0.7, 0.1, 0.95, 0.9], faceBox: [0.75, 0.1, 0.9, 0.3], embedding: beige, clothing: [], mask: "", faceArea: 0.03 }));
  output.persons[1]!.observations = times.map((tSec) => ({ tSec, box: [0.15, 0.2, 0.45, 0.85], faceBox: [0.2, 0.2, 0.35, 0.35], embedding: brown, clothing: [], mask: "", faceArea: 0.02 }));
  const checked = checkRecastPieceIdentities(frozen, { index: 0, startSec: 0, endSec: 7, durationSec: 7, callSec: 7, overlapSec: 0, shotCut: false }, output);
  expect(checked.decision?.status).toBe("pass");
  expect(checked.decision?.reason).toBe("pass");
});

function occupied(track: PersonTrack, seconds: number, fps: number): PersonTrack {
  const step = 1 / fps;
  const observations = [];
  for (let tSec = 0; tSec < seconds; tSec += step) {
    const template = track.observations[0]!;
    const kind: "face" | "instance" = template.embedding ? "face" : "instance";
    observations.push({ ...template, tSec, presence: "observed" as const, kind });
  }
  return { ...track, observations };
}

it("does not pass a faceless bound subject with empty output occupancy", () => {
  const frozen = map();
  frozen.characters[1]!.embeddings = [];
  frozen.analysis.persons[0] = occupied(frozen.analysis.persons[0]!, 10, 1);
  frozen.analysis.persons[1] = occupied({ ...frozen.analysis.persons[1]!, embeddings: [], observations: frozen.analysis.persons[1]!.observations.map((row) => ({ ...row, embedding: null })) }, 10, 1);
  const empty = analysis([], 10);
  const checked = checkRecastPieceIdentities(frozen, piece(0), empty);
  expect(checked.decision?.status).toBe("uncertain");
  expect(checked.decision?.reason).toMatch(/occupancy/);
  expect(checked.seen).toEqual([]);
});

it("does not pass a synthetic full-frame subject with empty output", () => {
  const frozen = map();
  frozen.analysis.persons = [syntheticSubject(10, 1)];
  frozen.characters = [{ ...frozen.characters[0]!, embeddings: [] }];
  frozen.bindings = [{ personId: "P1", characterKey: "0" }];
  const checked = checkRecastPieceIdentities(frozen, piece(0), analysis([], 10));
  expect(checked.decision?.status).toBe("uncertain");
  expect(checked.decision?.reason).toMatch(/occupancy/);
  expect(checked.seen).toEqual([]);
});

function faceless(id: string, x: number, seconds: number): PersonTrack {
  const observations = Array.from({ length: seconds }, (_, tSec) => ({
    tSec,
    box: [x, 0.08, x + 0.2, 0.92] as [number, number, number, number],
    faceBox: null,
    embedding: null,
    clothing: [],
    mask: "",
    faceArea: 0,
    presence: "observed" as const,
    kind: "instance" as const,
  }));
  return { id, embeddings: [], visibleSec: seconds, firstClearX: x + 0.1, clearFaceArea: 0, observations };
}

it("does not reuse one output occupancy for two nearby faceless subjects", () => {
  const frozen = map();
  frozen.characters[0]!.embeddings = [];
  frozen.characters[1]!.embeddings = [];
  frozen.analysis.persons[0] = occupied(faceless("P1", 0.10, 10), 10, 1);
  frozen.analysis.persons[1] = occupied(faceless("P2", 0.35, 10), 10, 1);
  const checked = checkRecastPieceIdentities(frozen, piece(0), analysis([occupied(faceless("O1", 0.10, 10), 10, 1)], 10));
  expect(checked.decision?.status).toBe("uncertain");
  expect(checked.decision?.reason).toMatch(/occupancy/);
});

it("occupancy-checks two faceless subjects with distinct output instances", () => {
  const frozen = map();
  frozen.characters[0]!.embeddings = [];
  frozen.characters[1]!.embeddings = [];
  frozen.analysis.persons[0] = occupied(faceless("P1", 0.10, 10), 10, 1);
  frozen.analysis.persons[1] = occupied(faceless("P2", 0.35, 10), 10, 1);
  const checked = checkRecastPieceIdentities(frozen, piece(0), analysis([occupied(faceless("O1", 0.10, 10), 10, 1), occupied(faceless("O2", 0.35, 10), 10, 1)], 10));
  expect(checked.decision?.status).toBe("pass");
  expect(checked.seen).toEqual(["P1", "P2"]);
});

it("does not certify a long present window from three opening faces", () => {
  const frozen = map();
  frozen.analysis.sampleFps = 8;
  frozen.analysis.persons[0] = occupied(frozen.analysis.persons[0]!, 10, 8);
  frozen.analysis.persons[1] = occupied(frozen.analysis.persons[1]!, 10, 8);
  const output = analysis([person("P1", [1, 0], 1), person("P2", [0, 1], 1)], 10);
  output.sampleFps = 8;
  output.persons[0]!.observations = [0, 0.125, 0.25].map((tSec) => ({ tSec, box: [0.1, 0, 0.3, 1] as [number, number, number, number], faceBox: [0.1, 0, 0.2, 0.1] as [number, number, number, number], embedding: [1, 0], clothing: [], mask: "", faceArea: 0.01 }));
  output.persons[1]!.observations = [0, 0.125, 0.25].map((tSec) => ({ tSec, box: [0.7, 0, 0.9, 1] as [number, number, number, number], faceBox: [0.7, 0, 0.8, 0.1] as [number, number, number, number], embedding: [0, 1], clothing: [], mask: "", faceArea: 0.01 }));
  const checked = checkRecastPieceIdentities(frozen, piece(0), output);
  expect(checked.decision?.status).toBe("uncertain");
  expect(checked.decision?.reason).toMatch(/occupancy|insufficient/);
});

it("does not require an explicitly off-screen bound subject", () => {
  const frozen = map();
  frozen.analysis.persons[1]!.observations = frozen.analysis.persons[1]!.observations.map((row) => ({ ...row, presence: "absent" as const, kind: "instance" as const, embedding: null, box: [0, 0, 0, 0] as [number, number, number, number] }));
  frozen.analysis.persons[0] = occupied(frozen.analysis.persons[0]!, 10, 1);
  const output = analysis([person("P1", [1, 0], 10)], 10);
  const checked = checkRecastPieceIdentities(frozen, piece(0), output);
  expect(checked.decision?.status).toBe("pass");
  expect(checked.seen).toEqual(["P1"]);
});

it("ignores an isolated weak competing face and rejects persistent and brief swaps", () => {
  const frozen = map();
  frozen.analysis.sampleFps = 8;
  frozen.analysis.persons[0] = occupied(frozen.analysis.persons[0]!, 10, 8);
  frozen.analysis.persons[1] = occupied(frozen.analysis.persons[1]!, 10, 8);
  const times = Array.from({ length: 80 }, (_, i) => i * 0.125);
  const weak = analysis([person("P1", [1, 0], 1), person("P2", [0, 1], 1)], 10);
  weak.sampleFps = 8;
  weak.persons[0]!.observations = times.map((tSec) => ({
    tSec,
    box: [0.1, 0.08, 0.3, 0.92] as [number, number, number, number],
    faceBox: tSec === 5 ? [0, 0, 0.04, 0.04] as [number, number, number, number] : [0.12, 0.1, 0.24, 0.28] as [number, number, number, number],
    embedding: tSec === 5 ? [0, 1] : [1, 0],
    clothing: [],
    mask: "",
    faceArea: tSec === 5 ? 0.001 : 0.02,
    truncated: tSec === 5,
  }));
  weak.persons[1]!.observations = times.map((tSec) => ({ tSec, box: [0.7, 0.08, 0.9, 0.92] as [number, number, number, number], faceBox: [0.72, 0.1, 0.84, 0.28] as [number, number, number, number], embedding: [0, 1], clothing: [], mask: "", faceArea: 0.02 }));
  expect(checkRecastPieceIdentities(frozen, piece(0), weak).decision?.status).toBe("pass");
  const isolated = analysis([person("P1", [1, 0], 1), person("P2", [0, 1], 1)], 10);
  isolated.sampleFps = 8;
  isolated.persons[0]!.observations = times.map((tSec) => ({ tSec, box: [0.1, 0.08, 0.3, 0.92] as [number, number, number, number], faceBox: [0.12, 0.1, 0.24, 0.28] as [number, number, number, number], embedding: tSec === 5 ? [0, 1] : [1, 0], clothing: [], mask: "", faceArea: 0.02 }));
  isolated.persons[1]!.observations = weak.persons[1]!.observations;
  expect(checkRecastPieceIdentities(frozen, piece(0), isolated).decision?.status).toBe("uncertain");
  const repeated = analysis([person("P1", [1, 0], 1), person("P2", [0, 1], 1)], 10);
  repeated.sampleFps = 8;
  repeated.persons[0]!.observations = times.map((tSec) => ({ tSec, box: [0.1, 0.08, 0.3, 0.92] as [number, number, number, number], faceBox: [0.12, 0.1, 0.24, 0.28] as [number, number, number, number], embedding: tSec === 2 || tSec === 5 ? [0, 1] : [1, 0], clothing: [], mask: "", faceArea: 0.02 }));
  repeated.persons[1]!.observations = weak.persons[1]!.observations;
  expect(checkRecastPieceIdentities(frozen, piece(0), repeated).decision?.status).toBe("mismatch");
  const switched = analysis([person("P1", [1, 0], 1), person("P2", [0, 1], 1)], 10);
  switched.sampleFps = 8;
  const burst = new Set([3, 3.125, 3.25, 3.375]);
  switched.persons[0]!.observations = times.map((tSec) => ({ tSec, box: [0.1, 0.08, 0.3, 0.92] as [number, number, number, number], faceBox: [0.12, 0.1, 0.24, 0.28] as [number, number, number, number], embedding: burst.has(tSec) ? [0, 1] : [1, 0], clothing: [], mask: "", faceArea: 0.02 }));
  switched.persons[1]!.observations = weak.persons[1]!.observations;
  expect(checkRecastPieceIdentities(frozen, piece(0), switched).decision?.status).toBe("mismatch");
});

it("keeps two close real people separate and rejects a later clone after an early stack", () => {
  const frozen = map();
  frozen.bindings[1]!.characterKey = null;
  const stacked = analysis([person("P1", [1, 0], 10), person("P3", [1, 0], 10)], 10);
  stacked.persons[1]!.observations = stacked.persons[1]!.observations.map((row) => ({ ...row, box: [0.12, 0, 0.32, 1] as [number, number, number, number] }));
  expect(checkRecastPieceIdentities(frozen, piece(0), stacked).decision?.status).not.toBe("duplicate");
  const later = analysis([person("P1", [1, 0], 10), person("P3", [1, 0], 10)], 10);
  later.persons[1]!.observations = later.persons[1]!.observations.map((row, i) => ({ ...row, tSec: i === 0 ? 0 : 5, box: i === 0 ? [0.12, 0, 0.32, 1] : [0.7, 0, 0.95, 1] }));
  expect(checkRecastPieceIdentities(frozen, piece(0), later).decision?.status).toBe("duplicate");
  const close = analysis([person("P1", [1, 0], 10), person("P2", [0, 1], 10)], 10);
  close.persons[1]!.observations = close.persons[1]!.observations.map((row) => ({ ...row, box: [0.28, 0, 0.48, 1], embedding: [0, 0, 1] }));
  expect(checkRecastPieceIdentities(frozen, piece(0), close).decision?.status).not.toBe("duplicate");
});



function closeSubjectPair(hasFaces: boolean): { frozen: IdentityMap; output: PersonAnalysis } {
  const frozen = map();
  frozen.analysis.sampleFps = 8;
  frozen.analysis.durationSec = 10;
  frozen.analysis.persons = [0.10, 0.30].map((x, index) => {
    const embedding = index === 0 ? [1, 0] : [0, 1];
    const box: [number, number, number, number] = [x, 0.20, x + 0.10, 0.40];
    return {
      id: `P${index + 1}`, embeddings: hasFaces ? [embedding] : [], visibleSec: 10,
      firstClearX: x + 0.05, clearFaceArea: hasFaces ? 0.02 : 0,
      observations: Array.from({ length: 80 }, (_, frame) => ({
        tSec: frame / 8, box, faceBox: hasFaces ? box : null,
        embedding: hasFaces ? embedding : null, faceArea: hasFaces ? 0.02 : 0,
        truncated: false, clothing: [], mask: "", presence: "observed" as const,
        kind: hasFaces ? "face" as const : "instance" as const,
      })),
    };
  });
  if (!hasFaces) for (const character of frozen.characters) character.embeddings = [];
  return { frozen, output: structuredClone(frozen.analysis) };
}

it.each([true, false])("Recast accepts distinct close subjects with complete output coverage, faces=%s", (hasFaces) => {
  const { frozen, output } = closeSubjectPair(hasFaces);
  const checked = checkRecastPieceIdentities(frozen, piece(0), output);
  expect(checked.seen).toEqual(["P1", "P2"]);
  expect(checked.decision?.status).toBe("pass");
});

it.each([false, true])("Recast does not fill a missing nearby subject with a single instance or its stacked fragment, stack=%s", (stacked) => {
  const { frozen, output } = closeSubjectPair(false);
  output.persons = output.persons.slice(0, 1);
  if (stacked) output.persons.push({
    ...output.persons[0]!, id: "fragment",
    observations: output.persons[0]!.observations.map((row) => ({ ...row, box: [0.102, 0.20, 0.202, 0.40] })),
  });
  const checked = checkRecastPieceIdentities(frozen, piece(0), output);
  expect(checked.decision?.status).toBe("uncertain");
  expect(checked.decision?.reason).toBe("occupancy:P2");
});

it("Recast retains two independently matched faces even when their boxes overlap", () => {
  const { frozen, output } = closeSubjectPair(true);
  for (const track of [frozen.analysis.persons[1]!, output.persons[1]!]) {
    for (const row of track.observations) {
      row.box = [0.104, 0.20, 0.204, 0.40];
      row.faceBox = row.box;
    }
  }
  const checked = checkRecastPieceIdentities(frozen, piece(0), output);
  expect(checked.decision?.status).toBe("pass");
  expect(checked.seen).toEqual(["P1", "P2"]);
});
