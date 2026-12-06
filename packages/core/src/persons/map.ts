import { invalidInput } from "../errors.js";
import type { ReferenceUse } from "../types.js";
import { coVisiblePlaces } from "./presence.js";
import { IDENTITY_MARGIN, type PersonAnalysis, type PersonTrack } from "./tracks.js";
export type CharacterBank = { key: string; name: string; references: ReferenceUse[]; embeddings: number[][] };
export type IdentityMap = { version: 1; analysisHash?: string; occupancyHash?: string; occupancyKey?: string; sourceAssetId: string | null; sourceHash: string; analysisKey: string; analysis: PersonAnalysis; characters: CharacterBank[]; bindings: Array<{ personId: string; characterKey: string | null }>; margin: number };
export const characterKey = (use: ReferenceUse) => use.characterSource ?? `${use.source.type}:${use.source.id}`;
export const hasFaceBank = (row: { embeddings: number[][] }) => row.embeddings.length > 0;
export function castGroups(references: ReferenceUse[]): Array<Omit<CharacterBank, "embeddings">> {
  const groups = new Map<string, Omit<CharacterBank, "embeddings">>();
  for (const use of references.filter(use => use.role === "identity")) {
    const key = characterKey(use);
    if (!groups.has(key)) groups.set(key, { key, name: use.character ?? `Character ${groups.size + 1}`, references: [] });
    groups.get(key)!.references.push(use);
  }
  return [...groups.values()];
}
function assignByPlace(
  subjects: PersonTrack[],
  characters: CharacterBank[],
  bindings: Array<{ personId: string; characterKey: string | null }>,
  places?: Map<string, number>,
): void {
  // The characters go to the people seen longest, not to whoever stands furthest left: a face caught for one frame is a
  // fragment, and binding a character to it leaves the people who are really in the clip with no one.
  const longest = [...subjects].sort((a, b) => b.visibleSec - a.visibleSec || b.clearFaceArea - a.clearFaceArea || Number(a.id.slice(1)) - Number(b.id.slice(1))).slice(0, characters.length);
  const placed = longest.sort((a, b) => {
    const ax = places?.get(a.id) ?? a.firstClearX;
    const bx = places?.get(b.id) ?? b.firstClearX;
    return ax - bx || Number(a.id.slice(1)) - Number(b.id.slice(1));
  });
  for (let i = 0; i < Math.min(placed.length, characters.length); i++) {
    const row = bindings.find((binding) => binding.personId === placed[i]!.id);
    if (row) row.characterKey = characters[i]!.key;
  }
}
/** Generate ranks by screen time. Recast binds face stills to the face subjects seen longest, then faceless stills to the faceless subjects seen longest, each group left to right. Extra stills stay unused. */
export function bindPersonMap(
  opts: Omit<IdentityMap, "version" | "bindings" | "margin">,
  flags?: { allowFaceless?: boolean },
): IdentityMap {
  if (!flags?.allowFaceless && opts.characters.some((character) => character.embeddings.length < 3)) {
    throw invalidInput("A cast character has no clear face for identity checks.", "Use a clearer character reference.");
  }
  if (!flags?.allowFaceless) {
    const ranked = [...opts.analysis.persons].sort((a, b) => b.visibleSec - a.visibleSec || b.clearFaceArea - a.clearFaceArea || a.firstClearX - b.firstClearX || Number(a.id.slice(1)) - Number(b.id.slice(1)));
    return structuredClone({ ...opts, version: 1, margin: IDENTITY_MARGIN, bindings: opts.analysis.persons.map((person) => ({ personId: person.id, characterKey: opts.characters[ranked.findIndex((row) => row.id === person.id)]?.key ?? null })) });
  }
  const bindings = opts.analysis.persons.map((person) => ({ personId: person.id, characterKey: null as string | null }));
  const faces = opts.analysis.persons.filter(hasFaceBank);
  assignByPlace(faces, opts.characters.filter(hasFaceBank), bindings, coVisiblePlaces(faces));
  assignByPlace(opts.analysis.persons.filter((person) => !hasFaceBank(person)), opts.characters.filter((character) => !hasFaceBank(character)), bindings);
  return structuredClone({ ...opts, version: 1, margin: IDENTITY_MARGIN, bindings });
}
/** Dense frame observations live in the durable analysis manifest, outside queue JSON. */
export function compactIdentityMap(map: IdentityMap): IdentityMap {
  if (!map.analysis?.persons) return JSON.parse(JSON.stringify(map)) as IdentityMap;
  return JSON.parse(JSON.stringify({ ...map, analysis: { version: map.analysis.version, durationSec: map.analysis.durationSec, sampleFps: map.analysis.sampleFps, modelHash: map.analysis.modelHash, trackingRevision: map.analysis.trackingRevision, persons: map.analysis.persons.map(person => ({ id: person.id, embeddings: person.embeddings, visibleSec: person.visibleSec, firstClearX: person.firstClearX, clearFaceArea: person.clearFaceArea, observations: [] })) } })) as IdentityMap;
}
