import { invalidInput } from "../errors.js";
import {
  PERSON_MATCH_FLOOR,
  RECAST_CHECK_VERSION,
  evidenceCoverage,
  identitySampleQuality,
  isFullFrameBox,
  persistentContradiction,
  recastBoundCast,
  subjectPresenceAt,
  windowPresence,
  type RecastIdentityDecision,
  type RecastIdentitySample,
} from "./presence.js";
import { bankMatch, type Box, type PersonAnalysis, type PersonObservation } from "./tracks.js";
import type { IdentityMap } from "./map.js";
import type { VideoPiece } from "./pieces.js";
export type IdentityTail = { personId: string; box: Box; embedding: number[]; tSec: number };
export type IdentityCheck = {
  seen: string[];
  tails: IdentityTail[];
  originals: Array<{ personId: string; embeddings: number[][] }>;
  decision?: RecastIdentityDecision;
};
const center = (box: Box) => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
const distance = (a: Box, b: Box) => Math.hypot(center(a)[0]! - center(b)[0]!, center(a)[1]! - center(b)[1]!);
function closest(rows: PersonObservation[], time: number) {
  let low = 0, high = rows.length;
  while (low < high) { const middle = (low + high) >>> 1; if (rows[middle]!.tSec < time) low = middle + 1; else high = middle; }
  return [rows[low], rows[low - 1]].filter((row): row is PersonObservation => Boolean(row)).sort((a, b) => Math.abs(a.tSec - time) - Math.abs(b.tSec - time))[0];
}
/** Match geometry to the source before scoring faces; matching by target face alone hides swaps. */
export function checkPieceIdentities(map: IdentityMap, piece: VideoPiece, output: PersonAnalysis, previous?: IdentityCheck): IdentityCheck {
  const targets = map.sourceAssetId ? map.analysis.persons.map(person => {
    const binding = map.bindings.find(binding => binding.personId === person.id);
    return { personId: person.id, embeddings: map.characters.find(character => character.key === binding?.characterKey)?.embeddings ?? person.embeddings };
  }) : map.characters.map(character => ({ personId: map.bindings.find(binding => binding.characterKey === character.key)!.personId, embeddings: character.embeddings }));
  const originals = previous?.originals ?? (!map.sourceAssetId && !map.characters.length ? output.persons.map(person => ({ personId: person.id, embeddings: person.embeddings })) : []);
  if (!map.sourceAssetId && !targets.length) targets.push(...originals);
  const seen = new Set<string>(); const tails = new Map<string, IdentityTail>();
  const score = (personId: string, observation: PersonObservation) => {
    if (!observation.embedding) { const tail = tails.get(personId); if (tail) tails.set(personId, { ...tail, box: observation.box, tSec: observation.tSec }); return; }
    const own = targets.find(target => target.personId === personId);
    if (!own) throw invalidInput("A person in the output could not be matched.", "Reshoot this piece.");
    const match = bankMatch(own.embeddings, observation.embedding);
    const other = Math.max(-1, ...targets.filter(target => target.personId !== personId).map(target => bankMatch(target.embeddings, observation.embedding!)));
    if (!Number.isFinite(match) || match < PERSON_MATCH_FLOOR || match - other < map.margin) throw invalidInput(`${personId} crossed identities or could not be matched to their character.`, "Reshoot this piece.");
    seen.add(personId); tails.set(personId, { personId, box: observation.box, embedding: observation.embedding, tSec: observation.tSec });
  };
  const frames = new Map<number, PersonObservation[]>();
  for (const person of output.persons) for (const row of person.observations) if (row.tSec < piece.durationSec) {
    const rows = frames.get(row.tSec) ?? []; rows.push(row); frames.set(row.tSec, rows);
  }
  if (map.sourceAssetId) {
    // Empty output samples still have expected source people; a late disappearance must fail.
    for (let frame = 0; frame < Math.ceil(Math.min(output.durationSec, piece.durationSec) * output.sampleFps); frame++) {
      const time = frame / output.sampleFps;
      if (!frames.has(time)) frames.set(time, []);
    }
    for (const [time, observations] of [...frames].sort((a, b) => a[0] - b[0])) {
      const expected = map.analysis.persons.map(person => ({ personId: person.id, row: closest(person.observations, piece.startSec + time) })).filter((person): person is { personId: string; row: PersonObservation } => Boolean(person.row && Math.abs(person.row.tSec - piece.startSec - time) <= 1.5 / map.analysis.sampleFps));
      const pairs = expected.flatMap(person => observations.map((row, index) => ({ person, row, index, distance: distance(person.row.box, row.box) }))).sort((a, b) => a.distance - b.distance);
      const used = new Set<number>(), assigned = new Set<string>();
      for (const pair of pairs) if (pair.distance < 0.35 && !used.has(pair.index) && !assigned.has(pair.person.personId)) {
        used.add(pair.index); assigned.add(pair.person.personId); score(pair.person.personId, pair.row);
        if (pair.person.row.embedding && !pair.row.embedding) throw invalidInput(`${pair.person.personId} could not be matched in the output.`, "Reshoot this piece.");
      }
      if (expected.some(person => !assigned.has(person.personId)) || observations.some((row, index) => row.embedding && !used.has(index))) throw invalidInput("A person in the output is unmatched or missing.", "Reshoot this piece.");
    }
    for (const person of map.analysis.persons) if (person.observations.some(row => row.tSec >= piece.startSec && row.tSec < piece.endSec) && !seen.has(person.id)) throw invalidInput(`${person.id} could not be matched in the output.`, "Reshoot this piece.");
  } else {
    const assigned = new Set<string>();
    for (const person of output.persons) {
      const first = person.observations.find(row => row.embedding && row.tSec < piece.durationSec);
      if (!first) continue;
      const ranked = targets.map(target => ({ target, score: bankMatch(target.embeddings, first.embedding!) })).sort((a, b) => b.score - a.score);
      const target = ranked[0]?.target;
      if (!target || assigned.has(target.personId)) throw invalidInput("A person in the output is unmatched or duplicated.", "Reshoot this piece.");
      assigned.add(target.personId);
      if (!piece.shotCut && previous?.tails.length) {
        const nearest = [...previous.tails].sort((a, b) => distance(a.box, first.box) - distance(b.box, first.box))[0]!;
        if (distance(nearest.box, first.box) < 0.35 && nearest.personId !== target.personId) throw invalidInput(`${nearest.personId} crossed identities at the join.`, "Reshoot this piece.");
      }
      for (const observation of person.observations) if (observation.tSec < piece.durationSec) score(target.personId, observation);
    }
    if (previous?.tails.some(tail => !seen.has(tail.personId)) && !piece.shotCut) throw invalidInput("A person could not be matched across the join.", "Reshoot this piece.");
  }
  return { seen: [...seen].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))), tails: [...tails.values()].filter(tail => tail.tSec >= Math.min(output.durationSec, piece.durationSec) - 2 / output.sampleFps), originals };
}

