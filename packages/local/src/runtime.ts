import { backfillVideoPosters } from "./media/posters.js";
import { VoiceStore } from "./voice/voice-store.js";
import { createHash } from "node:crypto";
import { styleCoverUrl } from "./worker/handlers/input-urls.js";
import { loadLayoutPacks } from "./blocking/packs.js";
import { LATEST_LIBRARY } from "@riff/core";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import type { Clock, Deployment, JobQueue, Repository, Storage, UsageMeter } from "@riff/core";
import { ArtifactStore, BUNDLED_PROVIDERS, createProviderClient, deploymentFor, parseRolePick, systemClock, toolShown } from "@riff/core";
import { SqliteArtifactRows } from "./artifacts/sqlite-rows.js";
import { nodeSha256 } from "./hash.js";
import { GateStore } from "./ledger/gates.js";
import { Ledger } from "./ledger/reservations.js";
import { AgentLog } from "./ledger/agent-log.js";
import { createVideoHandler } from "./worker/handlers/video.js";
import { createImageHandler } from "./worker/handlers/image.js";
import { createCutoutHandler } from "./worker/handlers/cutout.js";
import { createEditHandler } from "./worker/handlers/edit.js";
import { createPlanHandler } from "./worker/handlers/plan.js";
import { createQaHandler } from "./worker/handlers/qa.js";
import { createTagHandler } from "./worker/handlers/tag.js";
import { createStitchHandler } from "./worker/handlers/stitch.js";
import { createTrimHandler } from "./worker/handlers/trim.js";
import { QaStore } from "./qa/store.js";
import { TagStore } from "./qa/tags.js";
import { RecipeStore } from "./jobs/recipes.js";
import { joinPlannerDrafts, reconcilePlannerFinals, rejoinAfterLipSync, type ResyncLipSync } from "./jobs/stitch-api.js";
import { enqueuePlannerLipSync, lipSyncChosen } from "./jobs/planner-sound.js";
import { remakeFaultyStill } from "./jobs/image-api.js";
import { bindCastSheet, remakeFaultySheet } from "./jobs/cast-sheets.js";
import { continueAfterCastSheets, continueAfterPlaceLeads, continueToSetPicture, remakeFaultyPicture } from "./jobs/shot-pictures.js";
export { useShotClip } from "./jobs/shot-pictures.js";
export { enqueueImproveTake, enqueuePromptImprove, withImprovedTakes, asImprovedTake } from "./jobs/improve-api.js";
import { sweepPlannerChain } from "./jobs/chain-api.js";
import { openDatabase, walCheckpoint, type AppDatabase } from "./db/database.js";
import { migrate } from "./db/migrate.js";
import { SqliteJobQueue } from "./jobs/sqlite-job-queue.js";
import { SqliteRepository } from "./repository/sqlite-repository.js";
import { SqliteUsageMeter } from "./usage/sqlite-usage-meter.js";
import { loadRates, setRatesKeySource } from "./usage/rates-cache.js";
import { LocalStorage } from "./storage/local-storage.js";
import { S3Storage } from "./storage/s3-storage.js";
import { startWorker, type WorkerHandle } from "./worker/loop.js";
import { register } from "./worker/registry.js";
import { createExtensionHandler } from "./worker/handlers/extension.js";
import { storageMigrateHandler } from "./worker/handlers/storage-migrate.js";
import { createRecastHandler } from "./worker/handlers/recast.js";
import { readFileKey } from "./secrets/file-key.js";
import { billingSecretName, SecretBox } from "./secrets/secrets.js";
import { settleDue } from "./usage/settle.js";
import { SETTLE_SWEEP_MS } from "./worker/constants.js";
import { SettingsStore } from "./settings/settings-store.js";
import { runRetention } from "./settings/retention.js";
import { cleanupRecastIntermediates, cleanupTerminalJob, sweepTerminalJobs } from "./jobs/cleanup.js";
import { verifyPinnedPresets } from "./settings/pins.js";
import { bindFakeJobStore } from "./provider/fake-store.js";
import { syncProviderExtensions } from "./extensions/provider-extensions.js";
import { ExtensionStore } from "./extensions/store.js";
import { bundledExtensionIds, installBundledExtensions, removeExtensionFolder } from "./extensions/bundled-install.js";

