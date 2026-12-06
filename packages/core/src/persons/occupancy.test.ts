import { expect, it } from "vitest";
import { recastSlicePlace } from "../jobs/recast-prompt.js";
import { associateOccupancy, mergeOccupancy } from "./occupancy.js";
import { windowPresence } from "./presence.js";
import type { PersonTrack } from "./tracks.js";

function person(id: string, firstFace: number): PersonTrack {
  const observations = [];
  for (let tSec = firstFace; tSec < 8; tSec += 0.125) {
    observations.push({
      tSec,
      box: id === "P1" ? [0.7, 0.1, 0.95, 0.9] as [number, number, number, number] : [0.15, 0.2, 0.45, 0.85] as [number, number, number, number],
      faceBox: id === "P1" ? [0.75, 0.1, 0.9, 0.3] as [number, number, number, number] : [0.2, 0.2, 0.35, 0.35] as [number, number, number, number],
      embedding: id === "P1" ? [0, 1] : [1, 0],
      clothing: [],
      mask: "",
      faceArea: 0.03,
      presence: "observed" as const,
      kind: "face" as const,
    });
  }
  return { id, embeddings: [[1, 0]], visibleSec: 8 - firstFace, firstClearX: id === "P1" ? 0.8 : 0.2, clearFaceArea: 0.03, observations };
}

it("keeps both opening bodies on the face tracks before the second face appears", () => {
  const p1 = person("P1", 0.125);
  const p4 = person("P4", 6.875);
  const frames = [];
  for (let tSec = 0; tSec < 7; tSec += 0.125) {
    frames.push({
      tSec,
      boxes: [
        [0.7, 0.1, 0.95, 0.9] as [number, number, number, number],
        [0.15, 0.2, 0.45, 0.85] as [number, number, number, number],
      ],
    });
  }
  const occupancy = associateOccupancy([p1, p4], frames, { sampleFps: 8, durationSec: 7, sourceHash: "fixture" });
  const merged = mergeOccupancy([p1, p4], occupancy);
  expect(windowPresence(merged[1]!, 0, 6.35, 8).state).toBe("present");
  expect(windowPresence(merged[0]!, 0, 6.35, 8).state).toBe("present");
  expect(merged[1]!.observations.some((row) => row.tSec < 6.875 && row.kind === "instance")).toBe(true);
});

it("does not treat a full-frame blob as a second subject", () => {
  const p1 = person("P1", 0);
  const occupancy = associateOccupancy([p1], [{ tSec: 0, boxes: [[0, 0, 1, 1]] }, { tSec: 0.125, boxes: [[0, 0, 1, 1]] }], { sampleFps: 8, durationSec: 1, sourceHash: "fixture" });
  expect(occupancy.samples.filter((row) => row.presence !== "absent")).toEqual([]);
});

it("does not treat a missing instance blob as a confirmed exit", () => {
  const p4 = person("P4", 6.875);
  const frames = [];
  for (let tSec = 0; tSec < 7; tSec += 0.125) {
    frames.push({ tSec, boxes: [[0.7, 0.1, 0.95, 0.9] as [number, number, number, number]] });
  }
  const occupancy = associateOccupancy([p4], frames, { sampleFps: 8, durationSec: 7, sourceHash: "fixture" });
  const merged = mergeOccupancy([p4], occupancy);
  expect(windowPresence(merged[0]!, 0, 6.35, 8).state).toBe("unknown");
  expect(occupancy.samples.filter((row) => row.tSec < 6.875 && row.presence === "absent")).toEqual([]);
});

function body(id: string, times: number[], box: [number, number, number, number]): PersonTrack {
  return {
    id,
    embeddings: [[1, 0]],
    visibleSec: times.length / 8,
    firstClearX: (box[0] + box[2]) / 2,
    clearFaceArea: 0.03,
    observations: times.map((tSec) => ({
      tSec,
      box,
      faceBox: [box[0], box[1], box[0] + 0.1, box[1] + 0.15] as [number, number, number, number],
      embedding: [1, 0],
      clothing: [],
      mask: "",
      faceArea: 0.03,
      presence: "observed" as const,
      kind: "face" as const,
    })),
  };
}

it("keeps a returning fragment on the same subject and leaves the dropout unknown", () => {
  const p1 = body("P1", [0, 4], [0.7, 0.1, 0.95, 0.9]);
  const frames = [];
  for (let tSec = 0; tSec < 5; tSec += 0.125) {
    const visible = tSec < 2 || tSec >= 3;
    frames.push({ tSec, boxes: visible ? [[0.7, 0.1, 0.95, 0.9] as [number, number, number, number]] : [] });
  }
  const occupancy = associateOccupancy([p1], frames, { sampleFps: 8, durationSec: 5, sourceHash: "fixture" });
  const merged = mergeOccupancy([p1], occupancy);
  expect(windowPresence(merged[0]!, 2.7, 2.8, 8).state).toBe("unknown");
  expect(occupancy.samples.find((row) => Math.abs(row.tSec - 2.75) < 0.02)?.presence).not.toBe("absent");
  expect(windowPresence(merged[0]!, 3.1, 4.9, 8).state).toBe("present");
  expect(recastSlicePlace(null, false, windowPresence(merged[0]!, 2.7, 2.8, 8).state)).toBe("presence unknown this window");
});

it("marks absence only when the last boxes leave the frame", () => {
  const p1 = body("P1", [0, 0.5, 1], [0.02, 0.2, 0.22, 0.9]);
  const frames = [];
  for (let tSec = 0; tSec < 3; tSec += 0.125) {
    const x = Math.max(0, 0.2 - tSec * 0.2);
    frames.push({
      tSec,
      boxes: tSec <= 1 ? [[x, 0.2, x + 0.2, 0.9] as [number, number, number, number]] : [],
    });
  }
  const occupancy = associateOccupancy([p1], frames, { sampleFps: 8, durationSec: 3, sourceHash: "fixture" });
  expect(occupancy.samples.some((row) => row.tSec > 1.5 && row.presence === "absent")).toBe(true);
  expect(recastSlicePlace(null, false, "absent")).toBe("off screen this window");
});

