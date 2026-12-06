import { IDENTITY_MARGIN, PERSON_MATCH_FLOOR, type Box, type PersonObservation, type PersonTrack } from "./tracks.js";
import type { IdentityMap } from "./map.js";
import type { VideoPiece } from "./pieces.js";

/** Source occupancy/tracking semantics. Separate from the weight-file hash. */
export const PERSON_TRACKING_REVISION = "presence-2";
/** Recast output identity/occupancy checker. Bump when decision policy changes. */
export const RECAST_CHECK_VERSION = 7;
/** Independent occupancy or identity hits required on a long present window. */
export const EVIDENCE_MIN_HITS = 3;
/** Seconds between independent occupancy or identity hits. */
export const EVIDENCE_MIN_GAP_SEC = 0.5;
/** Independent hits must span this fraction of the expected-present window. */
export const EVIDENCE_MIN_SPAN_RATIO = 0.4;
/** Clear competing-face hits required to prove a persistent swap. */
export const CONTRADICTION_MIN_HITS = 2;
/** Seconds between independent clear competing-face hits. */
export const CONTRADICTION_MIN_GAP_SEC = 0.5;
/** Consecutive clear competing run that counts as a brief identity switch. */
export const SWITCH_MIN_RUN_SEC = 0.375;
export const FACE_EDGE = 0.02;
export const WEAK_FACE_AREA = 0.008;
export const PRESENCE_MATCH_DIST = 0.25;
export const INSTANCE_AREA_MAX = 0.9;

export type PresenceState = "present" | "absent" | "unknown";
export type PresenceKind = "face" | "body" | "instance" | "predicted";
export type RecastIdentityStatus = "pass" | "uncertain" | "mismatch" | "duplicate";

export type RecastBoundSubject = {
  nativeIndex: number;
  characterKey: string;
  name: string;
  personId: string;
};

export type RecastIdentitySample = {
  time: number;
  sourceId: string;
  outputTrack?: string;
  own: number;
  other: number;
  truncated: boolean | null;
  faceArea: number;
  quality: "clear" | "weak" | "missing";
  counted: boolean;
  result: "pass" | "fail" | "excluded" | "unscored";
};

export type RecastIdentityDecision = {
  status: RecastIdentityStatus;
  message: string;
  hint: string;
  samples: RecastIdentitySample[];
  checkerVersion: number;
  reason: string;
};

export type WindowPresence = {
  state: PresenceState;
  box: Box | null;
  kind: PresenceKind | "none";
};

export function boxCenterX(box: Box): number {
  return (box[0] + box[2]) / 2;
}

export function boxArea(box: Box): number {
  return Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
}

export function boxTruncated(box: Box, edge = FACE_EDGE): boolean {
  return box[0] <= edge || box[1] <= edge || box[2] >= 1 - edge || box[3] >= 1 - edge;
}

export function isFullFrameBox(box: Box): boolean {
  return boxArea(box) >= INSTANCE_AREA_MAX && box[0] <= 0.02 && box[1] <= 0.02 && box[2] >= 0.98 && box[3] >= 0.98;
}

export function observationKind(row: PersonObservation): PresenceKind {
  if (row.kind === "body" || row.kind === "instance" || row.kind === "predicted" || row.kind === "face") return row.kind;
  return row.embedding ? "face" : "body";
}

export function observationState(row: PersonObservation): Exclude<PresenceState, "unknown"> | "predicted" {
  if (row.presence === "absent") return "absent";
  if (row.presence === "predicted") return "predicted";
  return "present";
}

/** Legacy face rows are observed at their timestamps. Missing occupancy metadata is not an exit. */
export function hasOccupancyMetadata(person: PersonTrack): boolean {
  return person.observations.some((row) => row.presence !== undefined || row.kind === "body" || row.kind === "instance" || row.kind === "predicted");
}

