import { DEFAULT_SOUND, defaultProviderFor, effectiveTalking, endPicturesDue, filmKey, filmPictureModel, modelSpeech, parseRolePick, plannerProjectOf, type Job, type ModelRole, type Project, type Shot, type UsageMeter } from "@riff/core";
import type { Ledger } from "../ledger/reservations.js";
import type { QaStore } from "../qa/store.js";
import { attachQa } from "../qa/view.js";
import { usageForJobs } from "../usage/usage-api.js";
import type { QuoteEnv } from "../usage/quote-job.js";
import { framesOnlyShots } from "./end-pictures.js";
import { readGenerateCaps } from "./generate-caps.js";
import { withImprovedTakes } from "./improve-api.js";
import { formatInputs, routedRuns } from "./plan-api.js";
import { decideFilmSpeech, effectsStatus, fitShotsToVoices, lipSyncStatus, musicStatus, projectSound, readSpeechVoices, voiceStatus } from "./planner-sound.js";
import { projectShots } from "./sequence-api.js";
import { draftTakesLastFrame } from "./shot-pictures.js";
import { refreshShotRoutes, routeLines, type RouteSummary } from "./shot-route.js";

/** What a film is read with: whose it is, and the stores and settings its work, prices and checks are in. */
export type FilmEnv = QuoteEnv & { usage: UsageMeter; ledger: Pick<Ledger, "openCount">; qa: QaStore };

/** The model a film's clips are made on, from its shots: one can be picked on them, so the default is not always it. */
export const draftModelOf = (shots: readonly Shot[]): string | null => shots.find((shot) => shot.spec?.route?.model)?.spec?.route?.model ?? null;

/**
 * A film as it is now: its shots with the model each goes to, every take, picture and sound made for it with its check, what
 * is still to make, what is connected and what it has cost. The Planner screen and the tools an AI app calls both read this,
 * so they never say two things about one film. `projects` are the person's, which tell a film from its alternatives.
 */
