import type { Sequence, SequenceClip, SequenceEdit } from "./editor/sequence.js";
import type { HarnessVerdict, Asset, AssetKind, AssetProject, AssetSource, Avatar, Generation, Id, IsoTime, Page, PageRequest, Project, Reference, ReferenceKind, Shot, TrashedAsset, User } from "./types.js";

export type AssetFilter = { kind?: AssetKind; kinds?: AssetKind[]; source?: AssetSource; sources?: AssetSource[]; projectId?: Id | null };

/** Fields a caller may change on an existing shot. Position changes go through `moveShot`. */
export type ShotPatch = Partial<Omit<Shot, "id" | "projectId" | "index" | "createdAt">> & {
  /**
   * Parts of `spec` to set, or to take out with null, on the shot as it is stored when the patch lands. `spec` replaces the whole,
   * so what is worked out from a shot read earlier goes here: otherwise a change made meanwhile is undone.
   */
  specPart?: Record<string, unknown>;
};

/** A stored shot with a patch on it. Every implementation uses this, inside the transaction that read the shot. */
export function patchedShot(stored: Shot, patch: ShotPatch): Shot {
  const { specPart, ...rest } = patch;
  const next: Shot = { ...stored, ...rest, id: stored.id, projectId: stored.projectId, index: stored.index, createdAt: stored.createdAt };
  if (!specPart) return next;
  const spec: Record<string, unknown> = { ...next.spec };
  for (const [key, value] of Object.entries(specPart)) if (value === null || value === undefined) delete spec[key]; else spec[key] = value;
  return next.spec || Object.keys(spec).length ? { ...next, spec: spec as Shot["spec"] } : next;
}

/**
 * All data access goes through Repository. Records are plain data; the caller sets ids and timestamps.
 *
 * Contract:
 * - get* returns null for an unknown id. Nothing throws for a missing record except `updateShot` and `moveShot`
 *   (RiffError "not_found") and `insertShot` when the project does not exist ("not_found").
 * - Owner ids are not foreign keys. A project, asset or reference may be saved before its user row exists.
 *   Implementations must not reject that. Shots do require their project row.
 * - save* is an upsert keyed by id and returns the stored record, equal (deep) to the input.
 * - Writes are atomic: after a call resolves, every later read sees it; after it rejects, nothing changed.
 * - list* are scoped to the given owner or project, paginated (see Page), and ordered:
 *   projects by updatedAt desc then id desc; shots by index asc; references, assets, generations and avatars by createdAt desc then id desc.
 *   Walking every page returns each record exactly once, including records with equal timestamps.
 * - delete* is idempotent. deleteProject also deletes its shots and sequence/history, retaining media and generations. Deleting an asset or reference does not
 *   touch Storage, and does not rewrite shots or references that mention the deleted id. The caller removes bytes.
 * - Shot order invariant: the indices of a project's shots are always exactly 0..n-1.
 *   insertShot puts the shot at `shot.index` (clamped to 0..n) and shifts later shots up.
 *   Inserting an id that already exists rejects with "conflict" and changes nothing.
 *   moveShot and deleteShot keep the indices dense. moveShot takes the shot's clips on the timeline with it, as one change to undo,
 *   while the timeline still plays in the film's order (`moveAuthoredClips`); one put in another order by hand stays as it is.
 * - Invalid input (empty title, durationSec <= 0, strength outside 0..1, unsafe storage key) rejects with
 *   RiffError "invalid_input". Implementations call the `validate*` functions before writing.
 */
export interface Repository {
  getUser(id: Id): Promise<User | null>;
  saveUser(user: User): Promise<User>;

  getProject(id: Id): Promise<Project | null>;
  listProjects(ownerId: Id, page?: PageRequest): Promise<Page<Project>>;
  saveProject(project: Project): Promise<Project>;
  deleteProject(id: Id): Promise<void>;
  /**
   * Owned compare-and-set write of the project's memory. The expected revision must equal the stored one (conflict otherwise);
   * a missing or unowned project is not_found. More than the allowed always-pinned items is invalid_input. Atomic.
   */
  updateProjectMemory(ownerId: Id, projectId: Id, expectedRevision: number, patch: import("./harness/memory.js").MemoryPatch): Promise<import("./harness/memory.js").ProjectMemory>;
  /** Local-only learning rows. Appending the same id again replaces it. Reset removes every row for the owner and is idempotent. */
  recordVerdict(verdict: HarnessVerdict): Promise<HarnessVerdict>;
  listVerdicts(ownerId: Id, filter?: { takeId?: Id }): Promise<HarnessVerdict[]>;
  resetVerdicts(ownerId: Id): Promise<number>;

  getShot(id: Id): Promise<Shot | null>;
  listShots(projectId: Id, page?: PageRequest): Promise<Page<Shot>>;
  insertShot(shot: Shot): Promise<Shot>;
  updateShot(id: Id, patch: ShotPatch): Promise<Shot>;
  moveShot(id: Id, toIndex: number): Promise<Shot[]>;
  deleteShot(id: Id): Promise<void>;

