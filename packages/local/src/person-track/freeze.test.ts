import { mkdir, mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { bindPersonMap, compactIdentityMap, PERSON_TRACKING_REVISION, type Repository, type Storage, type ReferenceUse } from "@riff/core";
import { freezeIdentityMap, hydrateIdentityMap, occupancyFileName, occupancyFingerprint, plannedPiecesFrom, writeOccupancyManifest } from "./freeze.js";
const references: ReferenceUse[] = [{ source: { type: "asset", id: "cast" }, role: "identity", strength: 1 }];
it("keeps the frozen map and banks on resume and rejects a source or cast change", async () => {
  const saved = bindPersonMap({ sourceAssetId: "source", sourceHash: "bytes", analysisKey: "persons/bytes", analysis: { version: 1, modelHash: "model", durationSec: 20, sampleFps: 8, persons: [] }, characters: [{ key: "asset:cast", name: "A", references, embeddings: [[1, 0], [1, 0], [1, 0]] }] });
  const repository = { getAsset: vi.fn() } as unknown as Repository;
  const storage = { get: vi.fn() } as unknown as Storage;
  const opts = { sourceAssetId: "source", durationSec: 20, references, saved, repository, storage, dataDir: "unused", ownerId: "owner" };
  expect(await freezeIdentityMap(opts)).toBe(saved);
  expect(storage.get).not.toHaveBeenCalled();
  await expect(freezeIdentityMap({ ...opts, sourceAssetId: "other" })).rejects.toMatchObject({ code: "invalid_input" });
  await expect(freezeIdentityMap({ ...opts, references: [] })).rejects.toMatchObject({ code: "invalid_input" });
});
it("keeps dense whole-clip observations out of bounded queue JSON while preserving banks and bindings", async () => {
  const { queuedIdentityPayload } = await import("./freeze.js");
  const { assertJson } = await import("@riff/core");
  const vector = Array.from({ length: 128 }, (_, i) => Math.sin(i));
  const analysis = { version: 1 as const, modelHash: "model", durationSec: 20, sampleFps: 8, persons: [1, 2].map(i => ({ id: `P${i}`, embeddings: [vector, vector, vector], visibleSec: 20, firstClearX: i / 3, clearFaceArea: 0.1, observations: Array.from({ length: 160 }, (_, frame) => ({ tSec: frame / 8, embedding: vector, box: [0, 0, 1, 1] as [number, number, number, number], faceBox: null, faceArea: 0.1, clothing: [], mask: `masks/${frame}.png` })) })) };
  const map = bindPersonMap({ sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", analysis, characters: [] });
  const payload = queuedIdentityPayload({ identityMap: map, referenceSnapshot: { identityMap: map, references: [], legend: "", prompt: "walk" } });
  expect(() => assertJson(payload, "The job payload")).not.toThrow();
  expect(payload.identityMap).toBeUndefined();
  expect(payload.referenceSnapshot.identityMap!.analysis.persons[0]!.observations).toEqual([]);
  expect(payload.referenceSnapshot.identityMap!.analysis.persons[0]!.embeddings).toHaveLength(3);
});

it("merges occupancy without rewriting the frozen face manifest", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-occupancy-hydrate-"));
  try {
    const { mergeOccupancy } = await import("@riff/core");
    const analysisKey = `persons/recast/${PERSON_TRACKING_REVISION}/bytes`;
    await mkdir(join(directory, analysisKey), { recursive: true });
    const analysis = { version: 1 as const, modelHash: "model", durationSec: 7, sampleFps: 8, trackingRevision: PERSON_TRACKING_REVISION, persons: [{ id: "P4", embeddings: [[1, 0]], visibleSec: 1, firstClearX: 0.2, clearFaceArea: 0.02, observations: [{ tSec: 6.875, box: [0.15, 0.2, 0.45, 0.85] as [number, number, number, number], faceBox: [0.2, 0.2, 0.35, 0.35] as [number, number, number, number], embedding: [1, 0], clothing: [], mask: "", faceArea: 0.02, presence: "observed" as const, kind: "face" as const }] }] };
    await writeFile(join(directory, analysisKey, "persons.json"), JSON.stringify({ ...analysis, sourceHash: "bytes" }));
    const first = await writeOccupancyManifest(directory, analysisKey, { version: 1, trackingRevision: PERSON_TRACKING_REVISION, sourceHash: "bytes", sampleFps: 8, durationSec: 7, maskHash: "mask-a", samples: [{ tSec: 0, personId: "P4", box: [0.15, 0.2, 0.45, 0.85], kind: "instance", presence: "observed" }] });
    const map = bindPersonMap({ sourceAssetId: "source", sourceHash: "bytes", analysisKey, analysis: { ...analysis, persons: analysis.persons.map((person) => ({ ...person, observations: [] })) }, characters: [{ key: "asset:cast", name: "A", references, embeddings: [[1, 0], [1, 0], [1, 0]] }] });
    const hydrated = await hydrateIdentityMap({ ...map, analysisHash: undefined, occupancyHash: first.occupancyHash, occupancyKey: first.occupancyKey }, directory);
    expect(hydrated.analysis.persons[0]!.observations.some((row) => row.tSec === 0 && row.kind === "instance")).toBe(true);
    expect(hydrated.analysis.persons[0]!.observations.some((row) => row.tSec === 6.875 && row.kind === "face")).toBe(true);
    const saved = JSON.parse(await (await import("node:fs/promises")).readFile(join(directory, analysisKey, "persons.json"), "utf8")) as { persons: Array<{ observations: unknown[] }> };
    expect(saved.persons[0]!.observations).toHaveLength(1);
    const second = await writeOccupancyManifest(directory, analysisKey, { version: 1, trackingRevision: PERSON_TRACKING_REVISION, sourceHash: "bytes", sampleFps: 8, durationSec: 7, maskHash: "mask-b", samples: [{ tSec: 1, personId: "P4", box: [0.9, 0.9, 1, 1], kind: "instance", presence: "observed" }] });
    expect(second.occupancyHash).not.toBe(first.occupancyHash);
    const again = await hydrateIdentityMap({ ...map, analysisHash: undefined, occupancyHash: first.occupancyHash, occupancyKey: first.occupancyKey }, directory);
    expect(again.analysis.persons[0]!.observations.some((row) => row.tSec === 0 && row.kind === "instance")).toBe(true);
    expect(again.analysis.persons[0]!.observations.some((row) => row.tSec === 1 && row.box[0] === 0.9)).toBe(false);
    const attached = mergeOccupancy(analysis.persons, second.occupancy);
    expect(attached[0]!.observations.some((row) => row.tSec === 1 && row.box[0] === 0.9)).toBe(true);
    const skipped = await hydrateIdentityMap({ ...map, analysisHash: undefined }, directory);
    expect(skipped.analysis.persons[0]!.observations.some((row) => row.kind === "instance")).toBe(false);
    const [left, right] = await Promise.all([
      writeOccupancyManifest(directory, analysisKey, first.occupancy),
      writeOccupancyManifest(directory, analysisKey, first.occupancy),
    ]);
    expect(left.occupancyHash).toBe(first.occupancyHash);
    expect(right.occupancyHash).toBe(first.occupancyHash);
    expect(compactIdentityMap({ ...map, occupancyHash: first.occupancyHash, occupancyKey: first.occupancyKey }).occupancyHash).toBe(first.occupancyHash);
    await expect(hydrateIdentityMap({ ...map, occupancyHash: "missing", occupancyKey: "persons/x" }, directory)).rejects.toMatchObject({ code: "invalid_input" });
    const planned = plannedPiecesFrom(
      { identityMap: compactIdentityMap(map) },
      { identityMap: compactIdentityMap(map), videoPieces: { map: compactIdentityMap({ ...map, occupancyHash: first.occupancyHash, occupancyKey: first.occupancyKey }) } },
    );
    expect(planned.identityMap?.occupancyHash).toBe(first.occupancyHash);
    const recovered = await hydrateIdentityMap(planned.identityMap!, directory);
    expect(recovered.analysis.persons[0]!.observations.some((row) => row.tSec === 0 && row.kind === "instance")).toBe(true);
    const mutated = JSON.parse(await (await import("node:fs/promises")).readFile(join(directory, first.occupancyKey), "utf8")) as { samples: Array<{ box: number[] }> };
    mutated.samples[0]!.box = [0, 0, 0.1, 0.1];
    await writeFile(join(directory, first.occupancyKey), JSON.stringify(mutated));
    await expect(hydrateIdentityMap({ ...map, occupancyHash: first.occupancyHash, occupancyKey: first.occupancyKey }, directory)).rejects.toMatchObject({ code: "invalid_input" });
    const fresh = { version: 1 as const, trackingRevision: PERSON_TRACKING_REVISION, sourceHash: "bytes", sampleFps: 8, durationSec: 7, maskHash: "mask-c", samples: [{ tSec: 2, personId: "P4", box: [0.2, 0.2, 0.5, 0.8] as [number, number, number, number], kind: "instance" as const, presence: "observed" as const }] };
    const [leftFirst, rightFirst] = await Promise.all([writeOccupancyManifest(directory, analysisKey, fresh), writeOccupancyManifest(directory, analysisKey, fresh)]);
    expect(leftFirst.occupancyHash).toBe(occupancyFingerprint(fresh));
    expect(rightFirst.occupancyHash).toBe(leftFirst.occupancyHash);
    const truncatedHash = occupancyFingerprint({ ...fresh, maskHash: "mask-d" });
    const truncated = { ...fresh, maskHash: "mask-d" };
    await writeFile(join(directory, analysisKey, occupancyFileName(truncatedHash)), "{");
    const repaired = await writeOccupancyManifest(directory, analysisKey, truncated);
    expect(repaired.occupancyHash).toBe(truncatedHash);
    expect(occupancyFingerprint(repaired.occupancy)).toBe(truncatedHash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
