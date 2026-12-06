import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { capabilitiesFromSchema, type IdentityMap, type Repository, type Storage } from "@riff/core";
import { readFileChunks } from "../ffmpeg/files.js";
import { detectCutHints, freezePiecePlan, mediaProcess } from "./cuts.js";
it("detects a real scene cut and freezes two windows for any source-video enqueue", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-piece-cuts-"));
  try {
    const path = join(directory, "original.mp4");
    await mediaProcess(["-y", "-f", "lavfi", "-i", "color=red:s=32x32:r=16:d=10", "-f", "lavfi", "-i", "color=blue:s=32x32:r=16:d=10", "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]", "-map", "[v]", "-c:v", "libx264", path]);
    const hash = createHash("sha256"); for await (const bytes of readFileChunks(path)) hash.update(bytes);
    const map: IdentityMap = { version: 1, sourceAssetId: "source", sourceHash: hash.digest("hex"), analysisKey: "persons/frozen", analysis: { version: 1, durationSec: 20, sampleFps: 8, persons: [], modelHash: "model" }, characters: [], bindings: [], margin: 0.08 };
    const moving = { ...map, analysis: { ...map.analysis, persons: [{ id: "P1", observations: [4.875, 5].map((tSec, i) => ({ tSec, box: [i * 0.7, 0, i * 0.7 + 0.1, 0.1] as [number, number, number, number], faceBox: null, embedding: null, clothing: [], mask: "", faceArea: 0 })), embeddings: [], visibleSec: 1, firstClearX: 0, clearFaceArea: 0 }] } };
    const hints = await detectCutHints(path);
    expect(hints.shots.some(at => Math.abs(at - 10) < 0.1)).toBe(true);
    expect(hints.shots.some(at => Math.abs(at - 5) < 0.1)).toBe(false);
    const limits = capabilitiesFromSchema(null); limits.output = { min: 3, max: 10, step: 1, durations: [], resolutions: "none" }; limits.sourceClip = { min: 3, max: 10, totalMax: 10, count: 1, sizeMb: null, pxRange: null, minFps: null };
    const plan = await freezePiecePlan({ map: moving, caps: limits, durationSec: 20, references: [], dataDir: directory, repository: { getAsset: async () => ({ durationSec: 20, bytes: 1000, storageKey: "source" }) } as unknown as Repository, storage: { get: async () => ({ body: readFileChunks(path) }) } as unknown as Storage });
    expect(plan?.pieces.map(piece => piece.durationSec)).toEqual([10, 10]);
    expect(plan?.pieces[1]?.shotCut).toBe(true);
  } finally { await rm(directory, { recursive: true, force: true }); }
});
