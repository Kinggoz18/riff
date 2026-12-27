import { changedIn, shotAsWritten,
  plannedFormat,
  shotCraftOn,
  FIX_KINDS, invalidInput, isAspectRatio, isProviderKind, loadRoleModel, parseEditRegion, parseModelOverride, parseRolePick, picksForTier, providerPresets, regionWords, shotFacts, shotPromptRoom, shownRules, takeContext, withContext,
  type EditRegion, type FixKind, type ProviderKind, type HashFactory, type Job, type JobQueue, type ModelRole, type Repository,
} from "@riff/core";
import type { SecretBox } from "../secrets/secrets.js";
import type { SettingsStore } from "../settings/settings-store.js";
import { clientForRole } from "../provider/for-role.js";
import { enqueueEditJob } from "./edit-api.js";
import { enqueueImageJob } from "./image-api.js";
import { enqueueImproveJob } from "./plan-api.js";

type Deps = { queue: JobQueue; settings: SettingsStore; secrets: SecretBox; repository: Repository; hash: HashFactory };

/** What a change may say. Longer words are a brief, not a change. */
export const IMPROVE_CHANGE_MAX = 600;

function roles(settings: SettingsStore): Record<ModelRole, string> {
  const set = settings.getModelRoles();
  if (set.planner) return set;
  return { ...picksForTier("medium"), ...Object.fromEntries(Object.entries(set).filter(([, v]) => v)) } as Record<ModelRole, string>;
}

/** The most characters the model in `role` takes, or null when it cannot be read (Improve then runs without a limit). */
async function promptMaxFor(deps: Deps, role: ModelRole): Promise<number | null> {
  return (await promptModelFor(deps, role)).promptMax;
}

/** The role's model, or the one a shot goes to (`sentTo`), and the most prompt characters it lists; both null when it cannot be read. */
async function promptModelFor(deps: Deps, role: ModelRole, sentTo?: string): Promise<{ id: string | null; promptMax: number | null }> {
  try {
    const { client, pick } = clientForRole({ roles: { ...roles(deps.settings), ...(sentTo ? { [role]: sentTo } : {}) }, role, getKey: (kind) => deps.secrets.getText(kind) });
    const model = await loadRoleModel(client, pick);
    return { id: pick.id, promptMax: model.caps.promptMax ?? null };
  } catch {
    return { id: null, promptMax: null };
  }
}

/**
 * Who and what a shot or take holds, from its project: the cast looks, the product and the place, and the cast names Improve
 * may use. A take outside a project has none.
 */
async function projectContext(deps: Deps, ownerId: string, projectId: string | null, shotId: string | null, words: string, looks: "kept" | "said" = "kept", media: "image" | "video" = "video") {
  const project = projectId ? await deps.repository.getProject(projectId) : null;
  if (!project || project.ownerId !== ownerId) return { context: "", castNames: [] as string[], shot: null, world: null };
  const shot = shotId ? await deps.repository.getShot(shotId) : null;
  // What the plan kept beside the shot is read by the words as they stand now, so nothing pulls new words back to the old ones.
  const own = shot && shot.projectId === project.id ? { ...shot, spec: shotAsWritten({ ...shot, prompt: words.trim() || shot.prompt }).spec } : null;
  const cast = project.world.memory?.cast ?? [];
  const subjectIds = (own?.spec?.subjects ?? []).flatMap((subject) => (subject.castId ? [subject.castId] : []));
  // The project's place is the plan's: a shot of the plan is improved knowing it, a take made in Create is not.
  const setting = own?.spec?.setting ?? /Setting: ([^\n]+?)\.?$/m.exec(words)?.[1] ?? (own ? project.world.memory?.scene?.setting : null) ?? null;
  return { context: takeContext({ cast, words, subjectIds, setting, looks: own ? looks : "kept", changed: changedIn(own?.spec), ...(media === "video" ? { turning: (own?.spec?.subjects ?? []).filter((row) => row.turns).map((row) => row.label) } : {}) }), castNames: cast.filter((item) => !item.missing).map((item) => item.name), shot: own, world: project.world };
}

