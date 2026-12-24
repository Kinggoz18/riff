import type { AssetPart, AssetPlace, AssetProject, JobKind } from "./types.js";

export const ASSET_PARTS: readonly AssetPart[] = ["clip", "hd", "start", "end", "cast", "film", "film-hd"];
export const isAssetPart = (value: unknown): value is AssetPart => (ASSET_PARTS as readonly unknown[]).includes(value);

const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});
const id = (value: unknown): string | null => (typeof value === "string" && value ? value : null);

/**
 * Where the files a job makes belong, from what the job says it is for: a film's shot, its cast or its joined cut. Null for work
 * outside a film. A take made in Create names the project that was open, not a shot, so it belongs to no film.
 */
export function jobPlace(job: { kind: JobKind; payload: unknown }): AssetPlace | null {
  const row = record(job.payload);
  const cast = id(record(row.castSheet).projectId);
  if (job.kind === "image" && cast) return { projectId: cast, shotId: null, part: "cast" };
  if (job.kind === "stitch" || job.kind === "export") { const projectId = id(row.projectId); return projectId ? { projectId, shotId: null, part: row.quality === "final" ? "film-hd" : "film" } : null; }
  // An edit names its shot on the take it improves, or on the Planner step it is.
  const of = job.kind === "edit" ? (row.take ? record(row.take) : record(row.planner)) : row;
  const projectId = id(of.projectId), shotId = id(of.shotId);
  if (!projectId || !shotId) return null;
  if (job.kind === "image") return { projectId, shotId, part: row.shotPicture === "end" ? "end" : "start" };
  if (job.kind === "video") return { projectId, shotId, part: row.quality === "final" ? "hd" : "clip" };
  return job.kind === "edit" ? { projectId, shotId, part: "clip" } : null;
}

/** The file a job works on, where it makes another version of it: that version belongs where the first one does. */
export function jobSourceAsset(job: { kind: JobKind; payload: unknown }): string | null {
  return job.kind === "edit" || job.kind === "cutout" || job.kind === "trim" ? id(record(job.payload).assetId) : null;
}

/** One of a film's three newest files as a store reads it, with the film's counts beside it. A count may arrive as text. */
export type AssetProjectRow = { id: string; project_id: string; title: string; created_at: string; items: number | string; n: number | string; shots: number | string };
/** The films in such rows, which come film by film with the newest file first; the film with the newest file leads. */
export function assetProjectsFrom(rows: readonly AssetProjectRow[]): AssetProject[] {
  const films = new Map<string, AssetProject>();
  for (const row of rows) {
    const film = films.get(row.project_id) ?? { projectId: row.project_id, title: row.title, shots: Number(row.shots), items: Number(row.items), latestAt: row.created_at, pictures: [] };
    film.pictures.push(row.id); films.set(row.project_id, film);
  }
  const later = (a: string, b: string) => (a < b ? 1 : a > b ? -1 : 0);
  return [...films.values()].sort((a, b) => later(a.latestAt, b.latestAt) || later(a.projectId, b.projectId));
}
