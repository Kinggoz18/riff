import {
  normalizeSequenceHistory, validateTrackLinks, applySequenceEdit, refreshSequenceTake, completeSequenceTake, sequenceClipForShot, appendAuthoredClip, moveAuthoredClips, sequenceView, validateSequenceClips, validateSequenceLinks,
  type SequenceClip, type SequenceEdit, type SequenceHistory, type OverlayClip, type MusicClip,
  compareKeys,
  decodeCursor,
  encodeCursor,
  pageLimit,
  invalidInput,
  conflict,
  notFound,
  pageSorted,
  parseTraits,
  parseWorld,
  validateAsset,
  validateAvatar,
  validateGeneration,
  validateProject,
  validateReference,
  validateShot,
  validateUser,
  worldToJson,
  applyMemoryPatch,
  emptyMemory,
  parseMemory,
  type HarnessVerdict,
  type MemoryPatch,
  type Asset,
  type IsoTime,
  type TrashedAsset,
  type AssetKind, type AssetFilter, type AssetPart, type AssetProject, type AssetProjectRow, assetProjectsFrom,
  type AssetSource,
  type Avatar,
  type Generation,
  type Id,
  type Page,
  type PageRequest,
  type Project,
  type Reference,
  type ReferenceKind,
  type Repository,
  type Shot,
  patchedShot,
  type ShotPatch,
  type User,
} from "@riff/core";
import type { AppDatabase } from "../db/database.js";

const desc = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);

interface ProjectRow {
  id: string;
  owner_id: string;
  title: string;
  aspect_ratio: string;
  aspect_source?: string;
  world_json: string | null;
  created_at: string;
  updated_at: string;
}
interface ShotRow {
  id: string;
  project_id: string;
  idx: number;
  title: string;
  prompt: string;
  duration_sec: number;
  camera_preset_id: string | null;
  style_preset_id: string | null;
  start_from: string;
  start_image_asset_id: string | null;
  preview_asset_id?: string | null;
  end_image_asset_id?: string | null;
  mood: string | null;
  lighting: string | null;
  framing: string | null;
  spec_json?: string;
  cut: string | null;
  references_json: string;
  latest_generation_id: string | null;
  trim_in_ms: number;
  trim_out_ms: number | null;
  created_at: string;
  updated_at: string;
}
interface AssetRow {
  id: string;
  name: string | null;
  owner_id: string;
  kind: string;
  source: string;
  storage_key: string;
  content_type: string;
  bytes: number;
  width: number | null;
  height: number | null;
  duration_sec: number | null;
  poster_key: string | null;
  created_at: string;
  project_id: string | null;
  shot_id: string | null;
  part: string | null;
}
type TrashedRow = AssetRow & { trashed_at: string };
/** The columns an asset row and a trashed row share, in one order, for moving a row between them. */
const ASSET_COLUMNS = "id, owner_id, name, kind, source, storage_key, content_type, bytes, width, height, duration_sec, poster_key, created_at, project_id, shot_id, part";
interface RefRow {
  id: string;
  owner_id: string;
  kind: string;
  name: string;
  notes: string;
  asset_ids_json: string;
  created_at: string;
  updated_at: string;
}
interface GenerationRow {
  id: string;
  owner_id: string;
  kind: string;
  prompt: string;
  model: string;
  params_json: string;
  references_json: string;
  job_id: string | null;
  output_asset_id: string | null;
  seed: number | null;
  source_asset_id: string | null;
  recast_mode: string | null;
  motion_guide: string | null;
  draft_sha256: string | null;
  created_at: string;
}
interface AvatarRow {
  id: string;
  owner_id: string;
  name: string;
  look: string;
  style_pack_id: string | null;
  traits_json: string;
  source_asset_id: string | null;
  locked: number;
  created_at: string;
  updated_at: string;
}
interface AvatarViewRow {
  id: string;
  avatar_id: string;
  label: string;
  asset_id: string;
  position: number;
}

