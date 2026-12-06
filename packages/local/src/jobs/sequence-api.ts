import { invalidInput, newId, sequenceClipForShot, type Repository, type Sequence, type SequenceEdit, type Shot, type Clock, type Asset, type Generation } from "@riff/core";

export async function projectShots(repository: Repository, projectId: string): Promise<Shot[]> {
  const shots: Shot[] = []; let cursor: string | undefined;
  do { const page = await repository.listShots(projectId, { limit: 200, cursor }); shots.push(...page.items); cursor = page.nextCursor ?? undefined; } while (cursor);
  return shots;
}

/** Seed legacy order/ranges once; the owned repository atomically keeps an existing head. */
export async function ensureEditorSequence(opts: { ownerId: string; projectId: string; repository: Repository }): Promise<Sequence> {
  const existing = await opts.repository.getSequence(opts.ownerId, opts.projectId);
  if (existing) return existing;
  const project = await opts.repository.getProject(opts.projectId);
  if (project?.ownerId !== opts.ownerId) throw invalidInput("That edit was not found.", "Choose an owned project.");
  const clips = [];
  for (const shot of await projectShots(opts.repository, project.id)) {
    const generation = shot.latestGenerationId ? await opts.repository.getGeneration(shot.latestGenerationId) : null;
    const gen = generation?.ownerId === opts.ownerId ? generation : null;
    const candidate = gen?.outputAssetId ? await opts.repository.getAsset(gen.outputAssetId) : null;
    const asset = candidate?.ownerId === opts.ownerId && candidate.kind === "video" ? candidate : null;
    clips.push(sequenceClipForShot(shot, gen, asset));
  }
  return opts.repository.initializeSequence(opts.ownerId, project.id, clips);
}

export async function editEditorSequence(opts: { ownerId: string; projectId: string; expectedRevision: number; edit: SequenceEdit; repository: Repository }): Promise<Sequence> {
  await ensureEditorSequence(opts);
  return opts.repository.changeSequence(opts.ownerId, opts.projectId, opts.expectedRevision, opts.edit);
}

/** An explicit media handoff can restore a removed use without changing authored shots. */
export async function includeEditorShot(opts: { ownerId: string; projectId: string; shot: Shot; repository: Repository; clock?: Clock;
  /** Put the clip right after this one (a Recast of a clip lands beside it); otherwise it goes at the end. */
  afterClipId?: string }): Promise<{ projectId: string; projectTitle: string; shotId: string }> {
  const sequence = await ensureEditorSequence(opts);
  const project = await opts.repository.getProject(opts.projectId);
  const generation = opts.shot.latestGenerationId ? await opts.repository.getGeneration(opts.shot.latestGenerationId) : null;
  const asset = generation?.outputAssetId ? await opts.repository.getAsset(generation.outputAssetId) : null;
  if (!project || generation?.ownerId !== opts.ownerId || asset?.ownerId !== opts.ownerId || asset.kind !== "video") throw invalidInput("The clip could not be added.", "Choose a finished owned clip.");
  const existing = sequence.clips.find(clip => clip.generationId === generation.id || clip.assetId === asset.id);
  if (existing) return { projectId: project.id, projectTitle: project.title, shotId: existing.id };
  const clip = { ...sequenceClipForShot(opts.shot, generation, asset), id: newId("clip", opts.clock) };
  const after = opts.afterClipId ? sequence.clips.findIndex(row => row.id === opts.afterClipId) : -1;
  await opts.repository.changeSequence(opts.ownerId, project.id, sequence.revision, { action: "add", clip, ...(after >= 0 ? { at: after + 1 } : {}) });
  return { projectId: project.id, projectTitle: project.title, shotId: clip.id };
}

export async function ownedSequenceTake(repository: Repository, ownerId: string, generationId: string): Promise<{ generation: Generation; asset: Asset }> {
  const generation = await repository.getGeneration(generationId);
  const asset = generation?.outputAssetId ? await repository.getAsset(generation.outputAssetId) : null;
  if (generation?.ownerId !== ownerId || asset?.ownerId !== ownerId || asset?.kind !== "video" || !asset.durationSec) throw invalidInput("That take was not found.", "Choose a finished owned take.");
  return { generation, asset };
}
