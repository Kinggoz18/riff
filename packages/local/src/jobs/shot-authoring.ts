import { parseShotSpec, parseWorld, CAMERA_PRESETS, invalidInput, isFramingOption, iso, newId, systemClock, type Clock, type ReferenceUse, type Repository, type Shot, type Project } from "@riff/core";
import { ensurePlannerProject } from "./plan-api.js";
import { assertOwnMedia } from "./own-media.js";
import { projectShots } from "./sequence-api.js";

type Scope = { ownerId: string; repository: Repository; clock?: Clock };

async function ownedShot(opts: Scope & { shotId: string }): Promise<Shot> {
  const shot = await opts.repository.getShot(opts.shotId);
  const project = shot ? await opts.repository.getProject(shot.projectId) : null;
  if (!shot || !project || project.ownerId !== opts.ownerId) throw invalidInput("That shot was not found.", "Reload the page.");
  return shot;
}

/** Manual authoring works without a plan: the project is created on first use and new shots copy project cast and style. */
export async function addPlannerShot(opts: Scope & { projectId?: string; atIndex?: number; prompt?: string }): Promise<Shot> {
  const clock = opts.clock ?? systemClock;
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, projectId: opts.projectId, repository: opts.repository, clock });
  const shots = await projectShots(opts.repository, project.id);
  const index = Math.min(Math.max(Math.trunc(opts.atIndex ?? shots.length), 0), shots.length);
  const defaults = project.world.defaults;
  const now = iso(clock.now());
  return opts.repository.insertShot({
    id: newId("shot", clock), projectId: project.id, index, title: `Shot ${index + 1}`, prompt: (opts.prompt ?? "").trim(), durationSec: 4,
    cameraPresetId: null, stylePresetId: defaults?.stylePresetId ?? null, startFrom: "blank", startImageAssetId: null, mood: "", lighting: "", framing: "", cut: "continue",
    references: (defaults?.references ?? []).map(row => ({ ...row })), latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now,
  });
}

/** A copy keeps the authored inputs but no take, so it never claims another shot's video. */
export async function duplicatePlannerShot(opts: Scope & { shotId: string }): Promise<Shot> {
  const clock = opts.clock ?? systemClock;
  const source = await ownedShot(opts);
  const now = iso(clock.now());
  return opts.repository.insertShot({
    ...source, id: newId("shot", clock), index: source.index + 1, title: `${source.title} copy`, references: source.references.map(row => ({ ...row })),
    latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now,
  });
}

/** Removing a shot never deletes its media; existing takes stay in the Library. */
export async function removePlannerShot(opts: Scope & { shotId: string }): Promise<void> {
  const shot = await ownedShot(opts);
  await opts.repository.deleteShot(shot.id);
}

export async function movePlannerShot(opts: Scope & { shotId: string; toIndex: number }): Promise<Shot[]> {
  const shot = await ownedShot(opts);
  const count = (await projectShots(opts.repository, shot.projectId)).length;
  if (!Number.isInteger(opts.toIndex) || opts.toIndex < 0 || opts.toIndex >= count) throw invalidInput("That position is not in the short.", "Pick a position between the first and last shot.");
  return opts.repository.moveShot(shot.id, opts.toIndex);
}

const cleanReferences = (rows: unknown): ReferenceUse[] => {
  if (!Array.isArray(rows)) throw invalidInput("References must be a list.", "Reload the page.");
  return rows.filter((row): row is ReferenceUse => Boolean(row) && typeof row === "object");
};

const sourceKey = (use: ReferenceUse) => use.characterSource ?? `${use.source.type}:${use.source.id}`;

/**
 * Cast and style are chosen once; `apply` copies them onto every shot, otherwise shots keep their own overrides. Someone in the
 * film already keeps how they look, sound and dress, and so does anyone known by words alone: a list of pictures cannot name them.
 * A picture given for one of those, by their name, is theirs: they are not in the film twice.
 */