  /**
   * Owned non-destructive edit. Reads return null for missing/unowned projects or an uninitialized sequence.
   * Initialization is atomic and idempotent, including an intentionally empty sequence; existing state wins.
   * Changes require the exact acknowledged revision (conflict otherwise), increment it, and durably retain
   * undo/redo. A new edit clears redo. New authored shots append a default use, never resurrecting
   * one found in history. A newly selected authored take updates still-linked legacy uses atomically;
   * split/duplicate/explicit take choices are independent. Undo restores the prior media selection. Split/duplicate reuse media; remove never deletes media or shots.
   * Source ranges are integer milliseconds, at least 1ms and within the recorded source duration.
   * New media/lineage must belong to this owner/project; an owned generation can prove a missing output. Historical missing media may remain
   * in an edit/history so removal and undo still work; it must not become another owner's readable media.
   * Unknown/unowned writes reject not_found; invalid media/bounds reject invalid_input. Any rejection is atomic.
   * deleteProject removes its sequence/history only, retaining assets and generations.
   */
  /** A terminal job applies its selected take once. Replay cannot erase undo or a later choice.
   * Missing/unowned sequences return null. Removed/reselected clips are kept; the application is recorded.
   * A result shorter than the current trim remains available without changing that clip.
   */
  completeSequenceTake(ownerId: Id, projectId: Id, applicationId: Id, clipId: Id, previousGenerationId: Id | null, generationId: Id): Promise<Sequence | null>;
  getSequence(ownerId: Id, projectId: Id): Promise<Sequence | null>;
  initializeSequence(ownerId: Id, projectId: Id, clips: SequenceClip[]): Promise<Sequence>;
  /** Explicit authoring reset drops only the sequence/history; the next open maps the current shots. */
  resetSequence(ownerId: Id, projectId: Id): Promise<void>;
  changeSequence(ownerId: Id, projectId: Id, expectedRevision: number, edit: SequenceEdit): Promise<Sequence>;

  getAsset(id: Id): Promise<Asset | null>;
  /** `projectId` keeps the files of one film, or with null those of none (a film deleted since counts as none). */
  listAssets(ownerId: Id, filter?: AssetFilter, page?: PageRequest): Promise<Page<Asset>>;
  /** The owner's films that hold such files, the one with the newest file first, each with its three newest as `pictures`. */
  assetProjects(ownerId: Id, filter: { kinds: AssetKind[]; sources: AssetSource[] }): Promise<AssetProject[]>;
  saveAsset(asset: Asset): Promise<Asset>;
  deleteAsset(id: Id): Promise<void>;
  /** True while any asset row (in Trash too), artifact or take still points at this storage key (as its file or poster). */
  storageKeyInUse(key: string): Promise<boolean>;

  /**
   * Trash, where the deployment keeps deleted files a while (`deployment.trash`). Trashing moves the row out of the
   * assets, so every list, read, picker and job treats the file as deleted (and a service's storage count drops), while
   * its bytes stay. Restoring moves it back unchanged. Purging removes the row; the caller removes the bytes.
   * - trashAsset is idempotent and does nothing for an id that is not an asset.
   * - listTrash is scoped to the owner, newest trashed first (trashedAt desc, then id desc).
   * - restoreAsset and purgeTrashedAsset return null for an id that is not in Trash.
   * - listTrashedBefore returns rows of every owner trashed before `cutoff`, oldest first, for the purge.
   */
  trashAsset(id: Id, trashedAt: IsoTime): Promise<void>;
  getTrashedAsset(id: Id): Promise<TrashedAsset | null>;
  listTrash(ownerId: Id, page?: PageRequest): Promise<Page<TrashedAsset>>;
  restoreAsset(id: Id): Promise<Asset | null>;
  purgeTrashedAsset(id: Id): Promise<TrashedAsset | null>;
  listTrashedBefore(cutoff: IsoTime, limit: number): Promise<TrashedAsset[]>;

  getReference(id: Id): Promise<Reference | null>;
  listReferences(ownerId: Id, filter?: { kind?: ReferenceKind }, page?: PageRequest): Promise<Page<Reference>>;
  saveReference(ref: Reference): Promise<Reference>;
  deleteReference(id: Id): Promise<void>;

  getGeneration(id: Id): Promise<Generation | null>;
  listGenerations(ownerId: Id, page?: PageRequest): Promise<Page<Generation>>;
  saveGeneration(row: Generation): Promise<Generation>;

  getAvatar(id: Id): Promise<Avatar | null>;
  listAvatars(ownerId: Id, page?: PageRequest): Promise<Page<Avatar>>;
  saveAvatar(row: Avatar): Promise<Avatar>;
  deleteAvatar(id: Id): Promise<void>;
}
