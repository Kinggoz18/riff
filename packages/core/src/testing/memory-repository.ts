import { applySequenceEdit, refreshSequenceTake, completeSequenceTake, sequenceClipForShot, appendAuthoredClip, moveAuthoredClips, sequenceView, validateSequenceClips, validateSequenceLinks, validateTrackLinks, type SequenceClip, type SequenceEdit, type SequenceHistory } from "../editor/sequence.js";
import { conflict, notFound } from "../errors.js";
import { parseWorld, worldToJson } from "../planner/world.js";
import { applyMemoryPatch, type MemoryPatch } from "../harness/memory.js";
import { compareKeys, pageSorted } from "../page.js";
import { patchedShot, type AssetFilter, type Repository, type ShotPatch } from "../repository.js";
import type { HarnessVerdict, Asset, AssetKind, AssetProject, AssetSource, Avatar, Generation, Id, IsoTime, Page, PageRequest, Project, Reference, ReferenceKind, Shot, TrashedAsset, User } from "../types.js";
import { validateAsset, validateAvatar, validateGeneration, validateProject, validateReference, validateShot, validateUser } from "../validate.js";

const desc = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);
const clone = <T>(v: T): T => structuredClone(v);

declare function structuredClone<T>(value: T): T;

/** In-memory Repository for tests and UI fixtures. Same behavior as the SQLite one, minus durability. */
export class MemoryRepository implements Repository {
  private sequences = new Map<Id, SequenceHistory>();
  private users = new Map<Id, User>();
  private projects = new Map<Id, Project>();
  private shots = new Map<Id, Shot>();
  private assets = new Map<Id, Asset>();
  private trash = new Map<Id, TrashedAsset>();
  private refs = new Map<Id, Reference>();
  private generations = new Map<Id, Generation>();
  private avatars = new Map<Id, Avatar>();
  private verdicts = new Map<Id, HarnessVerdict>();

  async getUser(id: Id) { return clone(this.users.get(id) ?? null); }
  async saveUser(user: User) { validateUser(user); this.users.set(user.id, clone(user)); return clone(user); }

  async getProject(id: Id) { return clone(this.projects.get(id) ?? null); }
  async listProjects(ownerId: Id, page?: PageRequest): Promise<Page<Project>> {
    const rows = [...this.projects.values()].filter((p) => p.ownerId === ownerId).sort((a, b) => desc([a.updatedAt, a.id], [b.updatedAt, b.id]));
    return clone(pageSorted(rows, page, (p) => [p.updatedAt, p.id], desc));
  }
  async saveProject(project: Project) { validateProject(project); this.projects.set(project.id, clone(project)); return clone(project); }
  async deleteProject(id: Id) {
    this.projects.delete(id);
    this.sequences.delete(id);
    for (const s of [...this.shots.values()]) if (s.projectId === id) this.shots.delete(s.id);
  }

