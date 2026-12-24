import { AVATAR_SHEET_LAYOUT, castBakePrompt, standsLikeAPerson, invalidInput, parseWorld, remakeLine, NO_BRAND_LINE, type PictureFault, type ImagePayload, type ImageResult, type Job, type JobQueue, type HashFactory, type Repository, type CastItem, type Clock } from "@riff/core";
import type { SettingsStore } from "../settings/settings-store.js";
import type { SecretBox } from "../secrets/secrets.js";
import { enqueueImageJob } from "./image-api.js";
import { findPlannerProject } from "./plan-api.js";

/** People and creatures Riff can picture. A product is always the person's own photo. */
const PICTURED = new Set<CastItem["kind"]>(["person", "creature"]);

/** A plan writes everyone in it as a person; what is written about them says whether they are one. */
const isBeing = (item: Pick<CastItem, "name" | "description">) => !standsLikeAPerson({ kind: "person", name: item.name, description: item.description });

/**
 * The words for one cast picture: the avatar creator's own sheet (the face close up beside the whole person, on the
 * built-in sheet layout), with this person's look. Every later shot can match both views. A creature gets the same two
 * views of its own body.
 */
export function castSheetPrompt(item: Pick<CastItem, "name" | "description">): string {
  return castBakePrompt(item.description, isBeing(item));
}

/** The built-in sheet layout every person's cast picture is drawn on, as avatars are. */
export const CAST_SHEET_LAYOUT_USE = { source: { type: "reference" as const, id: AVATAR_SHEET_LAYOUT.sourceId }, role: "scene" as const, strength: 1 };

/** Whether someone's cast picture is drawn from words alone; a person's is drawn on the sheet layout, a picture that is sent. */
export const sheetFromWords = isBeing;

/** Cast items that still need a picture. */
export function castWithoutPictures(cast: readonly CastItem[]): CastItem[] {
  return cast.filter((item) => PICTURED.has(item.kind) && !item.references.length && !item.missing);
}

/**
 * One cast picture per person without one. Each is an ordinary still job tagged with its cast item, made in the project's look,
 * and bound to that person when it succeeds (`bindCastSheet`).
 */
export async function enqueueCastSheets(opts: {
  ownerId: string;
  projectId?: string;
  castIds?: string[];
  /** Make the missing shot pictures after these cast pictures. */
  thenPictures?: boolean;
  /** The shots those pictures are for, when not every shot. */
  shotIds?: readonly string[];
  groupId: string;
  queue: JobQueue;
  settings: SettingsStore;
  secrets: SecretBox;
  repository: Repository;
  hash: HashFactory;
  clock?: Clock;
}): Promise<Job<ImagePayload>[]> {
  const project = await findPlannerProject(opts.repository, opts.ownerId, opts.projectId);
  if (!project) throw invalidInput("Plan the shots first.", "");
  const memory = project.world.memory ?? parseWorld(project.world).memory!;
  const wanted = castWithoutPictures(memory.cast).filter((item) => !opts.castIds?.length || opts.castIds.includes(item.id));
  if (!wanted.length) throw invalidInput("Every person in the cast has a picture.", "");
  const jobs: Job<ImagePayload>[] = [];
  for (const item of wanted) jobs.push(await sheetJob(opts, project.id, memory, item, opts.thenPictures === true ? { shotIds: opts.shotIds } : null));
  return jobs;
}

type SheetOpts = Pick<Parameters<typeof enqueueCastSheets>[0], "ownerId" | "groupId" | "queue" | "settings" | "secrets" | "repository" | "hash" | "clock">;

function sheetJob(opts: SheetOpts, projectId: string, memory: NonNullable<ReturnType<typeof parseWorld>["memory"]>, item: CastItem, thenPictures: { shotIds?: readonly string[] } | null, again?: { replaces: string; priorFaults: PictureFault[] }) {
  return enqueueImageJob({
    ownerId: opts.ownerId,
    body: {
      prompt: castSheetPrompt(item),
      rules: [...(again ? [remakeLine(again.priorFaults)] : []), NO_BRAND_LINE],
      check: { kind: "sheet", people: isBeing(item) ? 0 : 1 },
      ...(again ? { replaces: again.replaces, priorFaults: again.priorFaults } : {}),
      useAs: "sheet",
      references: isBeing(item) ? [] : [CAST_SHEET_LAYOUT_USE],
      n: 1,
      aspectRatio: "4:3",
      groupId: opts.groupId,
      stylePresetId: memory.look.stylePackId,
      lookPresetId: memory.look.lookPresetId,
      photoreal: memory.look.photoreal,
      castSheet: { projectId, castId: item.id, ...(thenPictures ? { then: "pictures" as const, ...(thenPictures.shotIds?.length ? { shotIds: [...thenPictures.shotIds] } : {}) } : {}) },
    },
    queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash, clock: opts.clock,
  });
}

/**
 * A cast picture the check found a fault in is made once more, with the fault named. The first one is not bound: the better
 * of the two is, when the second is done. Once only.
 */
export async function remakeFaultySheet(opts: SheetOpts & { job: Job }): Promise<boolean> {
  const payload = opts.job.payload as ImagePayload;
  const result = opts.job.result as ImageResult | null | undefined;
  const made = result?.assetIds?.[0];
  if (opts.job.kind !== "image" || opts.job.status !== "succeeded" || !payload.castSheet || payload.replaces || !result?.check?.faults?.length || !made) return false;
  const project = await opts.repository.getProject(payload.castSheet.projectId);
  if (!project || project.ownerId !== opts.job.ownerId) return false;
  const memory = project.world.memory ?? parseWorld(project.world).memory!;
  const item = memory.cast.find((row) => row.id === payload.castSheet!.castId);
  if (!item || item.references.length) return false;
  try { await sheetJob({ ...opts, groupId: opts.job.groupId || opts.groupId }, project.id, memory, item, payload.castSheet.then === "pictures" ? { shotIds: payload.castSheet.shotIds } : null, { replaces: made, priorFaults: result.check.faults }); return true; } catch { return false; }
}

/**
 * A finished cast picture becomes that person's identity picture, so every picture and clip that names them sends it.
 * A person who was given a picture meanwhile keeps theirs. Local work only; safe to run twice.
 */
export async function bindCastSheet(opts: { job: Job; repository: Repository; now?: () => string }): Promise<boolean> {
  const { job } = opts;
  if (job.kind !== "image" || job.status !== "succeeded") return false;
  const tag = (job.payload as ImagePayload).castSheet;
  // A remake that was no better than the sheet before it binds that earlier one.
  const result = job.result as ImageResult | null;
  const assetId = result?.check?.kept ?? result?.assetIds?.[0];
  if (!tag || !assetId) return false;
  const project = await opts.repository.getProject(tag.projectId);
  if (!project || project.ownerId !== job.ownerId) return false;
  const memory = project.world.memory ?? parseWorld(project.world).memory!;
  const item = memory.cast.find((row) => row.id === tag.castId);
  if (!item || item.references.length) return false;
  const bound: CastItem = { ...item, sheetAssetId: assetId, references: [{ source: { type: "asset", id: assetId }, role: "identity", strength: 1, character: item.name, characterSource: `cast:${item.id}` }] };
  await opts.repository.saveProject({
    ...project,
    world: { ...project.world, memory: { ...memory, revision: memory.revision + 1, cast: memory.cast.map((row) => (row.id === item.id ? bound : row)) } },
    updatedAt: opts.now?.() ?? new Date().toISOString(),
  });
  return true;
}
