import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { bindPersonMap, checkRecastPieceIdentities, compactIdentityMap, PERSON_TRACKING_REVISION } from "@riff/core";
import { mediaProcess } from "./cuts.js";
import { hydrateIdentityMap, plannedPiecesFrom } from "./freeze.js";
import { attachRecastOccupancy } from "./occupancy.js";

it("attaches occupancy from a mask video and keeps that hash through recovery", async () => {
  const directory = await mkdtemp(join(tmpdir(), "riff-occupancy-attach-"));
  try {
    const analysisKey = `persons/recast/${PERSON_TRACKING_REVISION}/mask`;
    await mkdir(join(directory, analysisKey), { recursive: true });
    const maskPath = join(directory, "mask.mp4");
    await mediaProcess([
      "-y",
      "-f",
      "lavfi",
      "-i",
      "color=c=black:s=64x64:r=8:d=2",
      "-vf",
      "geq=lum='if(gt(X,8)*lt(X,28)*gt(Y,8)*lt(Y,56),255,0)':cb=128:cr=128,format=gray",
      "-c:v",
      "libx264",
      "-pix_fmt",
      "yuv420p",
      maskPath,
    ]);
    const person = {
      id: "P1",
      embeddings: [[1, 0]],
      visibleSec: 2,
      firstClearX: 0.28,
      clearFaceArea: 0.04,
      observations: Array.from({ length: 16 }, (_, i) => ({
        tSec: i / 8,
        box: [0.12, 0.12, 0.44, 0.88] as [number, number, number, number],
        faceBox: [0.16, 0.16, 0.3, 0.32] as [number, number, number, number],
        embedding: [1, 0],
        clothing: [],
        mask: "",
        faceArea: 0.04,
        presence: "observed" as const,
        kind: "face" as const,
      })),
    };
    const analysis = { version: 1 as const, modelHash: "model", durationSec: 2, sampleFps: 8, trackingRevision: PERSON_TRACKING_REVISION, persons: [person] };
    await writeFile(join(directory, analysisKey, "persons.json"), JSON.stringify({ ...analysis, sourceHash: "mask" }));
    const map = bindPersonMap({
      sourceAssetId: "source",
      sourceHash: "mask",
      analysisKey,
      analysis: { ...analysis, persons: [{ ...person, observations: [] }] },
      characters: [{ key: "0", name: "0", references: [], embeddings: [[1, 0], [1, 0], [1, 0]] }],
    });
    const attached = await attachRecastOccupancy({ map: { ...map, analysis: { ...map.analysis, persons: [person] } }, maskPath, dataDir: directory, tmp: join(directory, "tmp") });
    expect(attached.occupancyHash).toBeTruthy();
    const compact = compactIdentityMap(attached);
    const planned = plannedPiecesFrom(
      { identityMap: compactIdentityMap(map) },
      { identityMap: compactIdentityMap(map), videoPieces: { map: compact } },
    );
    expect(planned.identityMap?.occupancyHash).toBe(attached.occupancyHash);
    const recovered = await hydrateIdentityMap(planned.identityMap!, directory);
    const piece = { index: 0, startSec: 0, endSec: 2, durationSec: 2, callSec: 2, overlapSec: 0, shotCut: false };
    const first = checkRecastPieceIdentities(attached, piece, attached.analysis);
    const again = checkRecastPieceIdentities(recovered, piece, attached.analysis);
    expect(again.decision).toEqual(first.decision);
    expect(recovered.occupancyHash).toBe(attached.occupancyHash);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}, 30_000);