  async updateProjectMemory(ownerId: Id, projectId: Id, expectedRevision: number, patch: MemoryPatch) {
    const project = this.projects.get(projectId);
    if (!project || project.ownerId !== ownerId) throw notFound("The project");
    const world = parseWorld(project.world);
    const next = applyMemoryPatch(world.memory!, expectedRevision, patch);
    this.projects.set(projectId, { ...project, world: parseWorld(worldToJson({ ...world, memory: next })) });
    return clone(next);
  }
  async recordVerdict(v: HarnessVerdict) { this.verdicts.set(v.id, clone(v)); return clone(v); }
  async listVerdicts(ownerId: Id, filter: { takeId?: Id } = {}) {
    return clone([...this.verdicts.values()].filter((v) => v.ownerId === ownerId && (!filter.takeId || v.takeId === filter.takeId)).sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id])));
  }
  async resetVerdicts(ownerId: Id) {
    let n = 0;
    for (const v of [...this.verdicts.values()]) if (v.ownerId === ownerId) { this.verdicts.delete(v.id); n += 1; }
    return n;
  }

  async getShot(id: Id) { return clone(this.shots.get(id) ?? null); }
  async listShots(projectId: Id, page?: PageRequest): Promise<Page<Shot>> {
    return clone(pageSorted(this.ordered(projectId), page, (s) => [s.index], compareKeys));
  }
  async insertShot(shot: Shot) {
    validateShot(shot);
    if (!this.projects.has(shot.projectId)) throw notFound("The project");
    if (this.shots.has(shot.id)) throw conflict("That shot already exists.", "Edit the shot instead of adding it again.");
    const list = this.ordered(shot.projectId).filter((s) => s.id !== shot.id);
    const at = Math.max(0, Math.min(shot.index, list.length));
    list.splice(at, 0, clone(shot));
    this.reindex(list);
    const state = this.sequences.get(shot.projectId);
    if (state) {
      const owner = this.projects.get(shot.projectId)!.ownerId;
      const gen = shot.latestGenerationId ? this.generations.get(shot.latestGenerationId) : null;
      const asset = gen?.outputAssetId ? this.assets.get(gen.outputAssetId) : null;
      const clip = sequenceClipForShot(shot, gen?.ownerId === owner ? gen : null, asset?.ownerId === owner ? asset : null);
      this.sequences.set(shot.projectId, appendAuthoredClip(state, clip, list.map((s) => s.id)));
    }
    return clone(this.shots.get(shot.id) as Shot);
  }
  async updateShot(id: Id, patch: ShotPatch) {
    const cur = this.shots.get(id);
    if (!cur) throw notFound("The shot");
    const next = patchedShot(cur, clone(patch));
    validateShot(next);
    const state = this.sequences.get(cur.projectId);
    const gen = next.latestGenerationId ? this.generations.get(next.latestGenerationId) : null;
    const asset = gen?.outputAssetId ? this.assets.get(gen.outputAssetId) : null;
    const ownerId = this.projects.get(cur.projectId)?.ownerId;
    if (state && next.latestGenerationId !== cur.latestGenerationId && gen && gen.ownerId === ownerId && asset?.ownerId === ownerId && asset?.kind === "video" && asset.durationSec) {
      this.sequences.set(cur.projectId, refreshSequenceTake(state, cur.id, cur.latestGenerationId, { generationId: gen.id, assetId: asset.id, sourceDurationMs: Math.round(asset.durationSec * 1000) }));
    }
    this.shots.set(id, next);
    return clone(next);
  }
  async moveShot(id: Id, toIndex: number) {
    const cur = this.shots.get(id);
    if (!cur) throw notFound("The shot");
    const film = this.ordered(cur.projectId), list = film.filter((s) => s.id !== id);
    list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, cur);
    this.reindex(list);
    const state = this.sequences.get(cur.projectId);
    if (state) this.sequences.set(cur.projectId, moveAuthoredClips(state, id, film.map((s) => s.id), list.map((s) => s.id)));
    return clone(this.ordered(cur.projectId));
  }
  async deleteShot(id: Id) {
    const cur = this.shots.get(id);
    if (!cur) return;
    this.shots.delete(id);
    this.reindex(this.ordered(cur.projectId));
  }


  async getSequence(ownerId: Id, projectId: Id) {
    if (this.projects.get(projectId)?.ownerId !== ownerId) return null;
    const state = this.sequences.get(projectId);
    return state ? sequenceView(projectId, state) : null;
  }
  private sequenceLinks(ownerId: Id, projectId: Id, clips: SequenceClip[], historical: SequenceClip[] = []) {
    validateSequenceClips(clips);
    validateSequenceLinks(ownerId, projectId, clips, { asset: id => this.assets.get(id) ?? null, generation: id => this.generations.get(id) ?? null, shot: id => this.shots.get(id) ?? null }, historical);
  }
  async initializeSequence(ownerId: Id, projectId: Id, clips: SequenceClip[]) {
    if (this.projects.get(projectId)?.ownerId !== ownerId) throw notFound("The project");
    const existing = this.sequences.get(projectId);
    if (existing) return sequenceView(projectId, existing);
    this.sequenceLinks(ownerId, projectId, clips);
    const state: SequenceHistory = { revision: 0, clips: clone(clips), canvas: null, overlays: [], music: [], past: [], future: [] };
    this.sequences.set(projectId, state);
    return sequenceView(projectId, state);
  }
  async completeSequenceTake(ownerId: Id, projectId: Id, applicationId: Id, clipId: Id, previousGenerationId: Id | null, generationId: Id) {
    if (this.projects.get(projectId)?.ownerId !== ownerId) return null;
    const state = this.sequences.get(projectId);
    if (!state) return null;
    if (state.applications?.includes(applicationId)) return sequenceView(projectId, state);
    const gen = this.generations.get(generationId);
    const asset = gen?.outputAssetId ? this.assets.get(gen.outputAssetId) : null;
    if (!gen || gen.ownerId !== ownerId || asset?.ownerId !== ownerId || asset?.kind !== "video" || !asset.durationSec) throw conflict("The finished take is missing.", "Choose a finished owned take.");
    const next = completeSequenceTake(state, applicationId, clipId, previousGenerationId, { generationId, assetId: asset.id, sourceDurationMs: Math.round(asset.durationSec * 1000) });
    this.sequenceLinks(ownerId, projectId, next.clips, [...state.clips, ...state.past.flatMap(snapshot => snapshot.clips), ...state.future.flatMap(snapshot => snapshot.clips)]);
    this.sequences.set(projectId, clone(next));
    return sequenceView(projectId, next);
  }
  async resetSequence(ownerId: Id, projectId: Id) {
    if (this.projects.get(projectId)?.ownerId !== ownerId) throw notFound("The project");
    this.sequences.delete(projectId);
  }
  async changeSequence(ownerId: Id, projectId: Id, expectedRevision: number, edit: SequenceEdit) {
    if (this.projects.get(projectId)?.ownerId !== ownerId) throw notFound("The project");
    const state = this.sequences.get(projectId);
    if (!state) throw notFound("The sequence");
    const next = applySequenceEdit(state, expectedRevision, clone(edit));
    this.sequenceLinks(ownerId, projectId, next.clips, [...state.clips, ...state.past.flatMap(snapshot => snapshot.clips), ...state.future.flatMap(snapshot => snapshot.clips)]);
    validateTrackLinks(ownerId, next, id => this.assets.get(id) ?? null, [state, ...state.past, ...state.future].flatMap(snapshot => [...(snapshot.overlays ?? []), ...(snapshot.music ?? [])]));
    this.sequences.set(projectId, clone(next));
    return sequenceView(projectId, next);
  }

  async getAsset(id: Id) { return clone(this.assets.get(id) ?? null); }
  async listAssets(ownerId: Id, filter?: AssetFilter, page?: PageRequest): Promise<Page<Asset>> {
    const film = (a: Asset) => (a.place && this.projects.get(a.place.projectId)?.ownerId === ownerId ? a.place.projectId : null);
    const rows = [...this.assets.values()]
      .filter((a) => a.ownerId === ownerId && (!filter?.kind || a.kind === filter.kind) && (!filter?.source || a.source === filter.source)
        && (!filter?.kinds || filter.kinds.includes(a.kind)) && (!filter?.sources || filter.sources.includes(a.source)) && (filter?.projectId === undefined || film(a) === filter.projectId))
      .sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return clone(pageSorted(rows, page, (a) => [a.createdAt, a.id], desc));
  }
  async assetProjects(ownerId: Id, filter: { kinds: AssetKind[]; sources: AssetSource[] }): Promise<AssetProject[]> {
    const out: AssetProject[] = [];
    for (const project of this.projects.values()) {
      if (project.ownerId !== ownerId) continue;
      const rows = [...this.assets.values()].filter((a) => a.ownerId === ownerId && a.place?.projectId === project.id && filter.kinds.includes(a.kind) && filter.sources.includes(a.source)).sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
      if (rows.length) out.push({ projectId: project.id, title: project.title, shots: [...this.shots.values()].filter((shot) => shot.projectId === project.id).length, items: rows.length, latestAt: rows[0]!.createdAt, pictures: rows.slice(0, 3).map((a) => a.id) });
    }
    return out.sort((a, b) => desc([a.latestAt, a.projectId], [b.latestAt, b.projectId]));
  }
  async saveAsset(asset: Asset) { validateAsset(asset); this.assets.set(asset.id, clone(asset)); return clone(asset); }
  async deleteAsset(id: Id) { this.assets.delete(id); }
  async storageKeyInUse(key: string) { return [...this.assets.values(), ...this.trash.values()].some((a) => a.storageKey === key || a.posterKey === key); }
  async trashAsset(id: Id, trashedAt: IsoTime) {
    const row = this.assets.get(id);
    if (!row) return;
    this.assets.delete(id);
    this.trash.set(id, clone({ ...row, trashedAt }));
  }
  async getTrashedAsset(id: Id) { return clone(this.trash.get(id) ?? null); }
  async listTrash(ownerId: Id, page?: PageRequest): Promise<Page<TrashedAsset>> {
    const rows = [...this.trash.values()].filter((a) => a.ownerId === ownerId).sort((a, b) => desc([a.trashedAt, a.id], [b.trashedAt, b.id]));
    return clone(pageSorted(rows, page, (a) => [a.trashedAt, a.id], desc));
  }
  async restoreAsset(id: Id) {
    const row = this.trash.get(id);
    if (!row) return null;
    const { trashedAt: _trashedAt, ...asset } = row;
    this.trash.delete(id);
    this.assets.set(id, clone(asset));
    return clone(asset);
  }
  async purgeTrashedAsset(id: Id) {
    const row = this.trash.get(id) ?? null;
    this.trash.delete(id);
    return clone(row);
  }
  async listTrashedBefore(cutoff: IsoTime, limit: number) {
    return clone([...this.trash.values()].filter((a) => a.trashedAt < cutoff).sort((a, b) => compareKeys([a.trashedAt, a.id], [b.trashedAt, b.id])).slice(0, Math.max(0, limit)));
  }

  async getReference(id: Id) { return clone(this.refs.get(id) ?? null); }
  async listReferences(ownerId: Id, filter?: { kind?: ReferenceKind }, page?: PageRequest): Promise<Page<Reference>> {
    const rows = [...this.refs.values()].filter((r) => r.ownerId === ownerId && (!filter?.kind || r.kind === filter.kind)).sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return clone(pageSorted(rows, page, (r) => [r.createdAt, r.id], desc));
  }
  async saveReference(ref: Reference) { validateReference(ref); this.refs.set(ref.id, clone(ref)); return clone(ref); }
  async deleteReference(id: Id) { this.refs.delete(id); }

  async getGeneration(id: Id) { return clone(this.generations.get(id) ?? null); }
  async listGenerations(ownerId: Id, page?: PageRequest): Promise<Page<Generation>> {
    const rows = [...this.generations.values()].filter((g) => g.ownerId === ownerId).sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return clone(pageSorted(rows, page, (g) => [g.createdAt, g.id], desc));
  }
  async saveGeneration(row: Generation) { validateGeneration(row); this.generations.set(row.id, clone(row)); return clone(row); }

  async getAvatar(id: Id) { return clone(this.avatars.get(id) ?? null); }
  async listAvatars(ownerId: Id, page?: PageRequest): Promise<Page<Avatar>> {
    const rows = [...this.avatars.values()].filter((a) => a.ownerId === ownerId).sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return clone(pageSorted(rows, page, (a) => [a.createdAt, a.id], desc));
  }
  async saveAvatar(row: Avatar) {
    validateAvatar(row);
    const stored: Avatar = {
      ...clone(row),
      stylePackId: row.stylePackId ?? null,
      traits: { ...(row.traits ?? {}) },
      sourceAssetId: row.sourceAssetId ?? null,
      views: [...row.views].sort((a, b) => a.position - b.position),
    };
    this.avatars.set(row.id, stored);
    return clone(stored);
  }
  async deleteAvatar(id: Id) { this.avatars.delete(id); }

  private ordered(projectId: Id): Shot[] {
    return [...this.shots.values()].filter((s) => s.projectId === projectId).sort((a, b) => a.index - b.index);
  }
  private reindex(list: Shot[]): void {
    list.forEach((s, i) => this.shots.set(s.id, { ...s, index: i }));
  }
}