/**
 * Improve a prompt before anything is made. It knows the shot's people, product and place, whether the clip starts from a
 * picture, and how long the prompt may be for the model it is for. A Planner shot keeps its labelled lines as written, and is
 * improved the way its storyboard was written: by its film's kind and style, with everything the shot already says in view.
 */
export async function enqueuePromptImprove(opts: Deps & {
  ownerId: string; projectId: string; groupId: string; prompt: string; modelId: string | null; media: "video" | "image";
  shotId?: string | null; imageToVideo?: boolean; castNames?: string[];
}): Promise<Job> {
  const known = await projectContext(opts, opts.ownerId, opts.projectId, opts.shotId ?? null, opts.prompt, opts.media === "video" ? "said" : "kept", opts.media);
  const planner = Boolean(known.shot);
  // A shot may go to another model than the one in Settings, with less room or more: its words are written to fit where it goes.
  const route = opts.media === "video" ? known.shot?.spec?.route : undefined, sentTo = route && !route.problem && route.model ? route.model : undefined;
  const target = await promptModelFor(opts, opts.media === "image" ? "image" : "videoPreview", sentTo);
  const max = target.promptMax;
  // A Planner shot gets the app's scene, cast and look lines after it, in the same room the planner and the screen use; a Create prompt gets camera, look and style.
  const maxChars = planner ? shotPromptRoom(max, target.id) : max ? Math.max(200, max - 300) : null;
  // A shot's words for its clip. Facts are read from the words as they stand now, which the person may have changed since the plan.
  const storyboard = known.shot && known.world && opts.media === "video" ? {
    id: known.shot.id,
    film: shownRules({ format: plannedFormat(known.world.format, known.shot.spec), stylePackId: known.world.memory?.look.stylePackId }, Boolean(known.world.script), true, shotCraftOn(known.shot.spec, { stylePackId: known.world.memory?.look.stylePackId, modelId: target.id })),
    facts: shotFacts({ ...known.shot, prompt: opts.prompt }, known.world.memory?.look.stylePackId),
  } : null;
  return enqueueImproveJob({
    ...opts,
    imageToVideo: opts.imageToVideo === true || Boolean(known.shot?.startImageAssetId) || known.shot?.cut === "continue",
    castNames: [...new Set([...(opts.castNames ?? []), ...known.castNames])],
    media: opts.media, context: known.context, maxChars, planner, ...(storyboard ? { shot: storyboard } : {}),
  });
}