const MATCH_HINT = "Reshoot this piece.";
const DUPLICATE_MESSAGE = "A still was applied to more than one subject.";
const MISMATCH_MESSAGE = "A mapped person does not match their still.";
const UNCERTAIN_MESSAGE = "There was not enough clear evidence to confirm the mapped people.";

function recastDecision(status: RecastIdentityDecision["status"], reason: string, samples: RecastIdentitySample[]): RecastIdentityDecision {
  const message = status === "duplicate" ? DUPLICATE_MESSAGE : status === "uncertain" ? UNCERTAIN_MESSAGE : status === "mismatch" ? MISMATCH_MESSAGE : "";
  return { status, message, hint: status === "pass" ? "" : MATCH_HINT, samples, checkerVersion: RECAST_CHECK_VERSION, reason };
}

/** Near-identical boxes can be duplicate detections; nearby distinct boxes are separate subjects. */
function sameOccupancyInstance(a: PersonObservation, b: PersonObservation): boolean {
  if (a.embedding && b.embedding && bankMatch([a.embedding], b.embedding) < PERSON_MATCH_FLOOR) return false;
  const intersection = Math.max(0, Math.min(a.box[2], b.box[2]) - Math.max(a.box[0], b.box[0]))
    * Math.max(0, Math.min(a.box[3], b.box[3]) - Math.max(a.box[1], b.box[1]));
  const area = (box: Box) => Math.max(0, box[2] - box[0]) * Math.max(0, box[3] - box[1]);
  const union = area(a.box) + area(b.box) - intersection;
  return union > 0 && intersection / union >= 0.8;
}