export async function readFilm(env: FilmEnv, opened: Project, projects: readonly Project[]) {
  const { ownerId, repository, queue, settings, secrets } = env;
  // The work comes first, then the film: a job seen here as done is then seen with what it made. Read the other way round, a plan
  // that landed in between was shown as ready beside the shots it had just taken the place of.
  const filter: { ownerId: string; kind: Array<"plan" | "image" | "video" | "stitch" | "qa" | "edit"> } = { ownerId, kind: ["plan", "image", "video", "stitch", "qa", "edit"] };
  const root = opened.world.variantOf ?? opened.id;
  // Newest first, and nothing of a film is older than the film it was made in: an account's earlier work is never read.
  const since = projects.find((row) => row.id === root)?.createdAt ?? opened.createdAt;
  const all: Job[] = []; let cursor: string | undefined;
  do { const page = await queue.list(filter, { limit: 200, cursor }); all.push(...page.items); cursor = (page.items.at(-1)?.createdAt ?? "") >= since ? page.nextCursor ?? undefined : undefined; } while (cursor);
  let project = (await repository.getProject(opened.id)) ?? opened;
  let shots = await projectShots(repository, project.id);
  // Every read of the plan routes its shots again, so a change of Settings model, keys, blocking, a length or a picture shows
  // on the shot (and in what the next run will be asked to confirm) before anything is sent.
  let routing: { routes: Array<{ model: string; name: string; shots: number[]; reason: string | null }>; problems: RouteSummary["problems"]; lines: string[]; rooms: RouteSummary["rooms"] } = { routes: [], problems: [], lines: [], rooms: {} };
  try {
    // Length follows the voice: a talking shot with its voice and no clip yet shows the length it will be made at.
    shots = await fitShotsToVoices({ ownerId, project, shots, queue, repository });
    const making = all.some((job) => (job.kind === "plan" || job.kind === "video") && (job.status === "queued" || job.status === "running") && plannerProjectOf(job.payload) === project.id);
    const routed = await refreshShotRoutes({ settleJoins: !making, settings, secrets, repository, storage: env.getStorage(), dataDir: env.dataDir, ownerId, projectId: project.id, runs: await routedRuns(repository, project.id, env.dataDir) });
    if (routed.shots.length === shots.length) shots = routed.shots;
    routing = { routes: routed.routes, problems: routed.problems, lines: routeLines(routed), rooms: routed.rooms };
  } catch { /* the plan still opens; the send routes each shot again */ }
  // One speech route for the whole film, from its video model; kept once a clip exists. Decided here so the voices, the
  // lip sync and the cut all read the same answer.
  try { project = await decideFilmSpeech({ project, shots, settings, repository }); } catch { /* the route is decided at the first render */ }
  const family = new Set(projects.filter((row) => row.id === root || row.world.variantOf === root).map((row) => row.id));
  const ids = new Set(all.filter((job) => { const id = plannerProjectOf(job.payload); return id === project.id || (job.kind === "plan" && id && family.has(id)); }).map((job) => job.id));
  // Voice lines and lip syncs are edits the Planner tracks as they are; only clip improvements are shown as takes.
  const listed = await withImprovedTakes(all.filter((job) => ids.has(job.id) || (job.kind === "qa" && ids.has((job.payload as { sourceJobId: string }).sourceJobId))), (id) => queue.get(id), { keepOtherEdits: true });
  const checks = settings.getQa();
  const jobs = await attachQa({
    jobs: listed.filter((job) => job.kind !== "qa"), qaJobs: listed.filter((job) => job.kind === "qa"),
    store: env.qa, maxReshoots: checks.maxReshoots, floor: checks.floor, autoReshoot: checks.autoReshoot,
  });
  const caps = await readGenerateCaps({ settings, secrets });
  const modelRoles = settings.getModelRoles();
  const connected = (provider: Parameters<typeof secrets.last4>[0]) => Boolean(secrets.last4(provider));
  const canPlan = connected(parseRolePick(settings.getModelRoles().planner)?.provider ?? defaultProviderFor("planner"));
  const roleConnected = (role: ModelRole) => connected(parseRolePick(modelRoles[role])?.provider ?? defaultProviderFor(role));
  const lastAssetId: Record<string, string> = {};
  for (const shot of shots) {
    if (!shot.latestGenerationId) continue;
    const made = await repository.getGeneration(shot.latestGenerationId);
    const id = (made?.params as { lastAssetId?: unknown } | undefined)?.lastAssetId;
    if (typeof id === "string" && id) lastAssetId[shot.id] = id;
  }
  const seq = await repository.getSequence(ownerId, project.id);
  const sequenceMs: { byShot: Record<string, number>; totalMs: number } | null = seq ? { byShot: {}, totalMs: 0 } : null;
  for (const clip of seq?.clips ?? []) {
    const kept = Math.max(0, (clip.trimOutMs ?? clip.sourceDurationMs) - clip.trimInMs);
    sequenceMs!.totalMs += kept;
    if (clip.shotId) sequenceMs!.byShot[clip.shotId] = (sequenceMs!.byShot[clip.shotId] ?? 0) + kept;
  }
  // Following the model: speech is settled from the routed model's live schema (saved on the shot), else its playbook.
  const routed = shots.find((shot) => shot.spec?.route?.model)?.spec?.route;
  const speechNow = modelSpeech(routed, parseRolePick(routed?.model ?? modelRoles.videoPreview ?? "")?.id);
  const status = { ownerId, project, shots, queue };
  const voice = await voiceStatus(status);
  const effects = await effectsStatus(status);
  const musicBed = await musicStatus(status);
  const lipSync = await lipSyncStatus(status);
  const endPictures = project.world.endPictures !== false;
  const music = project.world.sound?.music ?? null, track = music ? await repository.getAsset(music.assetId) : null;
  const sound = {
    ...projectSound(project.world), talking: effectiveTalking(project.world.sound ?? DEFAULT_SOUND, speechNow), inputs: formatInputs(project.world),
    voiceLines: voice.lines, voicesMissing: voice.missing.length, voiceCharacters: voice.missing.reduce((sum, line) => sum + line.text.length, 0), voiceWords: voice.words, voiceDefaults: voice.defaults,
    ...(music && track?.ownerId !== ownerId ? { /** The sound chosen as its music was deleted from the library. */ musicGone: true } : {}), makeMusic: project.world.sound?.makeMusic === true, musicDue: musicBed.due, musicSeconds: musicBed.seconds, canMusic: roleConnected("music"),
    voices: await readSpeechVoices({ settings, secrets }), canSpeak: roleConnected("speech"), canLipSync: roleConnected("lipSync"), lipSyncMissing: lipSync.missing.length, lipSyncSynced: lipSync.synced,
    effectsMissing: effects.missing.length, /** How long each clip that lacks its sound is. */ effectsSeconds: effects.missing.map((line) => line.clipSec), canEffects: roleConnected("sfx"), talkingChoice: project.world.sound?.talking ?? "voice", modelSpeaks: speechNow === "native", endPictures,
    endPicturesDue: endPictures && await draftTakesLastFrame({ settings, secrets, model: draftModelOf(shots) }) ? endPicturesDue(shots, { framesOnly: await framesOnlyShots({ settings, secrets }, shots, project.world), lastFrames: lastAssetId }).map((shot) => shot.id) : [],
  };
  return {
    project, shots, routing, sound,
    jobs: await Promise.all(jobs.map(async (job) => { const sha = (job.result as { artifactSha256?: string } | null)?.artifactSha256; return { ...job, approved: Boolean(sha) && await env.qa.takeApproved(job.id, sha!) }; })),
    modelRoles, caps, sequenceMs, canPlan, canImage: roleConnected("image"), canRender: roleConnected("videoPreview"), canHd: roleConnected("videoFinal"), canScore: roleConnected("qaVision"),
    budget: { ...settings.getBudget(), projectCallsUsed: await env.ledger.openCount({ projectId: project.id, kind: "call" }) },
    spent: await usageForJobs({ ownerId, usage: env.usage, jobIds: listed.map((job) => job.id) }), lastAssetId,
    /** The model this film's edited pictures are made on, where one was chosen for the film. */
    pictureEditModel: filmPictureModel(project.world, "imageEdit", settings.getOfferedRoster()),
    film: { gate: project.world.approveFilm === true, approved: project.world.filmApproved === filmKey(shots) },
  };
}

export type FilmRead = Awaited<ReturnType<typeof readFilm>>;
