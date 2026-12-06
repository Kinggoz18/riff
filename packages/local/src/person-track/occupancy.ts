import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { associateOccupancy, invalidInput, mergeOccupancy, type IdentityMap } from "@riff/core";
import { extractStills } from "../ffmpeg/stills.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { peopleBoxes, readGray } from "../recast/mask-stats.js";
import { readFileChunks } from "../ffmpeg/files.js";
import { hydrateIdentityMap, readOccupancyByHash, writeOccupancyManifest } from "./freeze.js";

async function hashFile(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of readFileChunks(path)) hash.update(chunk);
  return hash.digest("hex");
}

/** Attach people-mask instances onto frozen Recast tracks. Face-only manifests stay untouched. */
export async function attachRecastOccupancy(opts: {
  map: IdentityMap;
  maskPath: string;
  dataDir: string;
  tmp: string;
  signal?: AbortSignal;
}): Promise<IdentityMap> {
  if (opts.map.occupancyHash) {
    const occupancy = await readOccupancyByHash(opts.dataDir, opts.map.analysisKey, opts.map.occupancyHash, opts.map.sourceHash, opts.map.analysisHash);
    if (!occupancy) throw invalidInput("The frozen occupancy file is missing.", "Restore the local tracking files, or start a new take.");
    const base = opts.map.analysis.persons.some((person) => person.observations.length) ? opts.map : await hydrateIdentityMap(opts.map, opts.dataDir);
    return {
      ...base,
      occupancyHash: opts.map.occupancyHash,
      occupancyKey: opts.map.occupancyKey,
      analysis: { ...base.analysis, persons: mergeOccupancy(base.analysis.persons, occupancy) },
    };
  }
  const probe = await probeMedia(opts.maskPath);
  const durationSec = probe.durationSec ?? opts.map.analysis.durationSec;
  const fps = opts.map.analysis.sampleFps || 8;
  const still = !durationSec || durationSec <= 0.2;
  const framesDir = join(opts.tmp, "occupancy-frames");
  await mkdir(framesDir, { recursive: true });
  const paths = still
    ? [opts.maskPath]
    : await extractStills({
        inputPath: opts.maskPath,
        outputDir: framesDir,
        fps,
        maxFrames: Math.max(1, Math.ceil(durationSec * fps)),
        maxSide: 960,
      });
  if (paths.length < 2 && !still) return opts.map;
  if (still) return opts.map;
  const frames = [];
  for (let i = 0; i < paths.length; i++) {
    opts.signal?.throwIfAborted();
    const gray = await readGray(paths[i]!);
    frames.push({ tSec: i / fps, boxes: peopleBoxes(gray.pixels, gray.width, gray.height) });
  }
  const occupancy = associateOccupancy(opts.map.analysis.persons, frames, {
    sampleFps: fps,
    durationSec: opts.map.analysis.durationSec,
    sourceHash: opts.map.sourceHash,
    analysisHash: opts.map.analysisHash,
    maskHash: await hashFile(opts.maskPath),
  });
  if (!occupancy.samples.some((row) => row.presence === "observed" || row.presence === "predicted")) return opts.map;
  const persisted = await writeOccupancyManifest(opts.dataDir, opts.map.analysisKey, occupancy);
  return {
    ...opts.map,
    occupancyHash: persisted.occupancyHash,
    occupancyKey: persisted.occupancyKey,
    analysis: { ...opts.map.analysis, persons: mergeOccupancy(opts.map.analysis.persons, persisted.occupancy) },
  };
}