function occupancyCovered(hits: readonly number[], expectedTimes: readonly number[]): boolean {
  if (expectedTimes.length === 0) return true;
  if (expectedTimes.length < 3) return hits.length >= 1;
  return evidenceCoverage(hits, expectedTimes[expectedTimes.length - 1]! - expectedTimes[0]!);
}

/** Recast pairs source and output geometry at the same time, then aggregates occupancy and bound-face evidence. */
export function checkRecastPieceIdentities(map: IdentityMap, piece: VideoPiece, output: PersonAnalysis, previous?: IdentityCheck): IdentityCheck {
  const bound = recastBoundCast(map);
  const characters = bound.map((row) => ({
    personId: row.personId,
    embeddings: map.characters.find((character) => character.key === row.characterKey)?.embeddings ?? [],
  }));
  const seen = new Set<string>();
  const tails = new Map<string, IdentityTail>();
  const samples: RecastIdentitySample[] = [];
  const occupancyHits = new Map<string, number[]>();
  const frames = new Map<number, PersonObservation[]>();
  for (const person of output.persons) for (const row of person.observations) if (row.tSec >= 0 && row.tSec < piece.durationSec && row.presence !== "absent") {
    const rows = frames.get(row.tSec) ?? [];
    rows.push(row);
    frames.set(row.tSec, rows);
  }
  const matchesStill = (row: PersonObservation) => Boolean(row.embedding && characters.some((target) => target.embeddings.length && bankMatch(target.embeddings, row.embedding!) >= PERSON_MATCH_FLOOR));
  const sourceFps = Math.max(map.analysis.sampleFps, 1);
  const outputFps = Math.max(output.sampleFps, 1);
  const clockFps = Math.max(sourceFps, outputFps);
  const clockStep = 1 / clockFps;
  const outputTolerance = 1.5 / outputFps;
  let duplicate = false;
  let duplicateReason = "";
  for (const [time, observations] of [...frames].sort((a, b) => a[0] - b[0])) {
    const sourceTime = piece.startSec + time;
    const expected = map.analysis.persons.map((person) => {
      const presence = subjectPresenceAt(person, sourceTime, sourceFps);
      if (presence.state !== "present" || !presence.box) return null;
      return { personId: person.id, box: presence.box, presence };
    }).filter((row): row is { personId: string; box: Box; presence: ReturnType<typeof subjectPresenceAt> } => Boolean(row));
    const pairs = expected.flatMap((person) => observations.map((row, index) => ({ person, row, index, distance: distance(person.box, row.box) })))
      .sort((a, b) => a.distance - b.distance);
    const used = new Set<number>();
    const assigned = new Set<string>();
    const assignedBoxes: Box[] = [];
    for (const pair of pairs) {
      if (pair.distance >= 0.35 || used.has(pair.index) || assigned.has(pair.person.personId)) continue;
      used.add(pair.index);
      assigned.add(pair.person.personId);
      assignedBoxes.push(pair.row.box);
      const target = characters.find((item) => item.personId === pair.person.personId);
      if (!target) {
        if (matchesStill(pair.row) && !isFullFrameBox(pair.row.box)) {
          duplicate = true;
          duplicateReason = "unbound-still";
        }
        continue;
      }
      if (target.embeddings.length) {
        if (!pair.row.embedding) {
          samples.push({ time, sourceId: target.personId, own: -1, other: -1, truncated: pair.row.truncated ?? null, faceArea: pair.row.faceArea, quality: "missing", counted: false, result: "unscored" });
          continue;
        }
        const own = bankMatch(target.embeddings, pair.row.embedding);
        const other = Math.max(-1, ...characters.filter((item) => item.personId !== target.personId).map((item) => bankMatch(item.embeddings, pair.row.embedding!)));
        const quality = identitySampleQuality(pair.row);
        const competitorWins = Number.isFinite(own) && other > own && (other >= PERSON_MATCH_FLOOR || other - own >= map.margin);
        const pass = Number.isFinite(own) && own >= PERSON_MATCH_FLOOR && own - other >= map.margin;
        const clearContradiction = competitorWins && quality === "clear";
        const excluded = !clearContradiction && (quality !== "clear" || !pass);
        samples.push({
          time,
          sourceId: target.personId,
          own,
          other,
          truncated: pair.row.truncated ?? null,
          faceArea: pair.row.faceArea,
          quality: excluded && quality === "clear" ? "weak" : quality,
          counted: !excluded,
          result: excluded ? "excluded" : pass ? "pass" : "fail",
        });
        if (!excluded && pair.row.embedding) {
          tails.set(target.personId, { personId: target.personId, box: pair.row.box, embedding: pair.row.embedding, tSec: time });
        }
      } else if (matchesStill(pair.row) && !isFullFrameBox(pair.row.box)) {
        duplicate = true;
        duplicateReason = "faceless-still";
      }
      seen.add(target.personId);
    }
    for (const [index, row] of observations.entries()) {
      if (used.has(index) || assignedBoxes.some((box) => distance(box, row.box) < 0.25) || isFullFrameBox(row.box)) continue;
      if (!matchesStill(row)) continue;
      const unknownOwner = characters.some((target) => {
        if (!target.embeddings.length || !row.embedding || bankMatch(target.embeddings, row.embedding) < PERSON_MATCH_FLOOR) return false;
        const source = map.analysis.persons.find((person) => person.id === target.personId);
        return source ? subjectPresenceAt(source, sourceTime, sourceFps).state === "unknown" : false;
      });
      if (unknownOwner || expected.length === 0) continue;
      duplicate = true;
      duplicateReason = "extra-instance";
    }
  }
  for (let time = 0; time < piece.durationSec - 1e-9; time += clockStep) {
    const sourceTime = piece.startSec + time;
    let stamp: number | null = null;
    let stampDist = Infinity;
    for (const candidate of frames.keys()) {
      const dist = Math.abs(candidate - time);
      if (dist <= outputTolerance && dist < stampDist) {
        stampDist = dist;
        stamp = candidate;
      }
    }
    const outputRows = (stamp === null ? [] : frames.get(stamp) ?? []).filter((row) => !isFullFrameBox(row.box));
    const expected = characters.flatMap((target) => {
      const source = map.analysis.persons.find((person) => person.id === target.personId);
      if (!source) return [];
      const presence = subjectPresenceAt(source, sourceTime, sourceFps);
      const box = presence.box;
      if (presence.state !== "present" || !box || isFullFrameBox(box)) return [];
      return [{ personId: target.personId, box }];
    });
    const pairs = expected.flatMap((person) => outputRows.map((row, index) => ({ person, row, index, distance: distance(person.box, row.box) })))
      .sort((a, b) => a.distance - b.distance);
    const usedOutput = new Set<number>();
    const usedSource = new Set<string>();
    const assignedRows: PersonObservation[] = [];
    for (const pair of pairs) {
      if (pair.distance >= 0.35 || usedOutput.has(pair.index) || usedSource.has(pair.person.personId)) continue;
      if (assignedRows.some((row) => sameOccupancyInstance(row, pair.row))) continue;
      usedOutput.add(pair.index);
      usedSource.add(pair.person.personId);
      assignedRows.push(pair.row);
      const hits = occupancyHits.get(pair.person.personId) ?? [];
      hits.push(time);
      occupancyHits.set(pair.person.personId, hits);
    }
  }
  const bySubject = new Map<string, RecastIdentitySample[]>();
  for (const sample of samples) {
    const rows = bySubject.get(sample.sourceId) ?? [];
    rows.push(sample);
    bySubject.set(sample.sourceId, rows);
  }
  const mismatchSubjects: string[] = [];
  const insufficientSubjects: string[] = [];
  const occupancySubjects: string[] = [];
  for (const target of characters) {
    const source = map.analysis.persons.find((person) => person.id === target.personId);
    const window = source ? windowPresence(source, piece.startSec, piece.endSec, sourceFps) : { state: "unknown" as const };
    if (window.state === "absent") continue;
    const expectedTimes: number[] = [];
    if (source) {
      for (let time = 0; time < piece.durationSec - 1e-9; time += clockStep) {
        const presence = subjectPresenceAt(source, piece.startSec + time, sourceFps);
        if (presence.state === "present" && presence.box && !isFullFrameBox(presence.box)) expectedTimes.push(time);
      }
    }
    const synthetic = Boolean(source?.observations.length && source.observations.every((row) => isFullFrameBox(row.box)));
    const occupancyNeeded = expectedTimes.length > 0;
    const occupancyOk = occupancyCovered(occupancyHits.get(target.personId) ?? [], expectedTimes);
    if (!target.embeddings.length) {
      if (synthetic || !occupancyNeeded || !occupancyOk) occupancySubjects.push(target.personId);
      continue;
    }
    const rows = bySubject.get(target.personId) ?? [];
    const counted = rows.filter((row) => row.counted);
    const passes = counted.filter((row) => row.result === "pass");
    const clearFails = counted.filter((row) => row.result === "fail" && row.other > row.own);
    if (persistentContradiction(clearFails.map((row) => row.time))) {
      mismatchSubjects.push(target.personId);
      continue;
    }
    if (clearFails.length) {
      insufficientSubjects.push(target.personId);
      continue;
    }
    if (occupancyNeeded && !occupancyOk) {
      occupancySubjects.push(target.personId);
      continue;
    }
    const identityWindow = occupancyNeeded ? expectedTimes[expectedTimes.length - 1]! - expectedTimes[0]! : piece.durationSec;
    const identityOk = occupancyNeeded && expectedTimes.length < 3
      ? passes.length >= 1
      : evidenceCoverage(passes.map((row) => row.time), identityWindow);
    if (!identityOk) insufficientSubjects.push(target.personId);
  }
  let decision: RecastIdentityDecision;
  if (duplicate) decision = recastDecision("duplicate", duplicateReason || "duplicate", samples);
  else if (mismatchSubjects.length) decision = recastDecision("mismatch", `mismatch:${mismatchSubjects.join(",")}`, samples);
  else if (occupancySubjects.length) decision = recastDecision("uncertain", `occupancy:${occupancySubjects.join(",")}`, samples);
  else if (insufficientSubjects.length) decision = recastDecision("uncertain", `insufficient:${insufficientSubjects.join(",")}`, samples);
  else decision = recastDecision("pass", "pass", samples);
  if (decision.status === "mismatch") {
    const names = mismatchSubjects.map((id) => {
      const key = map.bindings.find((binding) => binding.personId === id)?.characterKey;
      return map.characters.find((character) => character.key === key)?.name ?? "A mapped subject";
    });
    decision.message = `${names.join(", ")}: the face matched a different cast still on its mapped subject.`;
  }
  return {
    seen: [...seen].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1))),
    tails: [...tails.values()].filter((tail) => tail.tSec >= Math.min(output.durationSec, piece.durationSec) - 2 / Math.max(output.sampleFps, 1)),
    originals: previous?.originals ?? [],
    decision,
  };
}

export function recastIdentityHold(check: IdentityCheck): RecastIdentityDecision | null {
  const decision = check.decision;
  if (!decision || decision.status === "pass") return null;
  return decision;
}
