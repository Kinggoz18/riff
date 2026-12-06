import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { boxTruncated, collapsePersonTracks, linkPersonFrame, PERSON_TRACKING_REVISION, type PersonAnalysis, type PersonObservation } from "@riff/core";
import { loadLandmarker, RECAST_SOURCE_LANDMARKER, type DetectedFace } from "../face-track/detector.js";
import { extractStills } from "../ffmpeg/stills.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { faceBox, openPersonVision, type PersonVision } from "./vision.js";
import modelFiles from "./model-files.json";

const MODEL_HASH = createHash("sha256").update(JSON.stringify(modelFiles)).digest("hex");
export type TrackVision = PersonVision & { detect: (path: string) => Promise<DetectedFace[]> };
let injected: ((dataDir: string) => Promise<TrackVision>) | null = null;
export function setPersonVisionForTests(factory: typeof injected): void {
  if (factory && process.env.VITEST !== "true") throw new Error("Person test inference is off.");
  injected = factory;
}

async function openVision(dataDir: string, recast?: boolean): Promise<TrackVision> {
  if (injected) return injected(dataDir);
  const detector = await loadLandmarker(dataDir, recast ? RECAST_SOURCE_LANDMARKER : undefined);
  let vision: PersonVision | null = null;
  const get = async () => vision ??= await openPersonVision(dataDir);
  return { detect: path => detector.detect(path), embed: async (...args) => (await get()).embed(...args), close: async () => { await vision?.close(); await detector.close(); } };
}

/** Face boxes and embeddings span the source. A completed manifest is immutable and reusable. */
async function trackPersonsLocal(opts: { path: string; dataDir: string; directory: string; sourceHash: string; signal?: AbortSignal; fps?: number; recast?: boolean }): Promise<PersonAnalysis> {
  await mkdir(opts.directory, { recursive: true });
  const manifest = join(opts.directory, "persons.json");
  try {
    const saved = JSON.parse(await readFile(manifest, "utf8")) as PersonAnalysis & { sourceHash: string };
    if (saved.sourceHash === opts.sourceHash && saved.modelHash === MODEL_HASH && (!opts.recast || saved.trackingRevision === PERSON_TRACKING_REVISION)) {
      const persons = collapsePersonTracks(saved.persons);
      if (persons.length === saved.persons.length) return saved;
      const next = { ...saved, persons };
      await writeFile(`${manifest}.part`, JSON.stringify(next));
      await rename(`${manifest}.part`, manifest);
      return next;
    }
  } catch { /* No complete local analysis yet. */ }
  const probe = await probeMedia(opts.path);
  if (!probe.durationSec) throw new Error("The source has no duration.");
  const fps = Math.min(opts.fps ?? 8, probe.fps ?? 8);
  const framesDir = join(opts.directory, "frames");
  await rm(framesDir, { recursive: true, force: true });
  const frames = await extractStills({ inputPath: opts.path, outputDir: framesDir, fps, maxFrames: Math.max(1, Math.ceil(probe.durationSec * fps)), maxSide: 960 });
  const vision = await openVision(opts.dataDir, opts.recast);
  const analysis: PersonAnalysis = { version: 1, modelHash: MODEL_HASH, durationSec: probe.durationSec, sampleFps: fps, persons: [], trackingRevision: opts.recast ? PERSON_TRACKING_REVISION : undefined };
  try {
    for (let frame = 0; frame < frames.length; frame++) {
      opts.signal?.throwIfAborted();
      const tSec = frame / fps;
      const path = frames[frame]!;
      const faces = (await vision.detect(path)).sort((a, b) => a.x - b.x);
      const observations: PersonObservation[] = [];
      const banks: number[][][] = [];
      for (const face of faces) {
        const bank = await vision.embed(path, face);
        banks.push(bank);
        const box = faceBox(face);
        observations.push({ tSec, box, faceBox: box, faceArea: (box[2] - box[0]) * (box[3] - box[1]), embedding: bank[0] ?? null, clothing: [], mask: "", ...(opts.recast ? { presence: "observed" as const, kind: "face" as const, truncated: boxTruncated(box) } : {}) });
      }
      linkPersonFrame(analysis.persons, observations, Math.min(1 / fps, Math.max(0, probe.durationSec - tSec)));
      observations.forEach((observation, index) => {
        const person = analysis.persons.find(row => row.observations.includes(observation));
        for (const value of banks[index]!.slice(1)) if (person && person.embeddings.length < 5) person.embeddings.push(value);
      });
    }
  } finally { await vision.close(); }
  analysis.persons = collapsePersonTracks(analysis.persons);
  await writeFile(`${manifest}.part`, JSON.stringify({ ...analysis, sourceHash: opts.sourceHash }));
  await rename(`${manifest}.part`, manifest);
  return analysis;
}

const analyses = new Map<string, Promise<PersonAnalysis>>();
export async function trackPersons(opts: Parameters<typeof trackPersonsLocal>[0]): Promise<PersonAnalysis> {
  if (opts.signal) return trackPersonsLocal(opts);
  const key = `${opts.directory}:${opts.sourceHash}:${MODEL_HASH}:${opts.recast ? `recast:${PERSON_TRACKING_REVISION}` : "source"}`;
  let pending = analyses.get(key);
  if (!pending) { pending = trackPersonsLocal(opts).finally(() => analyses.delete(key)); analyses.set(key, pending); }
  return JSON.parse(JSON.stringify(await pending)) as PersonAnalysis;
}