it("keeps a stationary edge-framed dropout unknown", () => {
  const p1 = body("P1", [0, 1, 2], [0.7, 0.1, 1, 1]);
  const frames = [];
  for (let tSec = 0; tSec < 4; tSec += 0.125) {
    frames.push({ tSec, boxes: tSec <= 2 ? [[0.7, 0.1, 1, 1] as [number, number, number, number]] : [] });
  }
  const occupancy = associateOccupancy([p1], frames, { sampleFps: 8, durationSec: 4, sourceHash: "fixture" });
  const merged = mergeOccupancy([p1], occupancy);
  expect(windowPresence(merged[0]!, 3, 3.1, 8).state).toBe("unknown");
  expect(occupancy.samples.find((row) => Math.abs(row.tSec - 3) < 0.02)?.presence).not.toBe("absent");
  expect(recastSlicePlace(null, false, windowPresence(merged[0]!, 3, 3.1, 8).state)).toBe("presence unknown this window");
});

it("does not treat a single clipped observation as an exit", () => {
  const p1 = body("P1", [0], [0, 0.2, 0.2, 0.9]);
  const occupancy = associateOccupancy([p1], [{ tSec: 0, boxes: [[0, 0.2, 0.2, 0.9]] }, { tSec: 0.125, boxes: [] }, { tSec: 0.25, boxes: [] }], { sampleFps: 8, durationSec: 0.5, sourceHash: "fixture" });
  expect(occupancy.samples.filter((row) => row.presence === "absent")).toEqual([]);
  expect(recastSlicePlace(null, false, windowPresence(mergeOccupancy([p1], occupancy)[0]!, 0.2, 0.4, 8).state)).toBe("presence unknown this window");
});

it("does not treat near-zero edge jitter as an exit", () => {
  const p1 = body("P1", [0, 0.125], [0.7, 0.1, 1, 1]);
  const frames = [
    { tSec: 0, boxes: [[0.7, 0.1, 1, 1] as [number, number, number, number]] },
    { tSec: 0.125, boxes: [[0.701, 0.1, 1, 1] as [number, number, number, number]] },
    { tSec: 0.25, boxes: [] as [number, number, number, number][] },
    { tSec: 0.375, boxes: [] as [number, number, number, number][] },
    { tSec: 0.5, boxes: [] as [number, number, number, number][] },
  ];
  const occupancy = associateOccupancy([p1], frames, { sampleFps: 8, durationSec: 0.6, sourceHash: "fixture" });
  expect(occupancy.samples.filter((row) => row.presence === "absent")).toEqual([]);
});

it("keeps an edge-framed subject unknown in the gap and present after it returns", () => {
  const p1 = body("P1", [0, 3], [0.7, 0.1, 1, 1]);
  const frames = [];
  for (let tSec = 0; tSec < 4; tSec += 0.125) {
    const visible = tSec < 1 || tSec >= 2.5;
    frames.push({ tSec, boxes: visible ? [[0.7, 0.1, 1, 1] as [number, number, number, number]] : [] });
  }
  const occupancy = associateOccupancy([p1], frames, { sampleFps: 8, durationSec: 4, sourceHash: "fixture" });
  const merged = mergeOccupancy([p1], occupancy);
  expect(windowPresence(merged[0]!, 1.5, 1.6, 8).state).toBe("unknown");
  expect(occupancy.samples.find((row) => Math.abs(row.tSec - 1.5) < 0.02)?.presence).not.toBe("absent");
  expect(windowPresence(merged[0]!, 2.7, 3.9, 8).state).toBe("present");
  expect(recastSlicePlace(null, false, windowPresence(merged[0]!, 1.5, 1.6, 8).state)).toBe("presence unknown this window");
});

it("does not treat a merged overlapping blob as an exit for the second subject", () => {
  const left = body("P1", [0, 1, 2, 3], [0.1, 0.1, 0.35, 0.9]);
  const right = body("P2", [0, 1, 2, 3], [0.4, 0.1, 0.65, 0.9]);
  const frames = [];
  for (let tSec = 0; tSec < 4; tSec += 0.125) {
    const boxes = tSec >= 1.5 && tSec < 2.5
      ? [[0.15, 0.1, 0.62, 0.9] as [number, number, number, number]]
      : [
        [0.1, 0.1, 0.35, 0.9] as [number, number, number, number],
        [0.4, 0.1, 0.65, 0.9] as [number, number, number, number],
      ];
    frames.push({ tSec, boxes });
  }
  const occupancy = associateOccupancy([left, right], frames, { sampleFps: 8, durationSec: 4, sourceHash: "fixture" });
  expect(occupancy.samples.filter((row) => row.tSec >= 1.5 && row.tSec < 2.5 && row.presence === "absent")).toEqual([]);
});

it("does not assign a mask track covering two observed faces to one subject", () => {
  const left = body("P1", [0, 1, 2], [0.1, 0.1, 0.3, 0.8]);
  const right = body("P2", [0, 1, 2], [0.6, 0.1, 0.8, 0.8]);
  const frames = Array.from({ length: 24 }, (_, i) => ({ tSec: i / 8, boxes: [[0.05, 0.05, 0.95, 0.95] as [number, number, number, number]] }));
  const occupancy = associateOccupancy([left, right], frames, { sampleFps: 8, durationSec: 3, sourceHash: "fixture" });
  expect(occupancy.samples).toEqual([]);
});
