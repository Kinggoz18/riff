import { boxArea, boxCenterX, boxTruncated, isFullFrameBox, PERSON_TRACKING_REVISION, type PresenceKind } from "./presence.js";
import type { Box, PersonObservation, PersonTrack, PresenceMark } from "./tracks.js";

export type OccupancySample = {
  tSec: number;
  personId: string;
  box: Box;
  kind: Extract<PresenceKind, "instance" | "predicted">;
  presence: PresenceMark;
};

export type OccupancyManifest = {
  version: 1;
  trackingRevision: string;
  sourceHash: string;
  sampleFps: number;
  durationSec: number;
  analysisHash?: string;
  maskHash?: string;
  samples: OccupancySample[];
};

export type OccupancyFrame = { tSec: number; boxes: Box[] };

export type BlobTrack = { observations: Array<{ tSec: number; box: Box }> };

function centerDist(a: Box, b: Box): number {
  return Math.hypot(boxCenterX(a) - boxCenterX(b), (a[1] + a[3]) / 2 - (b[1] + b[3]) / 2);
}

function overlapScore(a: Box, b: Box): number {
  const x = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]));
  const y = Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  const inter = x * y;
  const minArea = Math.min(boxArea(a), boxArea(b));
  return minArea > 0 ? inter / minArea : 0;
}

function usableBoxes(boxes: readonly Box[]): Box[] {
  return boxes.filter((box) => !isFullFrameBox(box) && boxArea(box) >= 0.02);
}

function fragmentRange(track: BlobTrack): { start: number; end: number } {
  return { start: track.observations[0]!.tSec, end: track.observations.at(-1)!.tSec };
}

function fragmentsOverlap(a: BlobTrack, b: BlobTrack, step: number): boolean {
  const left = fragmentRange(a);
  const right = fragmentRange(b);
  return left.start < right.end + step && right.start < left.end + step;
}

function motionCompatible(a: BlobTrack, b: BlobTrack): boolean {
  const [earlier, later] = a.observations[0]!.tSec <= b.observations[0]!.tSec ? [a, b] : [b, a];
  const last = earlier.observations.at(-1)!;
  const first = later.observations[0]!;
  const gap = first.tSec - last.tSec;
  if (gap < -1e-9) return false;
  return centerDist(last.box, first.box) < 0.4 + Math.max(0, gap) * 0.15;
}

const EXIT_MOVE = 0.01;

/** Last boxes leave the frame. Edge contact or a detector dropout is not an exit. */
export function occupancyExitEvidence(observations: BlobTrack["observations"]): boolean {
  const last = observations.at(-1);
  if (!last || observations.length < 2 || !boxTruncated(last.box, 0.04)) return false;
  const prev = observations.at(-2)!;
  const lastC = boxCenterX(last.box);
  const prevC = boxCenterX(prev.box);
  const lastY = (last.box[1] + last.box[3]) / 2;
  const prevY = (prev.box[1] + prev.box[3]) / 2;
  const towardLeft = last.box[0] <= 0.04 && lastC < prevC - EXIT_MOVE;
  const towardRight = last.box[2] >= 0.96 && lastC > prevC + EXIT_MOVE;
  const towardTop = last.box[1] <= 0.04 && lastY < prevY - EXIT_MOVE;
  const towardBottom = last.box[3] >= 0.96 && lastY > prevY + EXIT_MOVE;
  return towardLeft || towardRight || towardTop || towardBottom;
}

/** Motion-link mask/instance boxes. Full-frame blobs are ignored. */
export function trackInstanceBoxes(frames: OccupancyFrame[], sampleFps: number): BlobTrack[] {
  const step = 1 / Math.max(sampleFps, 1);
  const tracks: BlobTrack[] = [];
  for (const frame of [...frames].sort((a, b) => a.tSec - b.tSec)) {
    const boxes = usableBoxes(frame.boxes);
    const used = new Set<number>();
    const pairs = tracks.flatMap((track, trackIndex) => {
      const last = track.observations.at(-1);
      if (!last || frame.tSec - last.tSec > step * 2 + 1e-9) return [];
      return boxes.map((box, boxIndex) => ({ trackIndex, boxIndex, distance: centerDist(last.box, box) }));
    }).sort((a, b) => a.distance - b.distance);
    for (const pair of pairs) {
      if (pair.distance >= 0.25 || used.has(pair.boxIndex) || tracks[pair.trackIndex]!.observations.some((row) => row.tSec === frame.tSec)) continue;
      used.add(pair.boxIndex);
      tracks[pair.trackIndex]!.observations.push({ tSec: frame.tSec, box: boxes[pair.boxIndex]! });
    }
    boxes.forEach((box, index) => {
      if (used.has(index)) return;
      tracks.push({ observations: [{ tSec: frame.tSec, box }] });
    });
  }
  return tracks;
}

function personBoxAt(person: PersonTrack, tSec: number): Box | null {
  const row = person.observations.filter((item) => item.tSec === tSec && item.presence !== "absent").sort((a, b) => boxArea(b.box) - boxArea(a.box))[0];
  return row && !isFullFrameBox(row.box) ? row.box : null;
}

function fragmentScore(person: PersonTrack, track: BlobTrack): number {
  let score = 0;
  for (const row of track.observations) {
    const box = personBoxAt(person, row.tSec);
    if (box) score += overlapScore(box, row.box);
  }
  return score;
}

