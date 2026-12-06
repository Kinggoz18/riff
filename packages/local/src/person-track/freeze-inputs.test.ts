import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import type { Repository, Storage } from "@riff/core";
import { freezeIdentityMap } from "./freeze.js";
import { loadLandmarker } from "../face-track/detector.js";
import { trackPersons } from "./tracks.js";
vi.mock("../ffmpeg/poster.js", () => ({ probeMedia: async () => ({ durationSec: 20, videoDurationSec: 20 }) }));
vi.mock("../face-track/detector.js", () => ({ loadLandmarker: vi.fn(async () => ({ detect: async () => [{ x: 0.2, y: 0.2, landmarks: [] }], close: async () => {} })) }));
vi.mock("./vision.js", () => ({ faceBox: () => [0, 0, 0.2, 0.2], openPersonVision: async () => ({ embed: async (path: string) => Array.from({ length: 3 }, () => path.includes("character-0") ? [1, 0] : [0, 1]), close: async () => {} }) }));
vi.mock("./tracks.js", () => ({ trackPersons: vi.fn(async () => ({ version: 1, durationSec: 20, sampleFps: 8, modelHash: "model", persons: [1, 2, 3].map(i => ({ id: `P${i}`, visibleSec: i === 2 ? 20 : 10, clearFaceArea: 0.1, firstClearX: i / 4, embeddings: [[1, 0]], observations: [] })) })) }));
it("freezes whole-source ranking with existing cast order and local character banks before paid work", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-map-input-"));
  try {
    const repository = { getAsset: async (id: string) => ({ id, ownerId: "owner", storageKey: id }) } as unknown as Repository;
    const storage = { get: async () => ({ body: (async function* () { yield new Uint8Array([1, 2, 3]); })() }) } as unknown as Storage;
    const map = await freezeIdentityMap({ ownerId: "owner", dataDir: directory, repository, storage, durationSec: 20, sourceAssetId: "source", references: ["A", "B"].map(id => ({ source: { type: "asset", id }, role: "identity", strength: 1 })) });
    expect(map.bindings).toEqual([{ personId: "P1", characterKey: "asset:B" }, { personId: "P2", characterKey: "asset:A" }, { personId: "P3", characterKey: null }]);
    expect(map.characters.map(row => row.embeddings[0])).toEqual([[1, 0], [0, 1]]);
    expect(map.sourceHash).toHaveLength(64);
    expect(map.margin).toBeGreaterThan(0);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
it("Recast binds stills left to right instead of by screen time", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-map-recast-"));
  try {
    const repository = { getAsset: async (id: string) => ({ id, ownerId: "owner", storageKey: id }) } as unknown as Repository;
    const storage = { get: async () => ({ body: (async function* () { yield new Uint8Array([1, 2, 3]); })() }) } as unknown as Storage;
    const map = await freezeIdentityMap({ ownerId: "owner", dataDir: directory, repository, storage, durationSec: 20, sourceAssetId: "source", recast: true, references: ["A", "B"].map(id => ({ source: { type: "asset", id }, role: "identity", strength: 1 })) });
    expect(map.bindings).toEqual([{ personId: "P1", characterKey: "asset:A" }, { personId: "P2", characterKey: "asset:B" }, { personId: "P3", characterKey: null }]);
    expect(map.analysisKey).toMatch(/persons\/recast\/presence-2\//);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
it("Recast freezes a faceless still onto a source with no face tracks", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-map-faceless-"));
  try {
    vi.mocked(trackPersons).mockResolvedValueOnce({ version: 1, durationSec: 4, sampleFps: 8, modelHash: "model", persons: [] });
    vi.mocked(loadLandmarker).mockResolvedValueOnce({ detect: async () => [], close: async () => {} } as never);
    const repository = { getAsset: async (id: string) => ({ id, ownerId: "owner", storageKey: id }) } as unknown as Repository;
    const storage = { get: async () => ({ body: (async function* () { yield new Uint8Array([1, 2, 3]); })() }) } as unknown as Storage;
    const map = await freezeIdentityMap({ ownerId: "owner", dataDir: directory, repository, storage, durationSec: 4, sourceAssetId: "source", recast: true, references: [{ source: { type: "asset", id: "car" }, role: "identity", strength: 1 }] });
    expect(map.analysis.persons.map((row) => row.id)).toEqual(["P1"]);
    expect(map.bindings).toEqual([{ personId: "P1", characterKey: "asset:car" }]);
    expect(map.characters[0]?.embeddings).toEqual([]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