export async function setPlannerDefaults(opts: Scope & { projectId?: string; references: unknown; stylePresetId: string | null; apply?: boolean }) {
  const clock = opts.clock ?? systemClock;
  const project = await ensurePlannerProject({ ownerId: opts.ownerId, projectId: opts.projectId, repository: opts.repository, clock });
  const references = cleanReferences(opts.references);
  await assertOwnMedia({ repository: opts.repository, ownerId: opts.ownerId, uses: references, had: { uses: project.world.defaults?.references } });
  const now = iso(clock.now());
  const migrated = parseWorld({ ...project.world, memory: undefined, defaults: { references, stylePresetId: opts.stylePresetId || null } });
  const was = project.world.memory?.cast ?? [];
  const chosen = migrated.memory!.cast.map((item) => {
    const before = was.find((old) => old.id === item.id || old.references.some((use) => item.references.some((ref) => sourceKey(ref) === sourceKey(use))))
      ?? was.find((old) => !old.references.length && item.references.some((use) => use.character) && old.name.trim().toLowerCase() === item.name.trim().toLowerCase());
    if (!before) return item;
    return { ...before, references: item.references, ...(item.references.some((use) => use.character) ? { name: item.name } : {}), ...((item.kind === "product") !== (before.kind === "product") ? { kind: item.kind } : {}) };
  });
  // In the order they were in, then the new ones.
  const stay = was.flatMap((old) => { const now = chosen.filter((item) => item.id === old.id); return old.references.length || now.length ? now : [old]; });
  const cast = [...stay, ...chosen.filter((item) => !stay.includes(item))];
  const memory = { ...migrated.memory!, ...project.world.memory, cast, sceneReferences: migrated.memory!.sceneReferences, look: { ...migrated.memory!.look, ...project.world.memory?.look, stylePackId: opts.stylePresetId || null }, revision: (project.world.memory?.revision ?? 0) + 1 };
  const saved = await opts.repository.saveProject({ ...project, world: { ...project.world, memory, defaults: { references, stylePresetId: opts.stylePresetId || null } }, updatedAt: now });
  if (opts.apply) for (const shot of await projectShots(opts.repository, project.id)) await opts.repository.updateShot(shot.id, { references: references.map(row => ({ ...row })), stylePresetId: opts.stylePresetId || null, updatedAt: now });
  return saved;
}

export type ShotAuthorPatch = Partial<Pick<Shot, "spec" | "title" | "prompt" | "durationSec" | "cameraPresetId" | "stylePresetId" | "startFrom" | "startImageAssetId" | "endImageAssetId" | "mood" | "lighting" | "framing" | "cut" | "references" | "trimInMs" | "trimOutMs">>;

/** One validated edit path for every authored shot field; unknown fields are ignored, bad values are field errors. */
export function checkShotPatch(patch: Record<string, unknown>, cameraIds: ReadonlySet<string> = new Set(CAMERA_PRESETS.map(row => row.id))): ShotAuthorPatch {
  const out: ShotAuthorPatch = {};
  if ("spec" in patch) out.spec = parseShotSpec(patch.spec);
  if ("title" in patch) { if (typeof patch.title !== "string" || patch.title.length > 80) throw invalidInput("The shot name is too long.", "Use up to 80 characters."); out.title = patch.title; }
  if ("prompt" in patch) { if (typeof patch.prompt !== "string") throw invalidInput("The shot prompt is not text.", "Reload the page."); out.prompt = patch.prompt; }
  if ("durationSec" in patch) {
    const seconds = patch.durationSec;
    // No ceiling here: the Planner offers the render model's own documented lengths, and the model checks its own range.
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 1) throw invalidInput("Duration must be at least 1 second.", "Choose a listed duration.");
    out.durationSec = Math.round(seconds);
  }
  if ("cameraPresetId" in patch) { const id = patch.cameraPresetId; if (id !== null && (typeof id !== "string" || !cameraIds.has(id))) throw invalidInput("That camera is not listed.", "Choose a camera from the list."); out.cameraPresetId = id as string | null; }
  if ("stylePresetId" in patch) { const id = patch.stylePresetId; if (id !== null && typeof id !== "string") throw invalidInput("That style is not valid.", "Choose a style from the list."); out.stylePresetId = id as string | null; }
  if ("startFrom" in patch) { if (patch.startFrom !== "blank" && patch.startFrom !== "previous" && patch.startFrom !== "image") throw invalidInput("That start is not valid.", "Choose blank, previous shot or a picture."); out.startFrom = patch.startFrom; }
  if ("startImageAssetId" in patch) { const id = patch.startImageAssetId; if (id !== null && typeof id !== "string") throw invalidInput("That start picture is not valid.", "Pick a picture again."); out.startImageAssetId = id as string | null; }
  if ("endImageAssetId" in patch) { const id = patch.endImageAssetId; if (id !== null && typeof id !== "string") throw invalidInput("That end picture is not valid.", "Pick a picture again."); out.endImageAssetId = id as string | null; }
  if ("mood" in patch) { if (typeof patch.mood !== "string") throw invalidInput("The mood is not text.", "Reload the page."); out.mood = patch.mood; }
  if ("lighting" in patch) { if (typeof patch.lighting !== "string") throw invalidInput("The lighting is not text.", "Reload the page."); out.lighting = patch.lighting; }
  if ("framing" in patch) { if (typeof patch.framing !== "string" || !isFramingOption(patch.framing)) throw invalidInput("That shot type is not listed.", "Choose a shot type from the list."); out.framing = patch.framing; }
  if ("cut" in patch) { if (patch.cut !== "continue" && patch.cut !== "hard") throw invalidInput("That cut is not valid.", "Choose continue or hard cut."); out.cut = patch.cut; }
  if ("references" in patch) out.references = cleanReferences(patch.references);
  // Trims: whole milliseconds, the in point at or after the start, the out point (or none) after the in point.
  if ("trimInMs" in patch) { const ms = patch.trimInMs; if (typeof ms !== "number" || !Number.isInteger(ms) || ms < 0) throw invalidInput("The in point is not valid.", "Drag the in handle again."); out.trimInMs = ms; }
  if ("trimOutMs" in patch) { const ms = patch.trimOutMs; if (ms !== null && (typeof ms !== "number" || !Number.isInteger(ms) || ms <= (out.trimInMs ?? 0))) throw invalidInput("The out point is before the in point.", "Drag the out handle past the in handle."); out.trimOutMs = ms as number | null; }
  return out;
}

