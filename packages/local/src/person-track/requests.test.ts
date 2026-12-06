import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadRoleModel, type IdentityMap, type Repository, type Storage } from "@riff/core";
import { createFakeProvider } from "@riff/core/testing";
import { buildPieceInput, preparePiecePacket } from "./requests.js";
it("keeps two cast bindings in person order across pieces and omits people off screen", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-request-"));
  try {
    await mkdir(join(directory, "persons/hash"), { recursive: true });
    await writeFile(join(directory, "persons/hash/mask.png"), new Uint8Array([1]));
    const references = ["A", "B"].map(id => ({ source: { type: "asset" as const, id }, role: "identity" as const, strength: 1 }));
    const map: IdentityMap = { version: 1, sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", margin: 0.08, characters: references.map((reference, i) => ({ key: reference.source.id, name: ["Alice", "Bob"][i]!, references: [reference], embeddings: [[1, 0], [1, 0], [1, 0]] })), bindings: [{ personId: "P1", characterKey: "B" }, { personId: "P2", characterKey: "A" }], analysis: { version: 1, durationSec: 20, sampleFps: 8, modelHash: "model", persons: [1, 2].map(i => ({ id: `P${i}`, embeddings: [[1, 0]], visibleSec: 20, firstClearX: i / 3, clearFaceArea: 0.1, observations: (i === 1 ? [0, 10] : [0]).map(tSec => ({ tSec, box: [i / 4, 0, i / 4 + 0.1, 1], faceBox: null, faceArea: 0.1, embedding: [1, 0], clothing: [], mask: "mask.png" })) })) } };
    const pick = { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
    const model = await loadRoleModel(createFakeProvider({ kind: "fal" }), pick);
    const repository = { getAsset: async (id: string) => ({ id, storageKey: id }) } as unknown as Repository;
    const storage = { put: async (key: string) => ({ key }) } as unknown as Storage;
    const packets = [];
    for (const index of [0, 1]) packets.push(await preparePiecePacket({ map, piece: { index, startSec: index * 10, endSec: (index + 1) * 10, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: true }, references, model, pick, repository, storage, dataDir: directory, tmp: directory, jobId: "job", signal: new AbortController().signal }));
    expect(packets[0]!.slots.filter(slot => slot.role === "identity").map(slot => slot.character)).toEqual([expect.stringContaining("P1: Bob"), expect.stringContaining("P2: Alice")]);
    expect(packets[1]!.slots.filter(slot => slot.role === "identity").map(slot => slot.character)).toEqual([expect.stringContaining("P1: Bob")]);
    expect(packets[0]!.legend).toContain("marks P1"); expect(packets[0]!.legend).toContain("marks P2");
    const inputs = packets.map(packet => buildPieceInput({ packet, model, pick, prompt: "Walk together", seed: 42, resolution: "480p", aspectRatio: "16:9", quality: "draft", recast: false }) as Record<string, unknown>);
    expect(inputs.map(input => input.seed)).toEqual([42, 42]);
    expect(inputs.every(input => String(input.prompt).startsWith("Walk together"))).toBe(true);
    expect(inputs.map(input => input.duration)).toEqual([10, 10]);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
it("Recast pieces send every bound still and never extra-cast", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-extra-cast-"));
  try {
    const references = ["A", "B"].map((id) => ({ source: { type: "asset" as const, id }, role: "identity" as const, strength: 1 }));
    const map: IdentityMap = {
      version: 1,
      sourceAssetId: "source",
      sourceHash: "hash",
      analysisKey: "persons/hash",
      margin: 0.08,
      characters: references.map((reference, i) => ({ key: reference.source.id, name: ["Alice", "Bob"][i]!, references: [reference], embeddings: [[1, 0], [1, 0], [1, 0]] })),
      bindings: [{ personId: "P1", characterKey: "A" }],
      analysis: {
        version: 1,
        durationSec: 10,
        sampleFps: 8,
        modelHash: "model",
        persons: [{ id: "P1", embeddings: [[1, 0]], visibleSec: 10, firstClearX: 0.2, clearFaceArea: 0.1, observations: [{ tSec: 0, box: [0.1, 0, 0.3, 1], faceBox: null, faceArea: 0.1, embedding: [1, 0], clothing: [], mask: "mask.png" }] }],
      },
    };
    const pick = { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
    const model = await loadRoleModel(createFakeProvider({ kind: "fal" }), pick);
    const repository = { getAsset: async (id: string) => ({ id, storageKey: id }) } as unknown as Repository;
    const storage = { put: async (key: string) => ({ key }) } as unknown as Storage;
    const packet = await preparePiecePacket({
      map,
      piece: { index: 0, startSec: 0, endSec: 10, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: true },
      references,
      model,
      pick,
      repository,
      storage,
      dataDir: directory,
      tmp: directory,
      jobId: "job",
      signal: new AbortController().signal,
      recast: true,
    });
    expect(packet.slots.filter((slot) => slot.role === "identity").map((slot) => slot.character)).toEqual([
      expect.stringContaining("Alice"),
    ]);
    expect(JSON.stringify(packet.slots)).not.toMatch(/extra cast/i);
    expect(packet.legend).not.toMatch(/People without a replacement/);
    expect(packet.unboundMap).toBe("");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
it("Recast pieces send a guide slice and never the source clip", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-guide-"));
  try {
    const references = [{ source: { type: "asset" as const, id: "A" }, role: "identity" as const, strength: 1 }];
    const map: IdentityMap = { version: 1, sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", margin: 0.08, characters: [{ key: "A", name: "Alice", references, embeddings: [[1, 0], [1, 0], [1, 0]] }], bindings: [{ personId: "P1", characterKey: "A" }], analysis: { version: 1, durationSec: 10, sampleFps: 8, modelHash: "model", persons: [{ id: "P1", embeddings: [[1, 0]], visibleSec: 10, firstClearX: 0.2, clearFaceArea: 0.1, observations: [{ tSec: 0, box: [0.1, 0, 0.3, 1], faceBox: null, faceArea: 0.1, embedding: [1, 0], clothing: [], mask: "mask.png" }] }] } };
    const pick = { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
    const model = await loadRoleModel(createFakeProvider({ kind: "fal" }), pick);
    const repository = { getAsset: async (id: string) => ({ id, storageKey: id }) } as unknown as Repository;
    const storage = { put: async (key: string) => ({ key }) } as unknown as Storage;
    await writeFile(join(directory, "slice.mp4"), new Uint8Array([1, 2, 3]));
    const packet = await preparePiecePacket({ map, piece: { index: 0, startSec: 0, endSec: 10, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: true }, references, model, pick, repository, storage, dataDir: directory, tmp: directory, jobId: "job", signal: new AbortController().signal, recast: true, sourcePiecePath: join(directory, "slice.mp4") });
    expect(packet.sourceUrl).toBeUndefined();
    expect(packet.guideUrl).toMatch(/piece-0-guide\.mp4/);
    const input = buildPieceInput({ packet, model, pick, prompt: "Walk together", seed: 42, resolution: "480p", aspectRatio: "9:16", quality: "draft", recast: true, motionGuide: "fast", source: { durationSec: 10, width: 720, height: 1280, fps: 24 } }) as Record<string, unknown>;
    expect(JSON.stringify(input)).not.toMatch(/source\.mp4|prepared\.mp4|vocals-pitched/);
    expect(input.reference_video_urls).toEqual([expect.stringMatching(/piece-0-guide\.mp4/)]);
    expect(String(input.prompt)).toContain("motion only");
    expect(String(input.prompt)).toContain("Here:");
    expect(String(input.prompt)).toMatch(/Image 1 = Alice/);
    expect(String(input.prompt)).not.toContain("Continue the recast start frame");
    expect(packet.slots.filter((slot) => slot.role === "identity").every((slot) => slot.strength === 1)).toBe(true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
it("Recast pieces keep a bound still that is off screen this window", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-offscreen-"));
  try {
    const references = ["A", "B"].map((id) => ({ source: { type: "asset" as const, id }, role: "identity" as const, strength: 1 }));
    const map: IdentityMap = {
      version: 1,
      sourceAssetId: "source",
      sourceHash: "hash",
      analysisKey: "persons/hash",
      margin: 0.08,
      characters: references.map((reference, i) => ({ key: reference.source.id, name: ["Alice", "Bob"][i]!, references: [reference], embeddings: [[1, 0], [1, 0], [1, 0]] })),
      bindings: [{ personId: "P1", characterKey: "A" }, { personId: "P2", characterKey: "B" }],
      analysis: {
        version: 1,
        durationSec: 20,
        sampleFps: 8,
        modelHash: "model",
        persons: [
          { id: "P1", embeddings: [[1, 0]], visibleSec: 20, firstClearX: 0.2, clearFaceArea: 0.1, observations: [{ tSec: 0, box: [0.1, 0, 0.3, 1], faceBox: null, faceArea: 0.1, embedding: [1, 0], clothing: [], mask: "mask.png" }, { tSec: 10, box: [0.1, 0, 0.3, 1], faceBox: null, faceArea: 0.1, embedding: [1, 0], clothing: [], mask: "mask.png" }] },
          { id: "P2", embeddings: [[0, 1]], visibleSec: 8, firstClearX: 0.8, clearFaceArea: 0.1, observations: [{ tSec: 0, box: [0.7, 0, 0.9, 1], faceBox: null, faceArea: 0.1, embedding: [0, 1], clothing: [], mask: "mask.png" }] },
        ],
      },
    };
    const pick = { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
    const model = await loadRoleModel(createFakeProvider({ kind: "fal" }), pick);
    const repository = { getAsset: async (id: string) => ({ id, storageKey: id }) } as unknown as Repository;
    const storage = { put: async (key: string) => ({ key }) } as unknown as Storage;
    const packet = await preparePiecePacket({
      map,
      piece: { index: 1, startSec: 10, endSec: 20, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: true },
      references,
      model,
      pick,
      repository,
      storage,
      dataDir: directory,
      tmp: directory,
      jobId: "job",
      signal: new AbortController().signal,
      recast: true,
    });
    expect(packet.slots.filter((slot) => slot.role === "identity").map((slot) => slot.character)).toEqual([
      expect.stringContaining("Alice"),
      expect.stringContaining("presence unknown this window"),
    ]);
    expect(packet.thisSlice).toMatch(/presence unknown this window/);
    expect(packet.thisSlice).not.toMatch(/Bob is off screen this window/);
    map.analysis.persons[1]!.observations = [
      ...map.analysis.persons[1]!.observations,
      ...Array.from({ length: 80 }, (_, i) => ({ tSec: 10 + i / 8, box: [0, 0, 0, 0] as [number, number, number, number], faceBox: null, faceArea: 0, embedding: null, clothing: [], mask: "mask.png", presence: "absent" as const, kind: "instance" as const })),
    ];
    const absent = await preparePiecePacket({
      map,
      piece: { index: 1, startSec: 10, endSec: 20, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: true },
      references,
      model,
      pick,
      repository,
      storage,
      dataDir: directory,
      tmp: directory,
      jobId: "job",
      signal: new AbortController().signal,
      recast: true,
    });
    expect(absent.thisSlice).toMatch(/Bob is off screen this window/);
    expect(packet.unboundMap).toBe("");
  } finally { await rm(directory, { recursive: true, force: true }); }
});
it("Recast packets keep original cast order and occupancy, not source-track numbering", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-order-"));
  try {
    const references = ["brown", "beige"].map((id) => ({ source: { type: "asset" as const, id }, role: "identity" as const, strength: 1 }));
    const map: IdentityMap = {
      version: 1,
      sourceAssetId: "source",
      sourceHash: "hash",
      analysisKey: "persons/hash",
      margin: 0.08,
      characters: [
        { key: "brown", name: "Character 1", references: [references[0]!], embeddings: [[1, 0], [1, 0], [1, 0]] },
        { key: "beige", name: "Character 2", references: [references[1]!], embeddings: [[0, 1], [0, 1], [0, 1]] },
      ],
      bindings: [{ personId: "P1", characterKey: "beige" }, { personId: "P4", characterKey: "brown" }, { personId: "P7", characterKey: null }],
      analysis: {
        version: 1,
        durationSec: 21,
        sampleFps: 8,
        modelHash: "model",
        persons: [
          { id: "P1", embeddings: [[0, 1]], visibleSec: 21, firstClearX: 0.8, clearFaceArea: 0.03, observations: Array.from({ length: 56 }, (_, i) => ({ tSec: i / 8, box: [0.7, 0.1, 0.95, 0.9] as [number, number, number, number], faceBox: [0.75, 0.1, 0.9, 0.3] as [number, number, number, number], faceArea: 0.03, embedding: [0, 1], clothing: [], mask: "", presence: "observed" as const, kind: "face" as const })) },
          { id: "P4", embeddings: [[1, 0]], visibleSec: 21, firstClearX: 0.2, clearFaceArea: 0.02, observations: Array.from({ length: 56 }, (_, i) => ({ tSec: i / 8, box: [0.15, 0.2, 0.45, 0.85] as [number, number, number, number], faceBox: i / 8 >= 6.875 ? [0.2, 0.2, 0.35, 0.35] as [number, number, number, number] : null, faceArea: i / 8 >= 6.875 ? 0.02 : 0, embedding: i / 8 >= 6.875 ? [1, 0] : null, clothing: [], mask: "", presence: "observed" as const, kind: i / 8 >= 6.875 ? "face" as const : "instance" as const })) },
          { id: "P7", embeddings: [], visibleSec: 0.1, firstClearX: 0.5, clearFaceArea: 0, observations: [{ tSec: 20.875, box: [0.4, 0.2, 0.6, 0.8], faceBox: null, faceArea: 0, embedding: null, clothing: [], mask: "", presence: "observed" as const, kind: "face" as const }] },
        ],
      },
    };
    const pick = { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
    const model = await loadRoleModel(createFakeProvider({ kind: "fal" }), pick);
    const repository = { getAsset: async (id: string) => ({ id, storageKey: id }) } as unknown as Repository;
    const storage = { put: async (key: string) => ({ key }) } as unknown as Storage;
    const extra = { source: { type: "asset" as const, id: "spare" }, role: "identity" as const, strength: 1 };
    const packets = [];
    for (const index of [0, 1, 2]) {
      packets.push(await preparePiecePacket({
        map,
        piece: { index, startSec: index * 7, endSec: (index + 1) * 7, durationSec: 7, callSec: 7, overlapSec: 0, shotCut: false },
        references: [...references, extra],
        model,
        pick,
        repository,
        storage,
        dataDir: directory,
        tmp: directory,
        jobId: "job",
        signal: new AbortController().signal,
        recast: true,
      }));
    }
    for (const packet of packets) {
      expect(packet.slots.filter((slot) => slot.role === "identity").map((slot) => slot.character)).toEqual([
        expect.stringContaining("Character 1"),
        expect.stringContaining("Character 2"),
      ]);
      expect(packet.legend).toMatch(/Image 1: identity of Character 1/);
      expect(packet.legend).toMatch(/Image 2: identity of Character 2/);
      expect(packet.legend.indexOf("Character 1")).toBeLessThan(packet.legend.indexOf("Character 2"));
      expect(JSON.stringify(packet.slots)).not.toMatch(/spare|P7|extra cast/i);
    }
    expect(packets[0]!.legend).not.toContain("keep face and features");
    expect(packets[0]!.legend).toContain("all visible reference features and form");
    expect(packets[0]!.thisSlice).not.toMatch(/Character 1 is off screen/);
    expect(packets[0]!.thisSlice).toMatch(/Character 1 is .*% from the left/);
    expect(packets[0]!.thisSlice).toMatch(/Character 2 is .*% from the left/);
    const input = buildPieceInput({ packet: packets[0]!, model, pick, prompt: "Walk together", seed: null, resolution: "480p", aspectRatio: "9:16", quality: "draft", recast: true, motionGuide: "advanced-face" }) as Record<string, unknown>;
    expect(String(input.prompt)).toMatch(/Image 1 = Character 1/);
    expect(String(input.prompt)).toMatch(/Image 2 = Character 2/);
    expect(String(input.prompt)).not.toMatch(/Character 1 is off screen/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
it("Recast pieces refuse Kling O3 because it cannot take the guide", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-kling-"));
  try {
    const references = [{ source: { type: "asset" as const, id: "A" }, role: "identity" as const, strength: 1 }];
    const map: IdentityMap = { version: 1, sourceAssetId: "source", sourceHash: "hash", analysisKey: "persons/hash", margin: 0.08, characters: [{ key: "A", name: "Alice", references, embeddings: [[1, 0], [1, 0], [1, 0]] }], bindings: [{ personId: "P1", characterKey: "A" }], analysis: { version: 1, durationSec: 10, sampleFps: 8, modelHash: "model", persons: [{ id: "P1", embeddings: [[1, 0]], visibleSec: 10, firstClearX: 0.2, clearFaceArea: 0.1, observations: [{ tSec: 0, box: [0.1, 0, 0.3, 1], faceBox: null, faceArea: 0.1, embedding: [1, 0], clothing: [], mask: "mask.png" }] }] } };
    const pick = { provider: "fal" as const, id: "fal-ai/kling-video/o3/standard/reference-to-video", version: null };
    const model = await loadRoleModel(createFakeProvider({ kind: "fal" }), pick);
    const repository = { getAsset: async (id: string) => ({ id, storageKey: id }) } as unknown as Repository;
    const storage = { put: async (key: string) => ({ key }) } as unknown as Storage;
    await writeFile(join(directory, "slice.mp4"), new Uint8Array([1, 2, 3]));
    const packet = await preparePiecePacket({ map, piece: { index: 0, startSec: 0, endSec: 10, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: true }, references, model, pick, repository, storage, dataDir: directory, tmp: directory, jobId: "job", signal: new AbortController().signal, recast: true, sourcePiecePath: join(directory, "slice.mp4") });
    expect(() => buildPieceInput({ packet, model, pick, prompt: "Walk together", seed: null, resolution: "480p", aspectRatio: "9:16", quality: "draft", recast: true, motionGuide: "advanced-face" })).toThrow(/motion guide/i);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
it.each([true, false])("does not continue the previous frame across a source cut, recast=%s", async recast => {
  const pick = { provider: "fal" as const, id: "alibaba/wan-3.0/reference-to-video", version: null };
  const model = await loadRoleModel(createFakeProvider({ kind: "fal" }), pick);
  model.schema!.components!.schemas!.Input!.properties!.start_image = { type: "string", format: "uri" };
  const piece = { index: 1, startSec: 10, endSec: 20, durationSec: 10, callSec: 10, overlapSec: 0, shotCut: true, sourceCutOffsetsSec: [] };
  const packet = { piece, slots: [], legend: "", people: [], guideUrl: "https://files.example/guide.mp4", sourceUrl: "https://files.example/source.mp4" };
  const opts = { packet, model, pick, prompt: "Walk", seed: 42, resolution: "480p", aspectRatio: "16:9", quality: "draft" as const, recast, start: "https://files.example/previous.png" };
  const cut = buildPieceInput(opts) as Record<string, unknown>;
  expect(cut.start_image).toBeUndefined();
  expect(String(cut.prompt)).not.toContain("Continue the recast start frame");
  const continuous = buildPieceInput({ ...opts, packet: { ...packet, piece: { ...piece, shotCut: false } } }) as Record<string, unknown>;
  expect(continuous.start_image).toBe(opts.start);
});
