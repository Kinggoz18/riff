export type Box = [number, number, number, number];
export type PresenceMark = "observed" | "predicted" | "absent";
export type ObservationKind = "face" | "body" | "instance" | "predicted";
export type PersonObservation = {
  tSec: number;
  box: Box;
  faceBox: Box | null;
  embedding: number[] | null;
  clothing: number[];
  mask: string;
  faceArea: number;
  presence?: PresenceMark;
  kind?: ObservationKind;
  truncated?: boolean;
};
export type PersonTrack = { id: string; embeddings: number[][]; observations: PersonObservation[]; visibleSec: number; firstClearX: number; clearFaceArea: number };
export type PersonAnalysis = {
  version: 1;
  durationSec: number;
  sampleFps: number;
  persons: PersonTrack[];
  modelHash: string;
  trackingRevision?: string;
};
export const PERSON_MATCH_FLOOR = 0.363;
export const IDENTITY_MARGIN = 0.08;

export function cosine(a: readonly number[], b: readonly number[]): number {
  if (!a.length || a.length !== b.length) return -1;
  let dot = 0, aa = 0, bb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i]! * b[i]!; aa += a[i]! ** 2; bb += b[i]! ** 2; }
  return aa && bb ? dot / Math.sqrt(aa * bb) : -1;
}
export const bankMatch = (bank: readonly number[][], value: readonly number[]) => bank.length ? Math.max(...bank.map(row => cosine(row, value))) : -1;
const center = (box: Box) => [(box[0] + box[2]) / 2, (box[1] + box[3]) / 2];
const distance = (a: readonly number[], b: readonly number[]) => Math.sqrt(a.reduce((sum, value, i) => sum + (value - (b[i] ?? 0)) ** 2, 0));

const centerDist = (a: Box, b: Box) => distance(center(a), center(b));

function sameFrameOverlap(a: PersonTrack, b: PersonTrack): { far: boolean; close: boolean } {
  const times = new Map<number, Box[]>();
  for (const row of a.observations) {
    const boxes = times.get(row.tSec) ?? [];
    boxes.push(row.box);
    times.set(row.tSec, boxes);
  }
  let far = false;
  let close = false;
  for (const row of b.observations) {
    for (const box of times.get(row.tSec) ?? []) {
      if (centerDist(row.box, box) >= 0.25) far = true;
      else close = true;
      if (far && close) return { far, close };
    }
  }
  return { far, close };
}

function tracksFaceMatch(a: PersonTrack, b: PersonTrack): boolean {
  if (!a.embeddings.length || !b.embeddings.length || !a.observations.length || !b.observations.length) return false;
  return a.embeddings.some((row) => bankMatch(b.embeddings, row) >= PERSON_MATCH_FLOOR)
    || b.embeddings.some((row) => bankMatch(a.embeddings, row) >= PERSON_MATCH_FLOOR);
}

function tracksAdjacent(a: PersonTrack, b: PersonTrack): boolean {
  for (const left of a.observations) {
    for (const right of b.observations) {
      if (Math.abs(left.tSec - right.tSec) <= 0.3 && centerDist(left.box, right.box) < 0.25) return true;
    }
  }
  return false;
}

function mergePersonTracks(tracks: PersonTrack[]): PersonTrack {
  const sorted = [...tracks].sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
  const embeddings: number[][] = [];
  for (const track of sorted) {
    for (const row of track.embeddings) {
      if (embeddings.length >= 5) break;
      embeddings.push(row);
    }
  }
  return {
    id: sorted[0]!.id,
    embeddings,
    observations: sorted.flatMap((track) => track.observations).sort((a, b) => a.tSec - b.tSec || a.box[0] - b.box[0]),
    visibleSec: sorted.reduce((sum, track) => sum + track.visibleSec, 0),
    firstClearX: Math.min(...sorted.map((track) => track.firstClearX)),
    clearFaceArea: Math.max(...sorted.map((track) => track.clearFaceArea)),
  };
}

/** Merge fragments of one subject. Two people in the same frame stay separate. Stacked detections of one face merge when the banks match. */
export function collapsePersonTracks(persons: PersonTrack[]): PersonTrack[] {
  if (persons.length <= 1) return persons;
  const parent = persons.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index]!)));
  const join = (left: number, right: number) => {
    const a = find(left);
    const b = find(right);
    if (a === b) return;
    if (a < b) parent[b] = a;
    else parent[a] = b;
  };
  for (let i = 0; i < persons.length; i++) {
    for (let j = i + 1; j < persons.length; j++) {
      const a = persons[i]!;
      const b = persons[j]!;
      const overlap = sameFrameOverlap(a, b);
      if (overlap.far) continue;
      if (overlap.close) {
        if (tracksFaceMatch(a, b)) join(i, j);
        continue;
      }
      if (tracksFaceMatch(a, b) || tracksAdjacent(a, b)) join(i, j);
    }
  }
  const groups = new Map<number, PersonTrack[]>();
  persons.forEach((person, index) => {
    const root = find(index);
    const rows = groups.get(root) ?? [];
    rows.push(person);
    groups.set(root, rows);
  });
  return [...groups.values()].map(mergePersonTracks).sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)));
}

export function syntheticSubject(durationSec: number, sampleFps: number): PersonTrack {
  const step = 1 / Math.max(sampleFps, 1);
  const observations: PersonObservation[] = [];
  for (let tSec = 0; tSec < durationSec; tSec += step) {
    observations.push({ tSec, box: [0, 0, 1, 1], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0 });
  }
  return { id: "P1", embeddings: [], observations, visibleSec: durationSec, firstClearX: 0.5, clearFaceArea: 0 };
}

/** A frame is assigned once per person. Old banks remain available across cuts and exits. */
export function linkPersonFrame(persons: PersonTrack[], observations: PersonObservation[], frameSec: number): void {
  const pairs = observations.flatMap((observation, index) => persons.map(person => {
    const last = person.observations.at(-1)!;
    const face = observation.embedding ? bankMatch(person.embeddings, observation.embedding) : -1;
    const nearby = observation.tSec - last.tSec <= frameSec * 2 && distance(center(last.box), center(observation.box)) < 0.2;
    const clothing = cosine(last.clothing, observation.clothing);
    const eligible = observation.embedding ? face >= PERSON_MATCH_FLOOR : nearby && clothing >= 0.85;
    return { index, person, eligible, rank: [face, -distance(center(last.box), center(observation.box)), clothing] };
  })).filter(pair => pair.eligible);
  pairs.sort((a, b) => { for (let i = 0; i < a.rank.length; i++) if (a.rank[i] !== b.rank[i]) return b.rank[i]! - a.rank[i]!; return a.person.id.localeCompare(b.person.id); });
  const used = new Set<string>(); const assigned = new Map<number, PersonTrack>();
  for (const pair of pairs) if (!used.has(pair.person.id) && !assigned.has(pair.index)) { used.add(pair.person.id); assigned.set(pair.index, pair.person); }
  observations.forEach((observation, index) => {
    let person = assigned.get(index);
    if (!person) {
      if (!observation.embedding) return;
      person = { id: `P${persons.length + 1}`, embeddings: [], observations: [], visibleSec: 0, firstClearX: center(observation.faceBox ?? observation.box)[0]!, clearFaceArea: observation.faceArea };
      persons.push(person);
    }
    person.observations.push(observation);
    person.visibleSec += frameSec;
    person.clearFaceArea = Math.max(person.clearFaceArea, observation.faceArea);
    if (observation.embedding && person.embeddings.length < 5) person.embeddings.push(observation.embedding);
  });
}