function assignFragments(persons: PersonTrack[], tracks: BlobTrack[], step: number): Map<string, BlobTrack[]> {
  const scores: Array<{ personId: string; track: number; score: number }> = [];
  for (const person of persons) {
    tracks.forEach((track, trackIndex) => {
      const score = fragmentScore(person, track);
      if (score > 0) scores.push({ personId: person.id, track: trackIndex, score });
    });
  }
  scores.sort((a, b) => b.score - a.score || a.personId.localeCompare(b.personId) || a.track - b.track);
  const usedTrack = new Set<number>();
  const assigned = new Map<string, BlobTrack[]>();
  for (const row of scores) {
    if (usedTrack.has(row.track)) continue;
    const track = tracks[row.track]!;
    const have = assigned.get(row.personId) ?? [];
    if (have.some((existing) => fragmentsOverlap(existing, track, step) || !motionCompatible(existing, track))) continue;
    usedTrack.add(row.track);
    assigned.set(row.personId, [...have, track]);
  }
  return assigned;
}

/** Bind instance tracks to existing subjects. Do not mint people or re-rank the frozen map. */
export function associateOccupancy(
  persons: PersonTrack[],
  frames: OccupancyFrame[],
  opts: { sampleFps: number; durationSec: number; sourceHash: string; analysisHash?: string; maskHash?: string },
): OccupancyManifest {
  // A connected mask containing two known faces is shared coverage, not an instance.
  // Keep its identity unknown rather than assigning the whole blob to one person.
  const tracks = trackInstanceBoxes(frames, opts.sampleFps).filter((track) =>
    !track.observations.some((row) => persons.filter((person) => {
      const face = person.observations.find((item) => item.tSec === row.tSec && item.embedding && item.presence !== "absent");
      return face && overlapScore(face.faceBox ?? face.box, row.box) >= 0.8;
    }).length > 1),
  );
  const step = 1 / Math.max(opts.sampleFps, 1);
  const assigned = assignFragments(persons, tracks, step);
  const covered = new Set(frames.map((frame) => frame.tSec));
  const samples: OccupancySample[] = [];
  for (const person of persons) {
    const fragments = assigned.get(person.id) ?? [];
    const observations = fragments.flatMap((track) => track.observations).sort((a, b) => a.tSec - b.tSec);
    const byTime = new Map(observations.map((row) => [row.tSec, row.box]));
    const last = observations.at(-1);
    const exit = occupancyExitEvidence(observations);
    const times = [...covered].sort((a, b) => a - b);
    for (const tSec of times) {
      const box = byTime.get(tSec);
      if (box) {
        samples.push({ tSec, personId: person.id, box, kind: "instance", presence: "observed" });
        continue;
      }
      const earlier = observations.filter((row) => row.tSec < tSec).at(-1);
      const later = observations.find((row) => row.tSec > tSec);
      if (earlier && later && later.tSec - earlier.tSec <= step * 3 + 1e-9) {
        const u = (tSec - earlier.tSec) / (later.tSec - earlier.tSec);
        const predicted: Box = [
          earlier.box[0] + (later.box[0] - earlier.box[0]) * u,
          earlier.box[1] + (later.box[1] - earlier.box[1]) * u,
          earlier.box[2] + (later.box[2] - earlier.box[2]) * u,
          earlier.box[3] + (later.box[3] - earlier.box[3]) * u,
        ];
        samples.push({ tSec, personId: person.id, box: predicted, kind: "predicted", presence: "predicted" });
        continue;
      }
      if (exit && last && !later && tSec - last.tSec > step * 3 + 1e-9) {
        samples.push({ tSec, personId: person.id, box: [0, 0, 0, 0], kind: "instance", presence: "absent" });
      }
    }
  }
  return {
    version: 1,
    trackingRevision: PERSON_TRACKING_REVISION,
    sourceHash: opts.sourceHash,
    sampleFps: opts.sampleFps,
    durationSec: opts.durationSec,
    analysisHash: opts.analysisHash,
    maskHash: opts.maskHash,
    samples,
  };
}

export function occupancyObservation(sample: OccupancySample): PersonObservation {
  return {
    tSec: sample.tSec,
    box: sample.box,
    faceBox: null,
    embedding: null,
    clothing: [],
    mask: "",
    faceArea: 0,
    presence: sample.presence,
    kind: sample.kind,
  };
}

/** Overlay occupancy onto frozen face tracks without rewriting face rows. */
export function mergeOccupancy(persons: PersonTrack[], occupancy: OccupancyManifest | null | undefined): PersonTrack[] {
  if (!occupancy?.samples.length) return persons;
  return persons.map((person) => {
    const extra = occupancy.samples.filter((sample) => sample.personId === person.id);
    if (!extra.length) return person;
    const have = new Set(person.observations.map((row) => `${row.tSec}:${row.kind ?? "face"}:${row.presence ?? "observed"}`));
    const observations = [...person.observations];
    for (const sample of extra) {
      const key = `${sample.tSec}:${sample.kind}:${sample.presence}`;
      if (have.has(key)) continue;
      if (sample.presence === "absent" && person.observations.some((row) => row.tSec === sample.tSec && row.presence !== "absent")) continue;
      if (sample.presence !== "absent" && person.observations.some((row) => row.tSec === sample.tSec && row.presence !== "absent")) continue;
      observations.push(occupancyObservation(sample));
      have.add(key);
    }
    observations.sort((a, b) => a.tSec - b.tSec || boxArea(b.box) - boxArea(a.box));
    return { ...person, observations };
  });
}