export function closestObservation(rows: readonly PersonObservation[], time: number): PersonObservation | undefined {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (rows[middle]!.tSec < time) low = middle + 1;
    else high = middle;
  }
  return [rows[low], rows[low - 1]]
    .filter((row): row is PersonObservation => Boolean(row))
    .sort((a, b) => Math.abs(a.tSec - time) - Math.abs(b.tSec - time))[0];
}

export function subjectPresenceAt(person: PersonTrack, time: number, sampleFps: number): WindowPresence {
  const step = 1 / Math.max(sampleFps, 1);
  const tolerance = 1.5 * step;
  const occupancy = hasOccupancyMetadata(person);
  const nearby = person.observations.filter((row) => Math.abs(row.tSec - time) <= tolerance);
  const absent = nearby.find((row) => row.presence === "absent");
  const observed = nearby
    .filter((row) => row.presence !== "absent" && row.presence !== "predicted")
    .sort((a, b) => Math.abs(a.tSec - time) - Math.abs(b.tSec - time) || boxArea(b.box) - boxArea(a.box))[0];
  if (observed) {
    return { state: "present", box: observed.box, kind: observationKind(observed) };
  }
  const predicted = nearby.find((row) => row.presence === "predicted");
  if (predicted) return { state: "present", box: predicted.box, kind: "predicted" };
  if (absent && !observed) return { state: "absent", box: null, kind: "none" };
  if (!occupancy) {
    const face = closestObservation(
      person.observations.filter((row) => row.embedding || row.faceBox),
      time,
    );
    if (face && Math.abs(face.tSec - time) <= tolerance) {
      return { state: "present", box: face.box, kind: "face" };
    }
    return { state: "unknown", box: null, kind: "none" };
  }
  return { state: "unknown", box: null, kind: "none" };
}

export function windowPresence(person: PersonTrack, startSec: number, endSec: number, sampleFps: number): WindowPresence {
  const step = 1 / Math.max(sampleFps, 1);
  let present = 0;
  let absent = 0;
  let unknown = 0;
  let best: PersonObservation | undefined;
  for (let time = startSec; time < endSec - 1e-9; time += step) {
    const row = subjectPresenceAt(person, time, sampleFps);
    if (row.state === "present") {
      present += 1;
      const at = closestObservation(person.observations.filter((item) => item.presence !== "absent"), time);
      if (at && !best) best = at;
    } else if (row.state === "absent") absent += 1;
    else unknown += 1;
  }
  if (present > 0) {
    return { state: "present", box: best?.box ?? null, kind: best ? observationKind(best) : "face" };
  }
  if (absent > 0 && unknown === 0) return { state: "absent", box: null, kind: "none" };
  return { state: "unknown", box: null, kind: "none" };
}

/** Bind left/right from one co-visible frame. Positions from unrelated times are not one layout. */
export function coVisiblePlaces(persons: PersonTrack[]): Map<string, number> {
  const times = [...new Set(persons.flatMap((person) => person.observations.filter((row) => row.presence !== "absent").map((row) => row.tSec)))].sort((a, b) => a - b);
  let best: { count: number; tSec: number; xs: Map<string, number> } | null = null;
  for (const tSec of times) {
    const xs = new Map<string, number>();
    for (const person of persons) {
      const row = person.observations
        .filter((item) => item.tSec === tSec && item.presence !== "absent" && !isFullFrameBox(item.box))
        .sort((a, b) => boxArea(b.box) - boxArea(a.box))[0];
      if (row) xs.set(person.id, boxCenterX(row.box));
    }
    if (xs.size < 2) continue;
    const boxes = persons.flatMap((person) => person.observations
      .filter((row) => row.tSec === tSec && row.presence !== "absent" && !isFullFrameBox(row.box))
      .slice(0, 1).map((row) => row.faceBox ?? row.box));
    const stacked = boxes.some((a, i) => boxes.slice(i + 1).some((b) => {
      const overlap = Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0]))
        * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
      const union = boxArea(a) + boxArea(b) - overlap;
      return union > 0 && overlap / union >= 0.5;
    }));
    // Two tracks on one face do not establish a simultaneous left/right layout.
    if (stacked) continue;
    if (!best || xs.size > best.count || (xs.size === best.count && tSec < best.tSec)) {
      best = { count: xs.size, tSec, xs };
    }
  }
  if (best) return best.xs;
  return new Map(persons.map((person) => [person.id, person.firstClearX]));
}

