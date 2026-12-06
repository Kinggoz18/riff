import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ReferenceUse, Repository, Storage } from "@riff/core";
import { freezeIdentityMap } from "../person-track/freeze.js";
import { previewRecastPairing } from "./recast-pairing.js";

// Three people in the clip: P2 is seen longest, P1 and P3 for less. Each has a small face early and a clearer one later.
// Each person has their own face (a different direction), so the three are never taken for one.
const own = (i: number) => [1, 2, 3].map(n => (n === i ? 1 : 0));
const seen = (tSec: number, x: number, size: number, i = 1) => ({ tSec, box: [x - size, 0.2, x + size, 0.2 + size * 2], faceBox: [x - size, 0.2, x + size, 0.2 + size * 2], faceArea: size * size * 4, embedding: own(i), clothing: [], mask: "" });
vi.mock("../ffmpeg/poster.js", () => ({ probeMedia: async () => ({ durationSec: 20, videoDurationSec: 20 }) }));
vi.mock("../face-track/detector.js", () => ({ loadLandmarker: vi.fn(async () => ({ detect: async () => [{ x: 0.2, y: 0.2, landmarks: [] }], close: async () => {} })) }));
vi.mock("../person-track/vision.js", () => ({ faceBox: () => [0, 0, 0.2, 0.2], openPersonVision: async () => ({ embed: async () => Array.from({ length: 3 }, () => [1, 0]), close: async () => {} }) }));
vi.mock("../person-track/tracks.js", () => ({ trackPersons: vi.fn(async () => ({ version: 1, durationSec: 20, sampleFps: 8, modelHash: "model", trackingRevision: "presence-2", persons: [1, 2, 3].map(i => ({ id: `P${i}`, visibleSec: i === 2 ? 20 : 10 - i, clearFaceArea: 0.1, firstClearX: i / 4, embeddings: [own(i), own(i), own(i)], observations: [seen(i, i / 4, 0.02, i), seen(i + 0.5, i / 4, 0.05, i)] })) })) }));
// The cut-out is not made for real: the file written is the command, so a test can read which moment and place was cut.
vi.mock("../person-track/cuts.js", async (original) => ({ ...(await original<typeof import("../person-track/cuts.js")>()), mediaProcess: vi.fn(async (args: string[]) => { await writeFile(args.at(-1)!, args.join(" ")); }) }));

const repository = { getAsset: async (id: string) => ({ id, ownerId: "owner", storageKey: id, durationSec: 20 }) } as unknown as Repository;
const storage = { get: async () => ({ body: (async function* () { yield new Uint8Array([1, 2, 3]); })() }) } as unknown as Storage;
const cast = (ids: string[]): ReferenceUse[] => ids.map(id => ({ source: { type: "asset", id }, role: "identity", strength: 1 }));
const command = (face: string | null) => Buffer.from((face ?? "").split(",")[1] ?? "", "base64").toString("utf8");
let dataDir = "";
beforeEach(async () => { dataDir = await mkdtemp(join(tmpdir(), "riff-pairing-")); });
afterEach(async () => { await rm(dataDir, { recursive: true, force: true }); });

it("shows, for each character in cast order, the person the take will bind to it, at their clearest moment", async () => {
  const references = cast(["A", "B"]);
  const { rows } = await previewRecastPairing({ ownerId: "owner", sourceAssetId: "source", references, repository, storage, dataDir });
  // The invariant: what is shown is what the take makes. The take binds with this same call when it starts.
  const map = await freezeIdentityMap({ ownerId: "owner", dataDir, repository, storage, durationSec: 20, sourceAssetId: "source", recast: true, references });
  expect(rows.map(row => row.key)).toEqual(map.characters.map(character => character.key));
  for (const [index, row] of rows.entries()) {
    const personId = map.bindings.find(binding => binding.characterKey === row.key)!.personId;
    const person = Number(personId.slice(1));
    expect(row.found).toBe(true);
    expect(row.face).toMatch(/^data:image\/jpeg;base64,/);
    // The clearer of the person's two faces, not the first: at i + 0.5 s.
    expect(command(row.face), `row ${index}`).toContain(`-ss ${person + 0.5} `);
  }
  // Only the people seen longest are paired, left to right: P1 then P2; P3 is left alone.
  expect(rows.map(row => map.bindings.find(binding => binding.characterKey === row.key)!.personId)).toEqual(["P1", "P2"]);
});

it("swapping the cast order swaps who becomes whom, which is how the person changes it", async () => {
  const first = await previewRecastPairing({ ownerId: "owner", sourceAssetId: "source", references: cast(["A", "B"]), repository, storage, dataDir });
  const swapped = await previewRecastPairing({ ownerId: "owner", sourceAssetId: "source", references: cast(["B", "A"]), repository, storage, dataDir });
  // The moment and the place cut from the clip, without the folder the picture was written in.
  const face = (rows: typeof first.rows, key: string) => /-ss \S+ .*-vf (\S+)/.exec(command(rows.find(row => row.key === key)!.face))!.slice(0, 2).join(" ").replace(/-i \S+ /, "");
  expect(face(first.rows, "asset:A")).not.toBe(face(first.rows, "asset:B"));
  expect(face(swapped.rows, "asset:A")).toBe(face(first.rows, "asset:B"));
  expect(face(swapped.rows, "asset:B")).toBe(face(first.rows, "asset:A"));
});

it("says when a character has no one to replace, and never fails for a missing picture", async () => {
  const { trackPersons } = await import("../person-track/tracks.js");
  vi.mocked(trackPersons).mockResolvedValueOnce({ version: 1, durationSec: 20, sampleFps: 8, modelHash: "model", trackingRevision: "presence-2", persons: [{ id: "P1", visibleSec: 20, clearFaceArea: 0.1, firstClearX: 0.5, embeddings: [[1, 0], [1, 0], [1, 0]], observations: [seen(1, 0.5, 0.05)] }] } as never);
  const { rows } = await previewRecastPairing({ ownerId: "owner", sourceAssetId: "source", references: cast(["A", "B"]), repository, storage, dataDir });
  expect(rows.map(row => row.found)).toEqual([true, false]);
  expect(rows[1]!.face).toBeNull();
  const { mediaProcess } = await import("../person-track/cuts.js");
  vi.mocked(mediaProcess).mockRejectedValueOnce(new Error("no frame"));
  const again = await previewRecastPairing({ ownerId: "owner", sourceAssetId: "source", references: cast(["A"]), repository, storage, dataDir });
  expect(again.rows).toEqual([{ key: "asset:A", name: expect.any(String), face: null, found: true }]);
});

it("refuses a clip that is not the person's own", async () => {
  await expect(previewRecastPairing({ ownerId: "someone-else", sourceAssetId: "source", references: cast(["A", "B"]), repository, storage, dataDir })).rejects.toMatchObject({ message: "The source clip was not found." });
});