/** One take to improve: its media, the words it was made from, and the shot and project it belongs to. */
async function readTake(deps: Deps, ownerId: string, jobId: string, picture?: { assetId: string; shotId?: string }) {
  // A picture from Assets (the Editor's media bin) may have no job and no shot: only the picture itself goes in.
  if (!jobId && picture && !picture.shotId) {
    const asset = await deps.repository.getAsset(picture.assetId);
    if (!asset || asset.ownerId !== ownerId || asset.kind !== "image") throw invalidInput("That picture was not found.", "Choose the picture again.");
    return { job: { id: "" }, media: "image" as const, assetId: asset.id, words: "", projectId: null, shotId: null, aspectRatio: null as string | null };
  }
  // A shot's picture may have been uploaded, with no job behind it: it is read from the shot.
  if (!jobId && picture?.shotId) {
    const asset = await deps.repository.getAsset(picture.assetId);
    const shot = await deps.repository.getShot(picture.shotId);
    const project = shot ? await deps.repository.getProject(shot.projectId) : null;
    if (!asset || asset.ownerId !== ownerId || asset.kind !== "image" || !shot || project?.ownerId !== ownerId) throw invalidInput("That picture was not found.", "Choose the shot's picture again.");
    return { job: { id: "" }, media: "image" as const, assetId: asset.id, words: shot.prompt, projectId: shot.projectId, shotId: shot.id, aspectRatio: project.aspectRatio as string | null };
  }
  const job = await deps.queue.get(jobId);
  if (!job || job.ownerId !== ownerId || job.status !== "succeeded") throw invalidInput("That take was not found.", "Choose a finished take.");
  const payload = job.payload as { prompt?: string; userText?: string; projectId?: string | null; shotId?: string | null; aspectRatio?: string; take?: { shotId: string | null; projectId: string | null }; name?: string };
  const result = job.result as { assetId?: string; assetIds?: string[] } | null;
  if (job.kind === "image") {
    const assetId = result?.assetIds?.[0];
    if (!assetId) throw invalidInput("That take has no picture.", "Choose a finished take.");
    return { job, media: "image" as const, assetId, words: payload.userText ?? payload.prompt ?? "", projectId: payload.projectId ?? null, shotId: payload.shotId ?? null, aspectRatio: payload.aspectRatio ?? null };
  }
  if (job.kind === "video" || (job.kind === "edit" && payload.take)) {
    const assetId = result?.assetId;
    if (!assetId) throw invalidInput("That take has no clip.", "Choose a finished take.");
    const source = job.kind === "edit" ? await deps.queue.get((payload.take as { sourceJobId?: string } | undefined)?.sourceJobId ?? "") : null;
    const words = job.kind === "edit" ? ((source?.payload as { userText?: string; prompt?: string } | undefined)?.userText ?? (source?.payload as { prompt?: string } | undefined)?.prompt ?? "") : payload.userText ?? payload.prompt ?? "";
    return { job, media: "video" as const, assetId, words, projectId: payload.take?.projectId ?? payload.projectId ?? null, shotId: payload.take?.shotId ?? payload.shotId ?? null, aspectRatio: payload.aspectRatio ?? null };
  }
  throw invalidInput("Only pictures and clips can be improved.", "Choose a picture or a clip.");
}

/**
 * Improve a take that is already made. Only the take itself goes in, with a change in words, and optionally a marked area and,
 * for a clip, a span of seconds. Who and what is in it goes in as words, so the model keeps them. A picture comes back as a
 * new picture take; a clip comes back as a new take of the same shot.
 */
