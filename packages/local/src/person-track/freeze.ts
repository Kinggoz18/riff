import { createHash, randomBytes } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile, link, unlink, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bindPersonMap, castGroups, collapsePersonTracks, compactIdentityMap, invalidInput, mergeOccupancy, PERSON_TRACKING_REVISION, syntheticSubject, type IdentityMap, type OccupancyManifest, type PersonAnalysis, type ReferenceUse, type Repository, type Storage, type VideoPieces } from "@riff/core";
import { readFileChunks, writeObjectFile } from "../ffmpeg/files.js";
import { probeMedia } from "../ffmpeg/poster.js";
import { loadLandmarker } from "../face-track/detector.js";
import { openPersonVision, faceBox } from "./vision.js";
import { trackPersons } from "./tracks.js";
import { freezeReferenceUses, sameFrozenReferences } from "../jobs/library-api.js";

const analysisFingerprint = (analysis: PersonAnalysis) => createHash("sha256").update(JSON.stringify({ version: analysis.version, durationSec: analysis.durationSec, sampleFps: analysis.sampleFps, modelHash: analysis.modelHash, trackingRevision: analysis.trackingRevision, persons: analysis.persons })).digest("hex");
export function occupancyFileName(hash: string): string {
  return `occupancy-${hash}.json`;
}
export function occupancyFingerprint(occupancy: OccupancyManifest): string {
  return createHash("sha256").update(JSON.stringify({
    sourceHash: occupancy.sourceHash,
    trackingRevision: occupancy.trackingRevision,
    sampleFps: occupancy.sampleFps,
    durationSec: occupancy.durationSec,
    analysisHash: occupancy.analysisHash ?? "",
    maskHash: occupancy.maskHash ?? "",
    samples: occupancy.samples,
  })).digest("hex");
}
export async function readOccupancyByHash(dataDir: string, analysisKey: string, occupancyHash: string, sourceHash: string, analysisHash?: string): Promise<OccupancyManifest | null> {
  try {
    const saved = JSON.parse(await readFile(join(dataDir, analysisKey, occupancyFileName(occupancyHash)), "utf8")) as OccupancyManifest;
    if (saved.sourceHash !== sourceHash || saved.trackingRevision !== PERSON_TRACKING_REVISION) return null;
    if (analysisHash && saved.analysisHash && saved.analysisHash !== analysisHash) return null;
    if (occupancyFingerprint(saved) !== occupancyHash) return null;
    return saved;
  } catch {
    return null;
  }
}
export function pieceTimeoutMultiplier(durationSec: number): number {
  return Math.max(1, Math.ceil(Math.max(0, durationSec) / 8));
}
export function stableJobSeed(id: string): number {
  let n = 2166136261;
  for (let i = 0; i < id.length; i++) n = Math.imul(n ^ id.charCodeAt(i), 16777619);
  return (n >>> 0) % 2_147_483_647;
}
/** Prefer a map that already bound occupancy so recovery and HD do not fall back to a pre-attachment snapshot. */
export function occupancyBoundMap(...maps: Array<IdentityMap | undefined | null>): IdentityMap | undefined {
  const present = maps.filter((map): map is IdentityMap => Boolean(map));
  return present.find((map) => Boolean(map.occupancyHash)) ?? present[0];
}
export function plannedPiecesFrom(payload: { piecePlan?: VideoPieces; identityMap?: IdentityMap; seed?: number | null; referenceSnapshot?: { identityMap?: IdentityMap } }, checkpoint: unknown): { piecePlan?: VideoPieces; identityMap?: IdentityMap; seed: number | null } {
  const row = checkpoint && typeof checkpoint === "object" && !Array.isArray(checkpoint) ? checkpoint as { piecePlan?: VideoPieces; identityMap?: IdentityMap; seed?: number | null; videoPieces?: { plan?: VideoPieces; map?: IdentityMap } } : {};
  return {
    piecePlan: payload.piecePlan ?? row.piecePlan ?? row.videoPieces?.plan,
    identityMap: occupancyBoundMap(payload.identityMap, payload.referenceSnapshot?.identityMap, row.identityMap, row.videoPieces?.map),
    seed: payload.seed ?? row.seed ?? null,
  };
}
export async function writeOccupancyManifest(dataDir: string, analysisKey: string, occupancy: OccupancyManifest): Promise<{ occupancy: OccupancyManifest; occupancyHash: string; occupancyKey: string }> {
  const occupancyHash = occupancyFingerprint(occupancy);
  const occupancyKey = join(analysisKey, occupancyFileName(occupancyHash));
  await mkdir(join(dataDir, analysisKey), { recursive: true });
  const path = join(dataDir, occupancyKey);
  const tmp = `${path}.${randomBytes(8).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(occupancy));
  try {
    try {
      await link(tmp, path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      let saved: OccupancyManifest | null = null;
      try {
        saved = JSON.parse(await readFile(path, "utf8")) as OccupancyManifest;
      } catch {
        saved = null;
      }
      if (!saved || occupancyFingerprint(saved) !== occupancyHash) {
        await rename(tmp, path);
      }
    }
  } finally {
    await unlink(tmp).catch(() => undefined);
  }
  const saved = JSON.parse(await readFile(path, "utf8")) as OccupancyManifest;
  if (occupancyFingerprint(saved) !== occupancyHash || saved.sourceHash !== occupancy.sourceHash || saved.trackingRevision !== PERSON_TRACKING_REVISION) {
    throw invalidInput("The frozen occupancy file changed.", "Start a new take.");
  }
  return { occupancy: saved, occupancyHash, occupancyKey };
}

export async function hydrateIdentityMap(map: IdentityMap, dataDir: string): Promise<IdentityMap> {
  if (!map.sourceAssetId || !map.analysis.persons.length || map.analysis.persons.some(person => person.observations.length)) return map;
  let saved: PersonAnalysis & { sourceHash: string };
  try { saved = JSON.parse(await readFile(join(dataDir, map.analysisKey, "persons.json"), "utf8")); }
  catch { throw invalidInput("The frozen person tracking files are missing.", "Restore the local tracking files, or start a new take."); }
  if (saved.sourceHash !== map.sourceHash || saved.modelHash !== map.analysis.modelHash || (map.analysisHash && analysisFingerprint(saved) !== map.analysisHash)) throw invalidInput("The frozen person tracking changed.", "Start a new take.");
  let occupancy: OccupancyManifest | null = null;
  if (map.occupancyHash) {
    occupancy = await readOccupancyByHash(dataDir, map.analysisKey, map.occupancyHash, map.sourceHash, map.analysisHash);
    if (!occupancy) throw invalidInput("The frozen occupancy file is missing.", "Restore the local tracking files, or start a new take.");
  }
  const persons = mergeOccupancy(saved.persons, occupancy);
  return { ...map, analysis: { ...map.analysis, trackingRevision: saved.trackingRevision, persons: map.analysis.persons.map(person => ({ ...person, observations: persons.find(row => row.id === person.id)?.observations ?? [] })) } };
}
export function queuedIdentityPayload<T extends { identityMap?: IdentityMap; referenceSnapshot?: import("@riff/core").ReferenceSnapshot }>(payload: T): T {
  if (!payload.identityMap) return payload;
  const map = compactIdentityMap(payload.identityMap);
  return JSON.parse(JSON.stringify({ ...payload, ...(payload.referenceSnapshot ? { identityMap: undefined, referenceSnapshot: { ...payload.referenceSnapshot, identityMap: map } } : { identityMap: map }) })) as T;
}

/** Frozen bytes and banks survive resume, redo and a change of model syntax. */
export async function freezeIdentityMap(opts: { sourceAssetId?: string | null; durationSec: number; references: ReferenceUse[]; saved?: IdentityMap; repository: Repository; storage: Storage; dataDir: string; ownerId: string; recast?: boolean }): Promise<IdentityMap> {
  const references = await freezeReferenceUses({ ...opts, uses: opts.references, cap: Number.MAX_SAFE_INTEGER });
  if (opts.saved) {
    if (opts.saved.sourceAssetId !== (opts.sourceAssetId ?? null)) throw invalidInput("The frozen source changed.", "Start a new take.");
    if (!sameFrozenReferences(references.filter(use => use.role === "identity"), opts.saved.characters.flatMap(character => character.references))) throw invalidInput("The frozen cast changed.", "Start a new take.");
    return hydrateIdentityMap(opts.saved, opts.dataDir);
  }
  const temporary = await mkdtemp(join(tmpdir(), "riff-person-freeze-"));
  try {
    let sourceHash = "", analysisKey = "";
    let analysis: import("@riff/core").PersonAnalysis = { version: 1, durationSec: opts.durationSec, sampleFps: 8, persons: [], modelHash: "" };
    if (opts.sourceAssetId) {
      const source = await opts.repository.getAsset(opts.sourceAssetId);
      if (!source || source.ownerId !== opts.ownerId) throw invalidInput("The source clip was not found.", "Attach it again.");
      const path = join(temporary, "source.mp4");
      await writeObjectFile(opts.storage, source.storageKey, path);
      const sourceProbe = await probeMedia(path);
      const pictureDuration = sourceProbe.videoDurationSec ?? sourceProbe.durationSec;
      if (pictureDuration === null || opts.durationSec - pictureDuration > 0.5 + 0.000001) throw invalidInput(`The source cannot cover ${opts.durationSec} s; it has ${pictureDuration ?? 0} s of picture.`, "Use a longer source clip.");
      const hash = createHash("sha256"); for await (const bytes of readFileChunks(path)) hash.update(bytes);
      sourceHash = hash.digest("hex"); analysisKey = opts.recast ? `persons/recast/${PERSON_TRACKING_REVISION}/${sourceHash}` : `persons/${sourceHash}`;
      const directory = join(opts.dataDir, analysisKey); await mkdir(directory, { recursive: true });
      analysis = await trackPersons({ path, directory, dataDir: opts.dataDir, sourceHash, recast: opts.recast });
      const collapsed = collapsePersonTracks(analysis.persons);
      if (collapsed.length !== analysis.persons.length) {
        analysis = { ...analysis, persons: collapsed };
        await writeFile(join(directory, "persons.json"), JSON.stringify({ ...analysis, sourceHash }));
      }
    }
    const characters = [];
    const groups = castGroups(references);
    if (groups.length) {
      const detector = await loadLandmarker(opts.dataDir);
      let vision: Awaited<ReturnType<typeof openPersonVision>> | null = null;
      try {
        vision = await openPersonVision(opts.dataDir);
        for (const group of groups) {
          const embeddings: number[][] = [];
          for (const use of group.references) {
            const asset = await opts.repository.getAsset(use.source.id);
            if (!asset || asset.ownerId !== opts.ownerId) throw invalidInput("A character reference was not found.", "Attach it again.");
            const path = join(temporary, `character-${characters.length}-${embeddings.length}.png`);
            await writeObjectFile(opts.storage, asset.storageKey, path);
            const faces = (await detector.detect(path)).sort((a, b) => { const area = (face: typeof a) => { const box = faceBox(face); return (box[2] - box[0]) * (box[3] - box[1]); }; return area(b) - area(a) || a.x - b.x; });
            if (faces[0]) embeddings.push(...await vision.embed(path, faces[0]));
            if (embeddings.length >= 5) break;
          }
          characters.push({ ...group, embeddings: embeddings.slice(0, 5) });
        }
      } finally { await vision?.close(); await detector.close(); }
    }
    if (!opts.sourceAssetId) analysis.persons = characters.map((character, index) => ({ id: `P${index + 1}`, embeddings: character.embeddings, observations: [], visibleSec: opts.durationSec, firstClearX: index, clearFaceArea: 0 }));
    else if (opts.recast && analysis.persons.length === 0 && groups.length) {
      analysis = { ...analysis, persons: [syntheticSubject(analysis.durationSec || opts.durationSec, analysis.sampleFps || 8)] };
      if (analysisKey) {
        const directory = join(opts.dataDir, analysisKey);
        await mkdir(directory, { recursive: true });
        await writeFile(join(directory, "persons.json"), JSON.stringify({ ...analysis, sourceHash }));
      }
    }
    return bindPersonMap({ analysisHash: analysisFingerprint(analysis), sourceAssetId: opts.sourceAssetId ?? null, sourceHash, analysisKey, analysis, characters }, { allowFaceless: opts.recast === true });
  } finally { await rm(temporary, { recursive: true, force: true }); }
}

export async function freezeLongVideoIdentity(opts: Parameters<typeof freezeIdentityMap>[0] & { limits: import("@riff/core").ModelCapabilities }): Promise<IdentityMap | undefined> {
  const source = opts.sourceAssetId ? await opts.repository.getAsset(opts.sourceAssetId) : null;
  const total = Math.max(opts.durationSec, source?.durationSec ?? 0);
  const maximum = Math.min(opts.limits.output.max ?? Infinity, ...(source ? [opts.limits.sourceClip.max ?? Infinity, opts.limits.sourceClip.totalMax ?? Infinity, opts.limits.sourceClip.sizeMb ? total * opts.limits.sourceClip.sizeMb * 1_000_000 * 0.95 / source.bytes : Infinity] : []));
  if (total <= maximum && !opts.saved && !opts.recast) return undefined;
  return freezeIdentityMap({ ...opts, durationSec: total });
}