export type LocalServices = {
  db: AppDatabase;
  dataDir: string;
  repository: Repository;
  jobQueue: JobQueue;
  usage: UsageMeter;
  settings: SettingsStore;
  secrets: SecretBox;
  getStorage: () => Storage;
  getArtifacts: () => ArtifactStore;
  gates: GateStore;
  ledger: Ledger;
  log: AgentLog;
  qa: QaStore;
  /** The saved voices of cast members, by Library person. */
  voices: VoiceStore;
  tags: TagStore;
  recipes: RecipeStore;
  worker: WorkerHandle;
  /** What provider extensions keep, in this database. */
  extensionStore: ExtensionStore;
  /** Which build this is: the record of tools, caps and Recast models that differ between the free app and the online service. */
  deployment: Deployment;
};

function resolveDataDir(): string {
  const fromEnv = process.env.RIFF_DATA_DIR;
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  return join(process.cwd(), "data");
}

const LOCAL_SYMBOL = Symbol.for("riff.local");
type GlobalLocal = typeof globalThis & { [LOCAL_SYMBOL]?: LocalServices };

let singleton: LocalServices | null = null;

export function buildStorage(dataDir: string, settings: SettingsStore, secrets: SecretBox): Storage {
  const cfg = settings.getStorage();
  if (cfg.kind === "s3") {
    let accessKeyId = "";
    let secretAccessKey = "";
    const raw = secrets.getText("s3");
    if (raw) {
      try {
        const creds = JSON.parse(raw) as { accessKeyId?: unknown; secretAccessKey?: unknown };
        if (typeof creds.accessKeyId === "string") accessKeyId = creds.accessKeyId;
        if (typeof creds.secretAccessKey === "string") secretAccessKey = creds.secretAccessKey;
      } catch {
        // Empty credentials fail puts as storage_unavailable instead of writing local disk.
      }
    }
    return new S3Storage({
      bucket: cfg.bucket,
      region: cfg.region,
      endpoint: cfg.endpoint,
      pathStyle: cfg.pathStyle,
      accessKeyId,
      secretAccessKey,
    });
  }
  return new LocalStorage(join(dataDir, cfg.localDir));
}