export async function enqueueImproveTake(opts: Deps & {
  ownerId: string; groupId: string; jobId: string; change: unknown; region?: unknown; startSec?: unknown; endSec?: unknown; assetId?: unknown; shotId?: unknown;
  /** A clip only: what kind of change (how it looks, how it moves, or a free cut or hold). Absent is a look change. */
  kind?: unknown;
  /** Another app's own key for this request: the same key and request return the same job instead of a new one. */
  replayKey?: string;
  /** A picture only: the size to make it at, one the picture edit model lists. Absent is that model's default size. */
  resolution?: unknown;
  /** A picture only: the shape to make it at. Absent keeps the picture's own shape. */
  aspectRatio?: unknown;
}): Promise<Job> {
  const change = typeof opts.change === "string" ? opts.change.replace(/\s+/g, " ").trim() : "";
  const fixKind: FixKind = FIX_KINDS.find((kind) => kind === opts.kind) ?? "look";
  const free = fixKind === "cut" || fixKind === "hold";
  if (!change && !free) throw invalidInput("Say what should change.", "");
  if (change.length > IMPROVE_CHANGE_MAX) throw invalidInput(`Keep the change under ${IMPROVE_CHANGE_MAX} characters.`, "Say the one thing to change.");
  const region: EditRegion | null = parseEditRegion(opts.region);
  if (opts.region && !region) throw invalidInput("Mark a bigger area.", "Drag a box over the part to change.");
  const take = await readTake(opts, opts.ownerId, opts.jobId, typeof opts.assetId === "string" ? { assetId: opts.assetId, ...(typeof opts.shotId === "string" ? { shotId: opts.shotId } : {}) } : undefined);
  const known = await projectContext(opts, opts.ownerId, take.projectId, take.shotId, take.words, "kept", take.media);
  if (take.media === "image") {
    if (opts.aspectRatio !== undefined && opts.aspectRatio !== null && !isAspectRatio(opts.aspectRatio)) throw invalidInput("That shape is not offered.", "Pick a listed shape, or leave it out to keep the picture's own.");
    const cap = await promptMaxFor(opts, "imageEdit");
    const words = region ? `Change only this${regionWords(region)}: ${change.replace(/[.\s]+$/, "")}. Keep everything else exactly as it is.` : `Change this: ${change.replace(/[.\s]+$/, "")}. Keep everything else exactly as it is: the same people, faces, clothes, objects, place, light and framing.`;
    const filmShape = known.shot ? (await opts.repository.getProject(known.shot.projectId))?.aspectRatio ?? null : null;
    // Room is kept for the line that says which picture is being changed.
    const prompt = withContext(words, known.context, cap ? Math.max(200, cap - 260) : null);
    return enqueueImageJob({
      ownerId: opts.ownerId,
      body: {
        prompt, useAs: "edit", editSource: { assetId: take.assetId, sourceJobId: take.job.id, change }, references: [], stylePresetId: null, lookPresetId: null, sendAsWritten: true, n: 1,
        // A shape picked wins. A shot's picture is the start of a clip of its film, so it keeps the film's shape. Any other picture
        // keeps its own shape, measured from the picture, whatever was recorded when it was made.
        ...(isAspectRatio(opts.aspectRatio) ? { aspectRatio: opts.aspectRatio } : filmShape ? { aspectRatio: filmShape } : {}),
        ...(typeof opts.resolution === "string" && opts.resolution.trim() ? { resolution: opts.resolution.trim().slice(0, 40) } : {}),
        // A shot's improved picture is a new picture take of that shot; it waits for Use this picture.
        ...(known.shot ? { projectId: known.shot.projectId, shotId: known.shot.id, shotPicture: "first" } : {}),
        retry: true, groupId: opts.groupId, ...(opts.replayKey ? { idempotencyKey: opts.replayKey } : {}),
      },
      queue: opts.queue, settings: opts.settings, secrets: opts.secrets, repository: opts.repository, hash: opts.hash,
    });
  }
  const asset = await opts.repository.getAsset(take.assetId);
  const length = asset?.durationSec ?? 0;
  const startSec = typeof opts.startSec === "number" && Number.isFinite(opts.startSec) ? Math.max(0, opts.startSec) : null;
  const endSec = typeof opts.endSec === "number" && Number.isFinite(opts.endSec) ? Math.min(length || Infinity, opts.endSec) : null;
  if (startSec !== null && endSec !== null && endSec - startSec < 0.5) throw invalidInput("Choose at least half a second to change.", "Move the end later.");
  const span = startSec !== null && endSec !== null && (startSec > 0.05 || (length > 0 && endSec < length - 0.05));
  if (free) {
    // Cut the clip at a moment, or hold that frame to the end: made here, no model, no charge.
    if (startSec === null) throw invalidInput("Choose the moment.", "Move the start marker to where the clip should end or hold.");
    return enqueueEditJob({
      ownerId: opts.ownerId, groupId: opts.groupId, again: !opts.replayKey,
      body: { op: "fix", fixKind, assetId: take.assetId, name: asset?.name ?? "Take", prompt: fixKind === "cut" ? `End the clip at ${startSec.toFixed(1)} s` : `Hold the frame at ${startSec.toFixed(1)} s to the end`, startMs: Math.round(startSec * 1000), take: { sourceJobId: take.job.id, shotId: known.shot?.id ?? null, projectId: known.shot?.projectId ?? take.projectId } },
      queue: opts.queue, repository: opts.repository, settings: opts.settings, secrets: opts.secrets, hash: opts.hash,
    });
  }
  // Seconds that move wrong are re-made on the model the take itself was made on (the same look), found on the take's own job.
  const madeOn = fixKind === "motion" ? await takeMadeOn(opts.queue, take.job) : null;
  if (fixKind === "motion" && !span) throw invalidInput("Mark the seconds that move wrong.", "To make the whole clip again, use Reshoot.");
  return enqueueEditJob({
    ownerId: opts.ownerId, groupId: opts.groupId, again: !opts.replayKey, onModel: madeOn,
    body: {
      op: "fix", assetId: take.assetId, name: asset?.name ?? "Take", prompt: change, context: known.context,
      ...(fixKind === "motion" ? { fixKind } : {}),
      ...(region && fixKind !== "motion" ? { region } : {}),
      ...(span ? { startMs: Math.round(startSec! * 1000), endMs: Math.round(endSec! * 1000) } : {}),
      take: { sourceJobId: take.job.id, shotId: known.shot?.id ?? null, projectId: known.shot?.projectId ?? take.projectId },
    },
    queue: opts.queue, repository: opts.repository, settings: opts.settings, secrets: opts.secrets, hash: opts.hash,
  });
}