/** A plan copy shares media inputs, while every authored shot starts without a take. */
export async function renamePlannerProject(opts: Scope & { projectId: string; title: unknown }): Promise<Project> {
  const source = await opts.repository.getProject(opts.projectId);
  if (!source || source.ownerId !== opts.ownerId) throw invalidInput("That project was not found.", "Reload the page.");
  const title = typeof opts.title === "string" ? opts.title.replace(/\s+/g, " ").trim().slice(0, 60) : "";
  if (!title) throw invalidInput("Give the project a name.", "Type at least one character.");
  const clock = opts.clock ?? systemClock;
  return opts.repository.saveProject({ ...source, title, updatedAt: iso(clock.now()) });
}

/**
 * The world a copy starts with. Everything the person wrote or chose for the film is kept. Two things are not: a paid sound
 * extra is off until the person turns it on for this film (a copy made to try again should not buy it silently), and the
 * speech route chosen once clips existed is cleared, because the copy has no clips and follows its model afresh.
 */
export function copiedWorld<W extends Project["world"]>(world: W): W {
  const sound = (world as { sound?: Record<string, unknown> | null }).sound;
  if (!sound) return world;
  const { modelSpeech: _route, ...kept } = sound;
  void _route;
  return { ...world, sound: { ...kept, effects: false, makeMusic: false } };
}

/** A film's script knows its shots by their ids, and a copy's shots have ids of their own: with the old ones, every shot of a copy stood under its first scene. */
function withShotIds<W extends Project["world"]>(world: W, ids: ReadonlyMap<string, string>): W {
  const { script } = world;
  if (!script) return world;
  const own = <T,>(row: Record<string, T> | undefined) => (row ? Object.fromEntries(Object.entries(row).flatMap(([id, value]) => (ids.has(id) ? [[ids.get(id)!, value] as const] : []))) : undefined);
  return { ...world, script: { ...script, notes: own(script.notes) ?? {}, ...(script.madeFrom ? { madeFrom: own(script.madeFrom)! } : {}) } };
}

export async function duplicatePlannerProject(opts: Scope & { projectId: string }): Promise<Project> {
  const source = await opts.repository.getProject(opts.projectId);
  if (!source || source.ownerId !== opts.ownerId) throw invalidInput("That project was not found.", "Reload the page.");
  const clock = opts.clock ?? systemClock; const now = iso(clock.now());
  const shots = await projectShots(opts.repository, source.id), ids = new Map(shots.map((shot) => [shot.id, newId("shot", clock)]));
  const copy = await opts.repository.saveProject({ ...source, id: newId("project", clock), title: `${source.title} copy`, world: withShotIds(copiedWorld(source.world), ids), createdAt: now, updatedAt: now });
  for (const shot of shots) await opts.repository.insertShot({ ...shot, id: ids.get(shot.id)!, projectId: copy.id, latestGenerationId: null, trimInMs: 0, trimOutMs: null, createdAt: now, updatedAt: now });
  return copy;
}