/** Opens the local database, storage, and worker. Safe to call more than once. */
export function openLocal(opts: { dataDir?: string; clock?: Clock; start?: boolean; deployment?: Deployment } = {}): LocalServices {
  const g = globalThis as GlobalLocal;
  if (!opts.dataDir && (singleton || g[LOCAL_SYMBOL])) return singleton ?? g[LOCAL_SYMBOL]!;
  const dataDir = opts.dataDir ?? resolveDataDir();
  bindFakeJobStore(dataDir);
  mkdirSync(join(dataDir, "files"), { recursive: true });
  mkdirSync(join(dataDir, "tmp"), { recursive: true });
  const db = openDatabase(join(dataDir, "riff.db"));
  migrate(db);
  const clock = opts.clock ?? systemClock;
  // Read once at start: a misspelt RIFF_DEPLOYMENT stops the app here instead of quietly running the wrong deployment.
  const deployment = opts.deployment ?? deploymentFor(process.env.RIFF_DEPLOYMENT);
  const jobQueue = new SqliteJobQueue(db, clock, deployment);
  const repository = new SqliteRepository(db);
  const settings = new SettingsStore(db, deployment);
  const secrets = new SecretBox(db, readFileKey(dataDir), clock);
  const getStorage = () => buildStorage(dataDir, settings, secrets);
  const usage = new SqliteUsageMeter(db, clock);
  const gates = new GateStore(db);
  const ledger = new Ledger(db, clock);
  const log = new AgentLog(db, clock);
  const qa = new QaStore(db, clock);
  const voices = new VoiceStore(db, clock);
  const tags = new TagStore(db);
  const recipes = new RecipeStore(db);
  const getArtifacts = () => new ArtifactStore(getStorage(), new SqliteArtifactRows(db), nodeSha256, () => clock.now());
  register(
    "storage-migrate",
    storageMigrateHandler(() => ({ from: new LocalStorage(join(dataDir, "files")), to: getStorage() })),
  );
  register(
    "video",
    createVideoHandler(() => ({
      voices,
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      artifacts: getArtifacts(),
      repository,
      usage,
      gates,
      ledger,
      log,
      dataDir,
      clock,
      hash: nodeSha256,
    })),
  );
  register(
    "image",
    createImageHandler(() => ({
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      artifacts: getArtifacts(),
      repository,
      usage,
      ledger,
      log,
      dataDir,
      clock,
      hash: nodeSha256,
    })),
  );
  register("extension", createExtensionHandler(() => ({ usage, storage: getStorage(), repository, log, dataDir, clock })));
  register(
    "cutout",
    createCutoutHandler(() => ({
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      artifacts: getArtifacts(),
      repository,
      usage,
      ledger,
      log,
      dataDir,
      clock,
    })),
  );
  register(
    "edit",
    createEditHandler(() => ({
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      artifacts: getArtifacts(),
      repository,
      usage,
      ledger,
      log,
      dataDir,
      clock,
    })),
  );
  register(
    "plan",
    createPlanHandler(() => ({
      voices,
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      artifacts: getArtifacts(),
      repository,
      usage,
      ledger,
      log,
      dataDir,
      clock,
      hash: nodeSha256,
    })),
  );
  const stitch = createStitchHandler(() => ({
    storage: getStorage(),
    artifacts: getArtifacts(),
    repository,
    dataDir,
    clock,
    log,
  }));
  register("stitch", stitch);
  register("export", stitch);
  register(
    "trim",
    createTrimHandler(() => ({
      storage: getStorage(),
      artifacts: getArtifacts(),
      repository,
      dataDir,
      clock,
    })),
  );
  register(
    "qa",
    createQaHandler(() => ({
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      repository,
      usage,
      ledger,
      log,
      qa,
      dataDir,
      clock,
      hash: nodeSha256,
    })),
  );
  register(
    "recast",
    createRecastHandler(() => ({
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      artifacts: getArtifacts(),
      repository,
      usage,
      ledger,
      log,
      gates,
      dataDir,
      clock,
      hash: nodeSha256,
    })),
  );
  register(
    "tag",
    createTagHandler(() => ({
      queue: jobQueue,
      settings,
      secrets,
      storage: getStorage(),
      repository,
      usage,
      ledger,
      log,
      tags,
      dataDir,
      clock,
    })),
  );
  // A short the person lip synced keeps its mouths synced: new HD clips of its talking shots are synced with the consent
  // they gave, never one that already failed. Nothing happens for a short that was never lip synced.
  const resync: ResyncLipSync = async ({ ownerId, projectId, groupId }) => {
    if (!(await lipSyncChosen(jobQueue, ownerId, projectId))) return false;
    const project = await repository.getProject(projectId);
    if (!project || project.ownerId !== ownerId) return false;
    try { return (await enqueuePlannerLipSync({ ownerId, project, groupId, consent: true, auto: true, queue: jobQueue, repository, settings, secrets, hash: nodeSha256 })).length > 0; } catch { return false; }
  };
  const worker =
    opts.start === false
      ? { stop: async () => undefined }
      : startWorker({
          queue: jobQueue,
          onHour: () => {
            walCheckpoint(db);
            void backfillVideoPosters(repository, getStorage(), "local").catch(() => undefined);
            void runRetention({ queue: jobQueue, repository, settings, dataDir, clock });
            void sweepTerminalJobs({ ledger, queue: jobQueue, storage: getStorage(), dataDir });
            void reconcilePlannerFinals({ ownerId: "local", queue: jobQueue, repository, hash: nodeSha256, resync });
          },
          onShutdown: () => walCheckpoint(db),
          onJobTerminal: async (job) => {
            await cleanupTerminalJob({ jobId: job.id, ledger, storage: getStorage(), dataDir });
            await cleanupRecastIntermediates({ job, queue: jobQueue, rows: new SqliteArtifactRows(db), storage: getStorage() }).catch(() => undefined);
            await reconcilePlannerFinals({ ownerId: job.ownerId, queue: jobQueue, repository, hash: nodeSha256, resync });
            await joinPlannerDrafts({ job, queue: jobQueue, repository, hash: nodeSha256 }).catch(() => null);
            // A cast picture with a fault is made once more before anyone is bound to it; the better of the two is bound.
            const sheetAgain = await remakeFaultySheet({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            if (!sheetAgain) await bindCastSheet({ job, repository }).catch(() => false);
            await continueAfterCastSheets({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await continueAfterPlaceLeads({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await continueToSetPicture({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await remakeFaultyStill({ job, queue: jobQueue, hash: nodeSha256 }).catch(() => false);
            await remakeFaultyPicture({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await rejoinAfterLipSync({ job, queue: jobQueue, repository, hash: nodeSha256, resync }).catch(() => null);
          },
          onRecover: async () => {
            void backfillVideoPosters(repository, getStorage(), "local").catch(() => undefined);
            await sweepTerminalJobs({ ledger, queue: jobQueue, storage: getStorage(), dataDir });
            await reconcilePlannerFinals({ ownerId: "local", queue: jobQueue, repository, hash: nodeSha256, resync });
          },
          // A call's actual cost comes later, on the provider's bill: settling costs are looked up on their schedule.
          periodic: [{
            name: "settle-costs",
            everyMs: SETTLE_SWEEP_MS,
            run: () => settleDue({
              usage,
              now: () => clock.now(),
              billingClient: (provider) => {
                const key = secrets.getText(billingSecretName(provider));
                return key ? createProviderClient({ key, kind: provider }) : null;
              },
              log: (entry) => log.append({ actor: "runner", ...entry }),
            }),
          }],
        });
  const extensionStore = new ExtensionStore(db);
  const services: LocalServices = {
    db,
    dataDir,
    repository,
    jobQueue,
    usage,
    settings,
    secrets,
    getStorage,
    getArtifacts,
    gates,
    ledger,
    log,
    qa,
    voices,
    tags,
    recipes,
    worker,
    extensionStore,
    deployment,
  };
  if (!opts.dataDir) {
    singleton = services;
    g[LOCAL_SYMBOL] = services;
  }
  // Runs in every deployment: the bundled providers and themes are how Riff reaches its providers and draws its default theme.
  // An deployment that hides extensions starts only the providers that ship with Riff, so nothing added by hand ever runs there.
  installBundledExtensions(dataDir);
  syncProviderExtensions({ dataDir, enabled: toolShown(deployment, "extensions") ? settings.getEnabledProviderExtensions() : BUNDLED_PROVIDERS.map((p) => p.id), store: extensionStore });
  setRatesKeySource(dataDir, {
    getKey: (kind) => services.secrets.getText(kind),
    extraIds: () => Object.values(settings.getModelRoles()).map((raw) => parseRolePick(raw)).filter((pick) => pick?.provider === "fal").map((pick) => pick!.id),
  });
  if (opts.start !== false) {
    void styleCoverUrl("/styles/cel.webp").then(url => {
      const sha256 = createHash("sha256").update(Buffer.from(url.slice(url.indexOf(",") + 1), "base64")).digest("hex");
      log.append({ actor: "runner", action: "style-cover-ready", detail: { id: "cel", sha256 } });
    }).catch(() => log.append({ actor: "runner", action: "note", detail: { message: "Built-in style covers are unavailable. Style phrases are still included." } }));
    // Read the layout library once at start, so the first blocked take does not wait for it and a missing file shows in the log.
    void loadLayoutPacks().then((ok) => {
      if (ok) log.append({ actor: "runner", action: "layout-library-ready", detail: { version: LATEST_LIBRARY.version, file: LATEST_LIBRARY.data ?? "" } });
      else if (LATEST_LIBRARY.data) log.append({ actor: "runner", action: "note", detail: { message: "The layout library could not be read. Blocked takes on it will stop until it is." } });
    });
    void verifyPinnedPresets({ getKey: (kind) => services.secrets.getText(kind) });
    void loadRates(dataDir);
    void reconcilePlannerFinals({ ownerId: "local", queue: jobQueue, repository, hash: nodeSha256, resync });
    void sweepPlannerChain({ storage: getStorage(), dataDir,
      ownerId: "local",
      queue: jobQueue,
      settings,
      secrets,
      repository,
      gates,
      hash: nodeSha256,
      log,
    });
  }
  return services;
}

export function startFromEnv(): LocalServices {
  return openLocal();
}

export { loadRoutingPolicy, ROUTING_FILE } from "./settings/routing-policy.js";
export { buildSnapshot, applySettingsPatch, type SettingsSnapshot, type SettingsPatch } from "./settings/snapshot.js";
export { probeStorageInput } from "./settings/probe.js";
export {
  testProviderKey,
  applyPresets,
  loadConnectedLists,
  EMPTY_LISTS,
  type RoleLists,
  type DeadPin,
  type MissingKey,
  type ConnectedLists,
} from "./settings/key-test.js";
export { clientForRole } from "./provider/for-role.js";
export { Ledger } from "./ledger/reservations.js";
export { AgentLog } from "./ledger/agent-log.js";
export { GateStore } from "./ledger/gates.js";
export { nodeSha256 } from "./hash.js";
export { listUsage, usageForJobs, usageHeaderTotal } from "./usage/usage-api.js";
export type { PublicUsageRow } from "./usage/usage-api.js";
export { subscribeSpent, notifySpent } from "./usage/events.js";
export { loadRates, refreshRatesCache, setRatesKeySource } from "./usage/rates-cache.js";
export { estimateFromQuery, estimateSettingsFrom } from "./usage/estimate-job.js";
export type { EstimateQuery } from "./usage/estimate-job.js";
export { defaultPathStyle } from "./storage/s3-storage.js";
export { enqueueExtensionJob } from "./jobs/extension-api.js";
export { loadExtensions } from "./mcp/extensions.js";
export { listLibraryAudio, deleteLibraryAudio } from "./jobs/library-api.js";
export { saveAudioAsset } from "./jobs/audio-api.js";
export { isAudioUploadType } from "./jobs/intake.js";
export { pendingQuestion, answerQuestion } from "./mcp/questions.js";
export { providerDescriptors, providerPresets } from "@riff/core";
export { ExtensionStore } from "./extensions/store.js";
export { bundledExtensionIds, installBundledExtensions, removeExtensionFolder };
export { discoverThemes, resolveTheme } from "./extensions/theme-extensions.js";
export { discoverProviderExtensions, syncProviderExtensions } from "./extensions/provider-extensions.js";
export { saveLocalModels, localProviderId } from "./extensions/local-models.js";
export { addToolExtensions, inputsFromSchema, parseServerEntry, probeServerTools, removeToolExtension, type FoundTool } from "./mcp/tool-setup.js";
export { planAutoRoute } from "./jobs/route-auto.js";
export { enqueueVideoJob, SameInputsError, saveStartFrame, publicJob, type EnqueueVideoBody } from "./jobs/video-api.js";
export { enqueueRecastJob, saveSourceClip, type EnqueueRecastBody } from "./jobs/recast-api.js";
export { previewRecastPairing, enqueueRecastTailor, type RecastPairingRow } from "./jobs/recast-pairing.js";
export { enqueueQaJob, retryQaJob } from "./jobs/qa-api.js";
export { framesHaveFaces } from "./face-track/inputs.js";
export { enqueueTagJob } from "./jobs/tag-api.js";
export { QaStore, qaScoreId, type QaScoreRow } from "./qa/store.js";
export { TagStore } from "./qa/tags.js";
export { attachQa, qaForJob, type PublicQa } from "./qa/view.js";
export { keepTake, useTake } from "./qa/keep.js";
export { recordTakeVerdict, verdictScores } from "./qa/verdict.js";
export { enqueueImageJob, type EnqueueImageBody } from "./jobs/image-api.js";
export {
  createEmptyPlannerProject,
  ensurePlannerProject,
  findPlannerProject,
  listPlannerProjects,
  selectPlannerProject,
  enqueuePlanJob,
  enqueueImproveJob,
  enqueueSceneJob,
  enqueueShotOne,
  enqueueRenderScope,
  setProjectAspect,
  parseRenderScope,
  enqueueReshootShot,
  enqueueVariantSet,
  saveRecipe,
  loadRecipe,
  patchPlannerShot,
  keepPlannerJoin,
  resetPlannerShots,
  setPlannerSound, setPlannerEffects,
  setMultiShotClips,
  approvePlannerFilm,
  setApproveFilm,
  setPlanOptions,
  formatInputs,
} from "./jobs/plan-api.js";
export { addPlannerShot, duplicatePlannerProject, renamePlannerProject, duplicatePlannerShot, removePlannerShot, movePlannerShot, setPlannerDefaults, checkShotPatch } from "./jobs/shot-authoring.js";
export { enqueueShotPicture, enqueueShotAngle, enqueueShotPictureModels, alternateImagePick, enqueueShotPreview, useShotPicture, enqueueMissingPictures, enqueueEndPicture, endPicturesDue, draftTakesLastFrame, setEndPictures } from "./jobs/shot-pictures.js";
export { enqueueChainedShot, enqueueResumeShot, sweepPlannerChain } from "./jobs/chain-api.js";
export { enqueueStitchJob, enqueuePlannerHd, enqueueFinalStitch, reconcilePlannerFinals } from "./jobs/stitch-api.js";
export { enqueueCastSheets, bindCastSheet, remakeFaultySheet, castSheetPrompt, castWithoutPictures } from "./jobs/cast-sheets.js";
export { saveCastVoice, castVoice, castVoices, syncVoiceWords, keepApprovedVoices, setCastVoice } from "./jobs/cast-voice.js";
export { VoiceStore } from "./voice/voice-store.js";
export { withFilmSpeech, decideFilmSpeech, shotSpeech, musicStatus, enqueuePlannerMusic, fitShotsToVoices, ensureProjectVoices, readSpeechChoices, voicePace, enqueuePlannerVoices, enqueuePlannerLipSync, lipSyncStatus, enqueuePlannerEffects, effectsStatus, effectLines, voiceStatus, listedVoices, plannerTracks, projectSound, voiceLines, talksToCamera, readSpeechVoices } from "./jobs/planner-sound.js";
export {
  readEditor,
  patchEditorShot,
  reorderEditorShot,
  enqueueEditorReshoot,
  enqueueEditorExport,
  enqueueEditorSaveClip,
  enqueueAssetTrim,
  saveEditorMarkup,
  pickEditorTake,
  addEditorClip,
} from "./jobs/editor-api.js";
export type { EditorView, EditorShot, EditorJob, EditorBlock, EditorTake } from "./jobs/editor-api.js";
export { RecipeStore, type RecipeRow } from "./jobs/recipes.js";
export { enqueueStylePreviews, attachStylePackImages } from "./jobs/style-api.js";
export {
  listLibraryReferences,
  listLibraryGenerated,
  attachMediaNames,
  listMotionClips,
  getLibraryReference,
  saveLibraryReference,
  saveTrimmedClipReference,
  deleteLibraryReference,
  deleteLibraryGenerated,
} from "./jobs/library-api.js";
export { cutoutAsset, parseCutoutStrength, enqueueCutoutJob, cutoutModelId } from "./jobs/cutout-api.js";
export { enqueueEditJob, readEditChoices, readImproveOptions } from "./jobs/edit-api.js";
export { parseCutoutRefine } from "./media/cutout.js";
export {
  listLibraryAvatars,
  getLibraryAvatar,
  saveLibraryAvatar,
  patchLibraryAvatar,
  deleteLibraryAvatar,
  fillMissingAvatarViews,
  reshootAvatarView,
  replaceAvatarView,
  avatarSheetUses,
  avatarJobsNeedPoll,
} from "./jobs/avatar-api.js";
export { readGenerateCaps, type GenerateCaps } from "./jobs/generate-caps.js";
export { modelLimitsReport, type ModelLimits } from "./jobs/model-limits.js";
export { mediaUrl, verifyMediaSig } from "./media/public-url.js";

export { withToolWork } from "./jobs/tool-work.js";

export { faceRecoveryForJob } from "./jobs/face-recovery.js";

export { reviewVideoInputs, reviewVideoPiecePlan, bindQueuedVideoPieces, type VideoInputReview } from "./jobs/input-review.js";
export { routedRuns } from "./jobs/plan-api.js";
export { routeShot, refreshShotRoutes, routeLines, routeRefusal, routeNote, forgetRoutes, type ShotRoute, type RouteAsk, type RouteSummary } from "./jobs/shot-route.js";
export { plannedPiecesFrom, pieceTimeoutMultiplier, stableJobSeed } from "./person-track/freeze.js";

export { ensureEditorSequence, editEditorSequence, includeEditorShot, ownedSequenceTake } from "./jobs/sequence-api.js";

export { projectReviewInputs } from "./jobs/project-inputs.js";