export function recastBoundCast(map: IdentityMap): RecastBoundSubject[] {
  const bound: RecastBoundSubject[] = [];
  for (const character of map.characters) {
    const binding = map.bindings.find((row) => row.characterKey === character.key);
    if (!binding) continue;
    bound.push({
      nativeIndex: bound.length + 1,
      characterKey: character.key,
      name: character.name,
      personId: binding.personId,
    });
  }
  return bound;
}

export function isWeakFaceObservation(row: PersonObservation): boolean {
  const truncated = row.truncated ?? (row.faceBox ? boxTruncated(row.faceBox) : boxTruncated(row.box));
  const area = row.faceArea || (row.faceBox ? boxArea(row.faceBox) : 0);
  return truncated || area > 0 && area < WEAK_FACE_AREA;
}

export function identitySampleQuality(row: PersonObservation): RecastIdentitySample["quality"] {
  if (!row.embedding) return "missing";
  return isWeakFaceObservation(row) ? "weak" : "clear";
}

/** Keep times at least `minGap` apart, earliest first. */
export function independentTimes(times: readonly number[], minGap: number): number[] {
  const out: number[] = [];
  for (const time of [...times].sort((a, b) => a - b)) {
    if (!out.length || time - out[out.length - 1]! >= minGap - 1e-9) out.push(time);
  }
  return out;
}

/** Long windows need three spaced hits whose span covers 40% of the expected duration. */
export function evidenceCoverage(times: readonly number[], expectedDurationSec: number): boolean {
  const independent = independentTimes(times, EVIDENCE_MIN_GAP_SEC);
  if (independent.length < EVIDENCE_MIN_HITS) return false;
  const span = independent[independent.length - 1]! - independent[0]!;
  const need = Math.max(EVIDENCE_MIN_GAP_SEC * (EVIDENCE_MIN_HITS - 1), Math.max(0, expectedDurationSec) * EVIDENCE_MIN_SPAN_RATIO);
  return span + 1e-9 >= need;
}

/** Persistent swap: two independent clear contradictions, or a contiguous clear run. */
export function persistentContradiction(failTimes: readonly number[]): boolean {
  if (independentTimes(failTimes, CONTRADICTION_MIN_GAP_SEC).length >= CONTRADICTION_MIN_HITS) return true;
  const sorted = [...failTimes].sort((a, b) => a - b);
  if (sorted.length < 2) return false;
  let runStart = sorted[0]!;
  let prev = sorted[0]!;
  for (const time of sorted.slice(1)) {
    if (time - prev <= CONTRADICTION_MIN_GAP_SEC + 1e-9) {
      if (time - runStart >= SWITCH_MIN_RUN_SEC - 1e-9) return true;
    } else {
      runStart = time;
    }
    prev = time;
  }
  return false;
}

export function occupancyHint(presence: WindowPresence): { occupancy: PresenceState; box: Box | null } {
  return { occupancy: presence.state, box: presence.box };
}

export function piecePresence(map: IdentityMap, personId: string, piece: VideoPiece): WindowPresence {
  const person = map.analysis.persons.find((row) => row.id === personId);
  if (!person) return { state: "unknown", box: null, kind: "none" };
  return windowPresence(person, piece.startSec, piece.endSec, map.analysis.sampleFps);
}

export { PERSON_MATCH_FLOOR, IDENTITY_MARGIN };