/** The model a video take was made on: what its job recorded when it ran, else what it was asked for. */
export function takeModel(job: { payload: unknown; checkpoint?: unknown; result?: unknown } | null): { provider: ProviderKind; id: string } | null {
  const ran = (job?.checkpoint as { videoModel?: { provider?: string; id?: string } } | null)?.videoModel;
  if (ran?.id && typeof ran.provider === "string" && isProviderKind(ran.provider)) return { provider: ran.provider, id: ran.id };
  const payload = job?.payload as { model?: string; modelOverride?: unknown } | null;
  // A model picked for the take says whose it is. One that is only named is looked up by that name first.
  const asked = parseModelOverride(payload?.modelOverride) ?? providerPresets().find((row) => row.id === payload?.model) ?? parseRolePick(String(payload?.model ?? ""));
  return asked ? { provider: asked.provider, id: asked.id } : null;
}

/** The model a take was made on; an improved clip's is the one of the take it came from. */
export async function takeMadeOn(queue: JobQueue, job: Pick<Job, "kind" | "payload" | "checkpoint" | "result"> | null): Promise<{ provider: ProviderKind; id: string } | null> {
  return takeModel(job?.kind === "edit" ? await queue.get((job.payload as { take?: { sourceJobId?: string } }).take?.sourceJobId ?? "") : job);
}

/**
 * An improved clip shown as what it is to the person: a new take of the same shot. It keeps the take it came from (words,
 * model, shot, shape) and points at the improved clip. Lists that show takes use this, so an improvement needs no screen of its own.
 */
export function asImprovedTake<J extends { id: string; kind: string; payload: unknown; result?: unknown }>(job: J, source: { payload: unknown } | null): J | null {
  const payload = job.payload as { op?: string; prompt?: string; take?: { sourceJobId: string; shotId: string | null; projectId: string | null } } | null;
  if (job.kind !== "edit" || payload?.op !== "fix" || !payload.take) return null;
  const base = (source?.payload ?? {}) as Record<string, unknown>;
  return {
    ...job,
    kind: "video",
    payload: { ...base, shotId: payload.take.shotId, projectId: payload.take.projectId, improvedFrom: { jobId: payload.take.sourceJobId, change: payload.prompt ?? "" } },
  };
}

/**
 * Takes for a list: clip improvements become takes of their shot. Other edits (a Planner voice line, a lip sync) stay as they
 * are when the list shows them (`keepOtherEdits`), and are left out of a list of takes only.
 */
export async function withImprovedTakes<J extends { id: string; kind: string; payload: unknown; result?: unknown }>(jobs: readonly J[], getJob: (id: string) => Promise<{ payload: unknown } | null>, opts: { keepOtherEdits?: boolean } = {}): Promise<J[]> {
  const out: J[] = [];
  for (const job of jobs) {
    if (job.kind !== "edit") { out.push(job); continue; }
    const sourceId = (job.payload as { take?: { sourceJobId?: string } } | null)?.take?.sourceJobId;
    if (!sourceId) { if (opts.keepOtherEdits) out.push(job); continue; }
    const shown = asImprovedTake(job, await getJob(sourceId));
    if (shown) out.push(shown);
  }
  return out;
}