const toProject = (r: ProjectRow): Project => {
  let worldRaw: unknown = {};
  try {
    worldRaw = r.world_json ? (JSON.parse(r.world_json) as unknown) : {};
  } catch {
    worldRaw = {};
  }
  return {
    id: r.id,
    ownerId: r.owner_id,
    title: r.title,
    aspectRatio: r.aspect_ratio as Project["aspectRatio"],
    ...(r.aspect_source === "user" ? { aspectSource: "user" as const } : {}),
    world: parseWorld(worldRaw),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
};
const toShot = (r: ShotRow): Shot => ({
  id: r.id,
  projectId: r.project_id,
  index: r.idx,
  title: r.title,
  prompt: r.prompt,
  durationSec: r.duration_sec,
  cameraPresetId: r.camera_preset_id,
  stylePresetId: r.style_preset_id,
  startFrom: r.start_from as Shot["startFrom"],
  startImageAssetId: r.start_image_asset_id,
  previewAssetId: r.preview_asset_id ?? null,
  endImageAssetId: r.end_image_asset_id ?? null,
  mood: r.mood ?? "",
  lighting: r.lighting ?? "",
  framing: r.framing ?? "",
  ...(r.spec_json && r.spec_json !== "{}" ? { spec: JSON.parse(r.spec_json) as Shot["spec"] } : {}),
  cut: r.cut === "hard" ? "hard" : "continue",
  references: JSON.parse(r.references_json) as Shot["references"],
  latestGenerationId: r.latest_generation_id,
  trimInMs: r.trim_in_ms ?? 0,
  trimOutMs: r.trim_out_ms,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toAsset = (r: AssetRow): Asset => ({
  id: r.id,
  ...(r.name ? { name: r.name } : {}),
  ownerId: r.owner_id,
  kind: r.kind as Asset["kind"],
  source: r.source as Asset["source"],
  storageKey: r.storage_key,
  contentType: r.content_type,
  bytes: r.bytes,
  width: r.width,
  height: r.height,
  durationSec: r.duration_sec,
  posterKey: r.poster_key,
  createdAt: r.created_at,
  ...(r.project_id && r.part ? { place: { projectId: r.project_id, shotId: r.shot_id, part: r.part as AssetPart } } : {}),
});
const toTrashed = (r: TrashedRow): TrashedAsset => ({ ...toAsset(r), trashedAt: r.trashed_at });
const toRef = (r: RefRow): Reference => ({
  id: r.id,
  ownerId: r.owner_id,
  kind: r.kind as Reference["kind"],
  name: r.name,
  notes: r.notes,
  assetIds: JSON.parse(r.asset_ids_json) as Id[],
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});
const toGeneration = (r: GenerationRow): Generation => ({
  id: r.id,
  ownerId: r.owner_id,
  kind: r.kind as Generation["kind"],
  prompt: r.prompt,
  model: r.model,
  params: JSON.parse(r.params_json) as Generation["params"],
  references: JSON.parse(r.references_json) as Generation["references"],
  jobId: r.job_id,
  outputAssetId: r.output_asset_id,
  seed: r.seed,
  sourceAssetId: r.source_asset_id ?? null,
  recastMode: r.recast_mode ?? null,
  motionGuide: r.motion_guide ?? null,
  draftSha256: r.draft_sha256 ?? null,
  createdAt: r.created_at,
});
function parseTraitsJson(raw: string | null | undefined): { [id: string]: string } {
  try {
    return parseTraits(JSON.parse(raw && raw.trim() ? raw : "{}"));
  } catch {
    return {};
  }
}

const toAvatar = (r: AvatarRow, views: AvatarViewRow[]): Avatar => ({
  id: r.id,
  ownerId: r.owner_id,
  name: r.name,
  look: r.look,
  stylePackId: r.style_pack_id ?? null,
  traits: parseTraitsJson(r.traits_json),
  sourceAssetId: r.source_asset_id ?? null,
  locked: r.locked === 1,
  views: views
    .slice()
    .sort((a, b) => a.position - b.position)
    .map((v) => ({ id: v.id, label: v.label, assetId: v.asset_id, position: v.position })),
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** SQLite Repository. Same behavior as the in-memory class, with durable rows. */
export class SqliteRepository implements Repository {
  private sequenceCache = new Map<string, { key: string; state: SequenceHistory }>();
  constructor(private readonly db: AppDatabase) {}

  async getUser(id: Id): Promise<User | null> {
    const r = this.db.prepare("SELECT id, name FROM users WHERE id = ?").get(id) as User | undefined;
    return r ?? null;
  }
  async saveUser(user: User): Promise<User> {
    validateUser(user);
    this.db.prepare("INSERT INTO users (id, name) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET name = excluded.name").run(user.id, user.name);
    return { ...user };
  }

  async getProject(id: Id): Promise<Project | null> {
    const r = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(id) as ProjectRow | undefined;
    return r ? toProject(r) : null;
  }
  async listProjects(ownerId: Id, page?: PageRequest): Promise<Page<Project>> {
    const rows = (this.db.prepare("SELECT * FROM projects WHERE owner_id = ?").all(ownerId) as ProjectRow[]).map(toProject);
    const sorted = rows.sort((a, b) => desc([a.updatedAt, a.id], [b.updatedAt, b.id]));
    return pageSorted(sorted, page, (p) => [p.updatedAt, p.id], desc);
  }
  async saveProject(project: Project): Promise<Project> {
    validateProject(project);
    this.db
      .prepare(
        `INSERT INTO projects (id, owner_id, title, aspect_ratio, aspect_source, world_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id, title = excluded.title, aspect_ratio = excluded.aspect_ratio, aspect_source = excluded.aspect_source, world_json = excluded.world_json, created_at = excluded.created_at, updated_at = excluded.updated_at`,
      )
      .run(project.id, project.ownerId, project.title, project.aspectRatio, project.aspectSource === "user" ? "user" : "legacy", JSON.stringify(worldToJson(project.world)), project.createdAt, project.updatedAt);
    return { ...project };
  }
  async deleteProject(id: Id): Promise<void> {
    this.db.prepare("DELETE FROM projects WHERE id = ?").run(id);
    this.sequenceCache.delete(id);
  }

  async updateProjectMemory(ownerId: Id, projectId: Id, expectedRevision: number, patch: MemoryPatch) {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM projects WHERE id = ?").get(projectId) as ProjectRow | undefined;
      if (!row || row.owner_id !== ownerId) throw notFound("The project");
      const project = toProject(row);
      const next = applyMemoryPatch(project.world.memory ? parseMemory(project.world.memory) : emptyMemory(), expectedRevision, patch);
      const world = { ...project.world, memory: next };
      this.db.prepare("UPDATE projects SET world_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(worldToJson(world)), new Date().toISOString(), projectId);
      return next;
    }).immediate();
  }
  async recordVerdict(v: HarnessVerdict) {
    this.db
      .prepare(
        `INSERT INTO harness_verdicts (id, owner_id, take_id, spec_hash, model, prompt_hash, scores_json, verdict, note, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET take_id = excluded.take_id, spec_hash = excluded.spec_hash, model = excluded.model, prompt_hash = excluded.prompt_hash, scores_json = excluded.scores_json, verdict = excluded.verdict, note = excluded.note, created_at = excluded.created_at`,
      )
      .run(v.id, v.ownerId, v.takeId, v.specHash, v.model, v.promptHash, JSON.stringify(v.scores), v.verdict, v.note, v.createdAt);
    return { ...v };
  }
  async listVerdicts(ownerId: Id, filter: { takeId?: Id } = {}) {
    const rows = (filter.takeId
      ? this.db.prepare("SELECT * FROM harness_verdicts WHERE owner_id = ? AND take_id = ? ORDER BY created_at DESC, id DESC").all(ownerId, filter.takeId)
      : this.db.prepare("SELECT * FROM harness_verdicts WHERE owner_id = ? ORDER BY created_at DESC, id DESC").all(ownerId)) as Array<Record<string, string>>;
    return rows.map((r): HarnessVerdict => ({
      id: r.id!, ownerId: r.owner_id!, takeId: r.take_id!, specHash: r.spec_hash!, model: r.model!, promptHash: r.prompt_hash!,
      scores: JSON.parse(r.scores_json!) as HarnessVerdict["scores"], verdict: r.verdict as HarnessVerdict["verdict"], note: r.note!, createdAt: r.created_at!,
    }));
  }
  async resetVerdicts(ownerId: Id) {
    return this.db.prepare("DELETE FROM harness_verdicts WHERE owner_id = ?").run(ownerId).changes;
  }

  async getShot(id: Id): Promise<Shot | null> {
    const r = this.db.prepare("SELECT * FROM shots WHERE id = ?").get(id) as ShotRow | undefined;
    return r ? toShot(r) : null;
  }
  async listShots(projectId: Id, page?: PageRequest): Promise<Page<Shot>> {
    const rows = this.ordered(projectId);
    return pageSorted(rows, page, (s) => [s.index], compareKeys);
  }
  async insertShot(shot: Shot): Promise<Shot> {
    validateShot(shot);
    if (!(await this.getProject(shot.projectId))) throw notFound("The project");
    if (await this.getShot(shot.id)) throw conflict("That shot already exists.", "Edit the shot instead of adding it again.");
    const run = this.db.transaction(() => {
      const list = this.ordered(shot.projectId);
      const at = Math.max(0, Math.min(shot.index, list.length));
      list.splice(at, 0, shot);
      this.writeShots(shot.projectId, list);
      const state = this.sequenceHistory(shot.projectId);
      if (state) {
        const project = this.db.prepare("SELECT owner_id FROM projects WHERE id = ?").get(shot.projectId) as { owner_id: string };
        const gr = shot.latestGenerationId ? this.db.prepare("SELECT * FROM generations WHERE id = ?").get(shot.latestGenerationId) as GenerationRow | undefined : undefined;
        const gen = gr ? toGeneration(gr) : null;
        const ar = gen?.outputAssetId ? this.db.prepare("SELECT * FROM assets WHERE id = ?").get(gen.outputAssetId) as AssetRow | undefined : undefined;
        const asset = ar ? toAsset(ar) : null;
        const clip = sequenceClipForShot(shot, gen?.ownerId === project.owner_id ? gen : null, asset?.ownerId === project.owner_id ? asset : null);
        const next = appendAuthoredClip(state, clip, list.map((s) => s.id));
        if (next !== state) this.db.prepare("UPDATE project_sequences SET state_json = ?, revision = ? WHERE project_id = ?").run(JSON.stringify(next), next.revision, shot.projectId);
        this.sequenceCache.delete(shot.projectId);
      }
    });
    run();
    return (await this.getShot(shot.id)) as Shot;
  }
  async updateShot(id: Id, patch: ShotPatch): Promise<Shot> {
    return this.db.transaction(() => {
      const row = this.db.prepare("SELECT * FROM shots WHERE id = ?").get(id) as ShotRow | undefined;
      if (!row) throw notFound("The shot");
      const cur = toShot(row);
      const next = patchedShot(cur, patch);
      validateShot(next);
      const state = next.latestGenerationId && next.latestGenerationId !== cur.latestGenerationId ? this.sequenceHistory(cur.projectId) : null;
      if (state && next.latestGenerationId && next.latestGenerationId !== cur.latestGenerationId) {
        const genRow = this.db.prepare("SELECT * FROM generations WHERE id = ?").get(next.latestGenerationId) as GenerationRow | undefined;
        const gen = genRow ? toGeneration(genRow) : null;
        const assetRow = gen?.outputAssetId ? this.db.prepare("SELECT * FROM assets WHERE id = ?").get(gen.outputAssetId) as AssetRow | undefined : undefined;
        const asset = assetRow ? toAsset(assetRow) : null;
        const project = this.db.prepare("SELECT owner_id FROM projects WHERE id = ?").get(cur.projectId) as { owner_id: string };
        if (gen?.ownerId === project.owner_id && asset?.ownerId === project.owner_id && asset.kind === "video" && asset.durationSec) {
          const updated = refreshSequenceTake(state, cur.id, cur.latestGenerationId, { generationId: gen.id, assetId: asset.id, sourceDurationMs: Math.round(asset.durationSec * 1000) });
          if (updated !== state) this.db.prepare("UPDATE project_sequences SET state_json = ?, revision = ? WHERE project_id = ?").run(JSON.stringify(updated), updated.revision, cur.projectId);
          this.sequenceCache.delete(cur.projectId);
        }
      }
      this.putShot(next);
      return next;
    }).immediate();
  }
  async moveShot(id: Id, toIndex: number): Promise<Shot[]> {
    const cur = await this.getShot(id);
    if (!cur) throw notFound("The shot");
    const run = this.db.transaction(() => {
      const film = this.ordered(cur.projectId), list = film.filter((s) => s.id !== id);
      list.splice(Math.max(0, Math.min(toIndex, list.length)), 0, cur);
      this.writeShots(cur.projectId, list);
      const state = this.sequenceHistory(cur.projectId);
      if (state) {
        const next = moveAuthoredClips(state, id, film.map((s) => s.id), list.map((s) => s.id));
        if (next !== state) this.db.prepare("UPDATE project_sequences SET state_json = ?, revision = ? WHERE project_id = ?").run(JSON.stringify(next), next.revision, cur.projectId);
        this.sequenceCache.delete(cur.projectId);
      }
    });
    run();
    return this.ordered(cur.projectId);
  }
  async deleteShot(id: Id): Promise<void> {
    const cur = await this.getShot(id);
    if (!cur) return;
    const run = this.db.transaction(() => {
      this.db.prepare("DELETE FROM shots WHERE id = ?").run(id);
      this.writeShots(cur.projectId, this.ordered(cur.projectId));
    });
    run();
  }


  private sequenceHistory(projectId: Id): SequenceHistory | null {
    const head = this.db.prepare("SELECT revision, epoch FROM project_sequences WHERE project_id = ?").get(projectId) as { revision: number; epoch: string } | undefined;
    if (!head) { this.sequenceCache.delete(projectId); return null; }
    const key = `${head.epoch}:${head.revision}`;
    const cached = this.sequenceCache.get(projectId);
    if (cached?.key === key) return cached.state;
    const row = this.db.prepare("SELECT state_json FROM project_sequences WHERE project_id = ?").get(projectId) as { state_json: string } | undefined;
    if (!row) return null;
    const state = normalizeSequenceHistory(JSON.parse(row.state_json));
    this.sequenceCache.set(projectId, { key, state });
    return state;
  }
  async getSequence(ownerId: Id, projectId: Id) {
    const project = this.db.prepare("SELECT owner_id FROM projects WHERE id = ?").get(projectId) as { owner_id: string } | undefined;
    if (project?.owner_id !== ownerId) return null;
    const state = this.sequenceHistory(projectId);
    return state ? sequenceView(projectId, state) : null;
  }
  private sequenceLinks(ownerId: Id, projectId: Id, clips: SequenceClip[], historical: SequenceClip[] = [], tracks?: { overlays: OverlayClip[]; music: MusicClip[]; past: Array<{ assetId: string }> }) {
    validateSequenceClips(clips);
    if (tracks) validateTrackLinks(ownerId, tracks, id => { const row = this.db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as AssetRow | undefined; return row ? toAsset(row) : null; }, tracks.past);
    validateSequenceLinks(ownerId, projectId, clips, {
      asset: id => { const row = this.db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as AssetRow | undefined; return row ? toAsset(row) : null; },
      generation: id => { const row = this.db.prepare("SELECT * FROM generations WHERE id = ?").get(id) as GenerationRow | undefined; return row ? toGeneration(row) : null; },
      shot: id => { const row = this.db.prepare("SELECT * FROM shots WHERE id = ?").get(id) as ShotRow | undefined; return row ? toShot(row) : null; },
    }, historical);
  }
  async initializeSequence(ownerId: Id, projectId: Id, clips: SequenceClip[]) {
    return this.db.transaction(() => {
      const project = this.db.prepare("SELECT owner_id FROM projects WHERE id = ?").get(projectId) as { owner_id: string } | undefined;
      if (project?.owner_id !== ownerId) throw notFound("The project");
      const existing = this.sequenceHistory(projectId);
      if (existing) return sequenceView(projectId, existing);
      this.sequenceLinks(ownerId, projectId, clips);
      const state: SequenceHistory = { revision: 0, clips, canvas: null, overlays: [], music: [], past: [], future: [] };
      this.db.prepare("INSERT INTO project_sequences (project_id, state_json) VALUES (?, ?)").run(projectId, JSON.stringify(state));
      return sequenceView(projectId, state);
    }).immediate();
  }
  async completeSequenceTake(ownerId: Id, projectId: Id, applicationId: Id, clipId: Id, previousGenerationId: Id | null, generationId: Id) {
    return this.db.transaction(() => {
      const project = this.db.prepare("SELECT owner_id FROM projects WHERE id = ?").get(projectId) as { owner_id: string } | undefined;
      if (project?.owner_id !== ownerId) return null;
      const state = this.sequenceHistory(projectId);
      if (!state) return null;
      if (state.applications?.includes(applicationId)) return sequenceView(projectId, state);
      const gr = this.db.prepare("SELECT * FROM generations WHERE id = ?").get(generationId) as GenerationRow | undefined;
      const gen = gr ? toGeneration(gr) : null;
      const ar = gen?.outputAssetId ? this.db.prepare("SELECT * FROM assets WHERE id = ?").get(gen.outputAssetId) as AssetRow | undefined : undefined;
      const asset = ar ? toAsset(ar) : null;
      if (!gen || gen.ownerId !== ownerId || asset?.ownerId !== ownerId || asset?.kind !== "video" || !asset.durationSec) throw conflict("The finished take is missing.", "Choose a finished owned take.");
      const next = completeSequenceTake(state, applicationId, clipId, previousGenerationId, { generationId, assetId: asset.id, sourceDurationMs: Math.round(asset.durationSec * 1000) });
      this.sequenceLinks(ownerId, projectId, next.clips, [...state.clips, ...state.past.flatMap(snapshot => snapshot.clips), ...state.future.flatMap(snapshot => snapshot.clips)]);
      this.db.prepare("UPDATE project_sequences SET state_json = ?, revision = ? WHERE project_id = ?").run(JSON.stringify(next), next.revision, projectId);
      this.sequenceCache.delete(projectId);
      return sequenceView(projectId, next);
    }).immediate();
  }
  async resetSequence(ownerId: Id, projectId: Id) {
    this.db.transaction(() => {
    const project = this.db.prepare("SELECT owner_id FROM projects WHERE id = ?").get(projectId) as { owner_id: string } | undefined;
    if (project?.owner_id !== ownerId) throw notFound("The project");
    this.db.prepare("DELETE FROM project_sequences WHERE project_id = ?").run(projectId);
    this.sequenceCache.delete(projectId);
    }).immediate();
  }
  async changeSequence(ownerId: Id, projectId: Id, expectedRevision: number, edit: SequenceEdit) {
    return this.db.transaction(() => {
      const project = this.db.prepare("SELECT owner_id FROM projects WHERE id = ?").get(projectId) as { owner_id: string } | undefined;
      if (project?.owner_id !== ownerId) throw notFound("The project");
      const state = this.sequenceHistory(projectId);
      if (!state) throw notFound("The sequence");
      const next = applySequenceEdit(state, expectedRevision, edit);
      const every = [state, ...state.past, ...state.future];
      this.sequenceLinks(ownerId, projectId, next.clips, [...state.clips, ...state.past.flatMap(snapshot => snapshot.clips), ...state.future.flatMap(snapshot => snapshot.clips)], { overlays: next.overlays, music: next.music, past: every.flatMap(snapshot => [...(snapshot.overlays ?? []), ...(snapshot.music ?? [])]) });
      this.db.prepare("UPDATE project_sequences SET state_json = ?, revision = ? WHERE project_id = ?").run(JSON.stringify(next), next.revision, projectId);
      this.sequenceCache.delete(projectId);
      return sequenceView(projectId, next);
    }).immediate();
  }

  async getAsset(id: Id): Promise<Asset | null> {
    const r = this.db.prepare("SELECT * FROM assets WHERE id = ?").get(id) as AssetRow | undefined;
    return r ? toAsset(r) : null;
  }
  async listAssets(ownerId: Id, filter?: AssetFilter, page?: PageRequest): Promise<Page<Asset>> {
    const clauses = ["owner_id = ?"];
    const args: Array<string | number> = [ownerId];
    if (filter?.kind) { clauses.push("kind = ?"); args.push(filter.kind); }
    if (filter?.kinds) { clauses.push(filter.kinds.length ? `kind IN (${filter.kinds.map(() => "?").join(",")})` : "0"); args.push(...filter.kinds); }
    if (filter?.source) { clauses.push("source = ?"); args.push(filter.source); }
    if (filter?.sources) {
      clauses.push(filter.sources.length ? `source IN (${filter.sources.map(() => "?").join(",")})` : "0");
      args.push(...filter.sources);
    }
    if (filter?.projectId) { clauses.push("project_id = ?", "EXISTS (SELECT 1 FROM projects p WHERE p.id = assets.project_id AND p.owner_id = assets.owner_id)"); args.push(filter.projectId); }
    else if (filter?.projectId === null) clauses.push("NOT EXISTS (SELECT 1 FROM projects p WHERE p.id = assets.project_id AND p.owner_id = assets.owner_id)");
    const after = decodeCursor(page?.cursor);
    if (after) {
      if (after.length !== 2 || after.some(value => typeof value !== "string")) throw invalidInput("The page cursor is not valid.", "Start from the first page.");
      clauses.push("(created_at < ? OR (created_at = ? AND id < ?))"); args.push(after[0]!, after[0]!, after[1]!);
    }
    const limit = pageLimit(page);
    const rows = this.db.prepare(`SELECT * FROM assets WHERE ${clauses.join(" AND ")} ORDER BY created_at DESC, id DESC LIMIT ?`).all(...args, limit + 1) as AssetRow[];
    const items = rows.slice(0, limit).map(toAsset); const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? encodeCursor([last.createdAt, last.id]) : null };
  }

  async assetProjects(ownerId: Id, filter: { kinds: AssetKind[]; sources: AssetSource[] }): Promise<AssetProject[]> {
    const marks = (list: readonly string[]) => (list.length ? list.map(() => "?").join(",") : "NULL");
    const rows = this.db.prepare(`SELECT *, (SELECT COUNT(*) FROM shots s WHERE s.project_id = x.project_id) AS shots FROM (
           SELECT a.id, a.project_id, p.title, a.created_at, COUNT(*) OVER (PARTITION BY a.project_id) AS items, ROW_NUMBER() OVER (PARTITION BY a.project_id ORDER BY a.created_at DESC, a.id DESC) AS n
           FROM assets a JOIN projects p ON p.id = a.project_id AND p.owner_id = a.owner_id
           WHERE a.owner_id = ? AND a.kind IN (${marks(filter.kinds)}) AND a.source IN (${marks(filter.sources)})) x WHERE n <= 3 ORDER BY project_id, n`)
      .all(ownerId, ...filter.kinds, ...filter.sources) as AssetProjectRow[];
    return assetProjectsFrom(rows);
  }

  async saveAsset(asset: Asset): Promise<Asset> {
    validateAsset(asset);
    this.db
      .prepare(
        `INSERT INTO assets (id, owner_id, kind, source, storage_key, content_type, bytes, width, height, duration_sec, poster_key, created_at, name, project_id, shot_id, part)
         VALUES (@id, @ownerId, @kind, @source, @storageKey, @contentType, @bytes, @width, @height, @durationSec, @posterKey, @createdAt, @name, @projectId, @shotId, @part)
         ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id, kind = excluded.kind, source = excluded.source, storage_key = excluded.storage_key, content_type = excluded.content_type, bytes = excluded.bytes, width = excluded.width, height = excluded.height, duration_sec = excluded.duration_sec, poster_key = excluded.poster_key, created_at = excluded.created_at, name = excluded.name, project_id = excluded.project_id, shot_id = excluded.shot_id, part = excluded.part`,
      )
      .run({ ...asset, name: asset.name ?? null, projectId: asset.place?.projectId ?? null, shotId: asset.place?.shotId ?? null, part: asset.place?.part ?? null, place: undefined });
    return { ...asset };
  }
  async deleteAsset(id: Id): Promise<void> {
    this.db.prepare("DELETE FROM assets WHERE id = ?").run(id);
  }
  async storageKeyInUse(key: string): Promise<boolean> {
    const hit = (table: string, column: string) => this.db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ? LIMIT 1`).get(key) !== undefined;
    return hit("assets", "storage_key") || hit("assets", "poster_key") || hit("trashed_assets", "storage_key") || hit("trashed_assets", "poster_key") || hit("artifacts", "storage_key") || hit("artifact_takes", "storage_key");
  }

  async trashAsset(id: Id, trashedAt: IsoTime): Promise<void> {
    this.db.transaction(() => {
      const moved = this.db.prepare(`INSERT INTO trashed_assets (${ASSET_COLUMNS}, trashed_at) SELECT ${ASSET_COLUMNS}, ? FROM assets WHERE id = ? ON CONFLICT(id) DO NOTHING`).run(trashedAt, id);
      if (moved.changes > 0) this.db.prepare("DELETE FROM assets WHERE id = ?").run(id);
    })();
  }
  async getTrashedAsset(id: Id): Promise<TrashedAsset | null> {
    const r = this.db.prepare("SELECT * FROM trashed_assets WHERE id = ?").get(id) as TrashedRow | undefined;
    return r ? toTrashed(r) : null;
  }
  async listTrash(ownerId: Id, page?: PageRequest): Promise<Page<TrashedAsset>> {
    const clauses = ["owner_id = ?"];
    const args: Array<string | number> = [ownerId];
    const after = decodeCursor(page?.cursor);
    if (after) {
      if (after.length !== 2 || after.some(value => typeof value !== "string")) throw invalidInput("The page cursor is not valid.", "Start from the first page.");
      clauses.push("(trashed_at < ? OR (trashed_at = ? AND id < ?))"); args.push(after[0]!, after[0]!, after[1]!);
    }
    const limit = pageLimit(page);
    const rows = this.db.prepare(`SELECT * FROM trashed_assets WHERE ${clauses.join(" AND ")} ORDER BY trashed_at DESC, id DESC LIMIT ?`).all(...args, limit + 1) as TrashedRow[];
    const items = rows.slice(0, limit).map(toTrashed); const last = items.at(-1);
    return { items, nextCursor: rows.length > limit && last ? encodeCursor([last.trashedAt, last.id]) : null };
  }
  async restoreAsset(id: Id): Promise<Asset | null> {
    return this.db.transaction(() => {
      const r = this.db.prepare("SELECT * FROM trashed_assets WHERE id = ?").get(id) as TrashedRow | undefined;
      if (!r) return null;
      this.db.prepare(`INSERT INTO assets (${ASSET_COLUMNS}) SELECT ${ASSET_COLUMNS} FROM trashed_assets WHERE id = ?`).run(id);
      this.db.prepare("DELETE FROM trashed_assets WHERE id = ?").run(id);
      return toAsset(r);
    })();
  }
  async purgeTrashedAsset(id: Id): Promise<TrashedAsset | null> {
    return this.db.transaction(() => {
      const r = this.db.prepare("SELECT * FROM trashed_assets WHERE id = ?").get(id) as TrashedRow | undefined;
      if (!r) return null;
      this.db.prepare("DELETE FROM trashed_assets WHERE id = ?").run(id);
      return toTrashed(r);
    })();
  }
  async listTrashedBefore(cutoff: IsoTime, limit: number): Promise<TrashedAsset[]> {
    const rows = this.db.prepare("SELECT * FROM trashed_assets WHERE trashed_at < ? ORDER BY trashed_at ASC, id ASC LIMIT ?").all(cutoff, Math.max(0, Math.floor(limit))) as TrashedRow[];
    return rows.map(toTrashed);
  }

  async getReference(id: Id): Promise<Reference | null> {
    const r = this.db.prepare("SELECT * FROM refs WHERE id = ?").get(id) as RefRow | undefined;
    return r ? toRef(r) : null;
  }
  async listReferences(ownerId: Id, filter?: { kind?: ReferenceKind }, page?: PageRequest): Promise<Page<Reference>> {
    const rows = (this.db.prepare("SELECT * FROM refs WHERE owner_id = ?").all(ownerId) as RefRow[])
      .map(toRef)
      .filter((r) => !filter?.kind || r.kind === filter.kind)
      .sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return pageSorted(rows, page, (r) => [r.createdAt, r.id], desc);
  }
  async saveReference(ref: Reference): Promise<Reference> {
    validateReference(ref);
    this.db
      .prepare(
        `INSERT INTO refs (id, owner_id, kind, name, notes, asset_ids_json, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id, kind = excluded.kind, name = excluded.name, notes = excluded.notes, asset_ids_json = excluded.asset_ids_json, created_at = excluded.created_at, updated_at = excluded.updated_at`,
      )
      .run(ref.id, ref.ownerId, ref.kind, ref.name, ref.notes, JSON.stringify(ref.assetIds), ref.createdAt, ref.updatedAt);
    return { ...ref };
  }
  async deleteReference(id: Id): Promise<void> {
    this.db.prepare("DELETE FROM refs WHERE id = ?").run(id);
  }

  async getGeneration(id: Id): Promise<Generation | null> {
    const r = this.db.prepare("SELECT * FROM generations WHERE id = ?").get(id) as GenerationRow | undefined;
    return r ? toGeneration(r) : null;
  }
  async listGenerations(ownerId: Id, page?: PageRequest): Promise<Page<Generation>> {
    const rows = (this.db.prepare("SELECT * FROM generations WHERE owner_id = ?").all(ownerId) as GenerationRow[])
      .map(toGeneration)
      .sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return pageSorted(rows, page, (g) => [g.createdAt, g.id], desc);
  }
  async saveGeneration(row: Generation): Promise<Generation> {
    validateGeneration(row);
    this.db
      .prepare(
        `INSERT INTO generations (id, owner_id, kind, prompt, model, params_json, references_json, job_id, output_asset_id, seed, source_asset_id, recast_mode, motion_guide, draft_sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id, kind = excluded.kind, prompt = excluded.prompt, model = excluded.model, params_json = excluded.params_json, references_json = excluded.references_json, job_id = excluded.job_id, output_asset_id = excluded.output_asset_id, seed = excluded.seed, source_asset_id = excluded.source_asset_id, recast_mode = excluded.recast_mode, motion_guide = excluded.motion_guide, draft_sha256 = excluded.draft_sha256, created_at = excluded.created_at`,
      )
      .run(
        row.id,
        row.ownerId,
        row.kind,
        row.prompt,
        row.model,
        JSON.stringify(row.params),
        JSON.stringify(row.references),
        row.jobId,
        row.outputAssetId,
        row.seed,
        row.sourceAssetId ?? null,
        row.recastMode ?? null,
        row.motionGuide ?? null,
        row.draftSha256 ?? null,
        row.createdAt,
      );
    return {
      ...row,
      params: { ...row.params },
      references: [...row.references],
      sourceAssetId: row.sourceAssetId ?? null,
      recastMode: row.recastMode ?? null,
      motionGuide: row.motionGuide ?? null,
      draftSha256: row.draftSha256 ?? null,
    };
  }

  async getAvatar(id: Id): Promise<Avatar | null> {
    const r = this.db.prepare("SELECT * FROM avatars WHERE id = ?").get(id) as AvatarRow | undefined;
    if (!r) return null;
    const views = this.db.prepare("SELECT * FROM avatar_views WHERE avatar_id = ?").all(id) as AvatarViewRow[];
    return toAvatar(r, views);
  }
  async listAvatars(ownerId: Id, page?: PageRequest): Promise<Page<Avatar>> {
    const rows = this.db.prepare("SELECT * FROM avatars WHERE owner_id = ?").all(ownerId) as AvatarRow[];
    const avatars = rows
      .map((r) => {
        const views = this.db.prepare("SELECT * FROM avatar_views WHERE avatar_id = ?").all(r.id) as AvatarViewRow[];
        return toAvatar(r, views);
      })
      .sort((a, b) => desc([a.createdAt, a.id], [b.createdAt, b.id]));
    return pageSorted(avatars, page, (a) => [a.createdAt, a.id], desc);
  }
  async saveAvatar(row: Avatar): Promise<Avatar> {
    validateAvatar(row);
    const write = this.db.transaction(() => {
      this.db
        .prepare(
          `INSERT INTO avatars (id, owner_id, name, look, style_pack_id, traits_json, source_asset_id, locked, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET owner_id = excluded.owner_id, name = excluded.name, look = excluded.look, style_pack_id = excluded.style_pack_id, traits_json = excluded.traits_json, source_asset_id = excluded.source_asset_id, locked = excluded.locked, created_at = excluded.created_at, updated_at = excluded.updated_at`,
        )
        .run(
          row.id,
          row.ownerId,
          row.name,
          row.look,
          row.stylePackId ?? null,
          JSON.stringify(row.traits ?? {}),
          row.sourceAssetId ?? null,
          row.locked ? 1 : 0,
          row.createdAt,
          row.updatedAt,
        );
      this.db.prepare("DELETE FROM avatar_views WHERE avatar_id = ?").run(row.id);
      const insert = this.db.prepare(
        `INSERT INTO avatar_views (id, avatar_id, label, asset_id, position) VALUES (?, ?, ?, ?, ?)`,
      );
      for (const view of row.views) insert.run(view.id, row.id, view.label, view.assetId, view.position);
    });
    write();
    return {
      ...row,
      stylePackId: row.stylePackId ?? null,
      traits: row.traits ?? {},
      sourceAssetId: row.sourceAssetId ?? null,
      views: [...row.views].sort((a, b) => a.position - b.position).map((v) => ({ ...v })),
    };
  }
  async deleteAvatar(id: Id): Promise<void> {
    this.db.prepare("DELETE FROM avatars WHERE id = ?").run(id);
  }

  private ordered(projectId: Id): Shot[] {
    return (this.db.prepare("SELECT * FROM shots WHERE project_id = ? ORDER BY idx ASC").all(projectId) as ShotRow[]).map(toShot);
  }

  private writeShots(projectId: Id, list: Shot[]): void {
    this.db.prepare("UPDATE shots SET idx = idx + 1000000 WHERE project_id = ?").run(projectId);
    list.forEach((s, i) => this.putShot({ ...s, index: i }));
  }

  private putShot(s: Shot): void {
    this.db
      .prepare(
        `INSERT INTO shots (id, project_id, idx, title, prompt, duration_sec, camera_preset_id, style_preset_id, start_from, start_image_asset_id, preview_asset_id, end_image_asset_id, mood, lighting, framing, spec_json, cut, references_json, latest_generation_id, trim_in_ms, trim_out_ms, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, idx = excluded.idx, title = excluded.title, prompt = excluded.prompt, duration_sec = excluded.duration_sec, camera_preset_id = excluded.camera_preset_id, style_preset_id = excluded.style_preset_id, start_from = excluded.start_from, start_image_asset_id = excluded.start_image_asset_id, preview_asset_id = excluded.preview_asset_id, end_image_asset_id = excluded.end_image_asset_id, mood = excluded.mood, lighting = excluded.lighting, framing = excluded.framing, spec_json = excluded.spec_json, cut = excluded.cut, references_json = excluded.references_json, latest_generation_id = excluded.latest_generation_id, trim_in_ms = excluded.trim_in_ms, trim_out_ms = excluded.trim_out_ms, created_at = excluded.created_at, updated_at = excluded.updated_at`,
      )
      .run(
        s.id,
        s.projectId,
        s.index,
        s.title,
        s.prompt,
        s.durationSec,
        s.cameraPresetId,
        s.stylePresetId,
        s.startFrom,
        s.startImageAssetId,
        s.previewAssetId ?? null,
        s.endImageAssetId ?? null,
        s.mood,
        s.lighting,
        s.framing ?? "",
        JSON.stringify(s.spec ?? {}),
        s.cut,
        JSON.stringify(s.references),
        s.latestGenerationId,
        s.trimInMs,
        s.trimOutMs,
        s.createdAt,
        s.updatedAt,
      );
  }
}
