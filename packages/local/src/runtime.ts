import { backfillVideoPosters } from "./media/posters.js";
import { SqliteVoiceStore, type VoiceStore } from "./voice/voice-store.js";
import { createHash } from "node:crypto";
import { styleCoverUrl } from "./worker/handlers/input-urls.js";
import { loadLayoutPacks } from "./blocking/packs.js";
import { LATEST_LIBRARY } from "@riff/core";
import { join } from "node:path";
import { mkdirSync } from "node:fs";
import { runStartedFrom, stampStart } from "./jobs/start-scope.js";
import { placedRepository } from "./jobs/place-scope.js";
import type { AccountService, ArtifactRowStore, BillingService, Clock, Deployment, EngagementService, JobQueue, McpHttpServices, Preferences, Repository, SupportDesk, Storage, UsageMeter } from "@riff/core";
import { ArtifactStore, BUNDLED_PROVIDERS, createProviderClient, deploymentFor, jobChoicesOf, jobStartOf, parseRolePick, PROVIDER_EVENT_ROUTE, recordPriceUnit, recordProviderNames, setPaidOutputMeasure, setProviderKeySource, setProviderWebhook, SINGLE_USER, systemClock, toolShown } from "@riff/core";
import { SqliteArtifactRows } from "./artifacts/sqlite-rows.js";
import { nodeSha256 } from "./hash.js";
import { SqliteGateStore, type GateStore } from "./ledger/gates.js";
import { SqliteLedger, type Ledger } from "./ledger/reservations.js";
import { SqliteAgentLog, type AgentLog } from "./ledger/agent-log.js";
import { createVideoHandler } from "./worker/handlers/video.js";
import { createImageHandler } from "./worker/handlers/image.js";
import { createCutoutHandler } from "./worker/handlers/cutout.js";
import { createEditHandler } from "./worker/handlers/edit.js";
import { createPlanHandler } from "./worker/handlers/plan.js";
import { createQaHandler } from "./worker/handlers/qa.js";
import { createTagHandler } from "./worker/handlers/tag.js";
import { createStitchHandler } from "./worker/handlers/stitch.js";
import { createTrimHandler } from "./worker/handlers/trim.js";
import { SqliteQaStore, type QaStore } from "./qa/store.js";
import { SqliteTagStore, type TagStore } from "./qa/tags.js";
import { SqliteRecipeStore, type RecipeStore } from "./jobs/recipes.js";
import { joinPlannerDrafts, reconcilePlannerFinals, rejoinAfterLipSync, type ResyncLipSync } from "./jobs/stitch-api.js";
import { enqueuePlannerLipSync, lipSyncChosen, lipSyncWouldRun } from "./jobs/planner-sound.js";
import { remakeFaultyStill } from "./jobs/image-api.js";
import { bindCastSheet, remakeFaultySheet } from "./jobs/cast-sheets.js";
import { continueAfterCastSheets, continueAfterPlaceLeads, continueToSetPicture, remakeFaultyPicture } from "./jobs/shot-pictures.js";
export { useShotClip } from "./jobs/shot-pictures.js";
export { enqueueImproveTake, enqueuePromptImprove, withImprovedTakes, asImprovedTake } from "./jobs/improve-api.js";
import { cutShortChains } from "./jobs/chain-api.js";
import { runOver } from "./jobs/stale-run.js";
import { openDatabase, walCheckpoint, type AppDatabase } from "./db/database.js";
import { migrate } from "./db/migrate.js";
import { SqliteJobQueue } from "./jobs/sqlite-job-queue.js";
import { SqliteRepository } from "./repository/sqlite-repository.js";
import { ownRepository, scopedOwner } from "./own-repository.js";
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
import { billingSecretName, SqliteSecretBox, type SecretBox } from "./secrets/secrets.js";
import { settleDue } from "./usage/settle.js";
import { SETTLE_SWEEP_MS } from "./worker/constants.js";
import { SettingsStore, SqliteSettingsBackend } from "./settings/settings-store.js";
import { SettingsPreferences } from "./settings/preferences.js";
import { runRetention } from "./settings/retention.js";
import { cleanupRecastIntermediates, cleanupTerminalJob, sweepTerminalJobs } from "./jobs/cleanup.js";
import { verifyPinnedPresets } from "./settings/pins.js";
import { bindFakeJobStore } from "./provider/fake-store.js";
import { syncProviderExtensions } from "./extensions/provider-extensions.js";
import { SqliteExtensionStore, type ExtensionStore } from "./extensions/store.js";
import { bundledExtensionIds, installBundledExtensions, removeExtensionFolder } from "./extensions/bundled-install.js";
import { providerEvents, providerReportsVerifiable, type ProviderEvents, type ProviderEventSecrets } from "./provider/provider-events.js";
import { storedOutputMeasure } from "./usage/measure.js";
import { runWithChoices, watchActiveProvider } from "./settings/choice-scope.js";

/** Every store the runtime reads and writes. The free app keeps them in its SQLite file; another build may keep them elsewhere. */
export type RuntimeStores = {
  repository: Repository;
  jobQueue: JobQueue;
  usage: UsageMeter;
  settings: SettingsStore;
  secrets: SecretBox;
  gates: GateStore;
  ledger: Ledger;
  log: AgentLog;
  qa: QaStore;
  /** The saved voices of cast members, by Library person. */
  voices: VoiceStore;
  tags: TagStore;
  recipes: RecipeStore;
  artifactRows: ArtifactRowStore;
  /** What provider extensions keep. */
  extensionStore: ExtensionStore;
  /** Each person's own choices (the open project, the theme), apart from the shared settings. */
  prefs: Preferences;
};

export type RuntimeServices = RuntimeStores & {
  dataDir: string;
  getStorage: () => Storage;
  getArtifacts: () => ArtifactStore;
  worker: WorkerHandle;
  /** Which build this is: the record of tools, caps and Recast models that differ between the free app and the online service. */
  deployment: Deployment;
  /** Sign-in, where people sign in (`deployment.identity` is "accounts"); null in the free app. */
  accounts: AccountService | null;
  /** Plans, credits and payments, where people pay from a balance (`deployment.credits` is "prepaid"); null in the free app. */
  billing: BillingService | null;
  /** Usage records, the getting-started list, tips, questions and email choices (`deployment.engagement` is "on"); null in the free app. */
  engagement: EngagementService | null;
  /** The support inbox (contact messages, failed jobs, reported works), where the deployment has one (`deployment.support` is "inbox"); null in the free app. */
  support: SupportDesk | null;
  /** Riff's tools for AI apps over HTTP, with their keys and sign-in (`deployment.mcpHttp` is "on"); null in the free app. */
  mcp: McpHttpServices | null;
  /** Providers' reports that a request has finished, where they send them (`deployment.providerEvents` is "webhook"); null in the free app. */
  providerEvents: ProviderEvents | null;
};

export type LocalServices = RuntimeServices & { db: AppDatabase };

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
  mkdirSync(join(dataDir, "files"), { recursive: true });
  const db = openDatabase(join(dataDir, "riff.db"));
  migrate(db);
  const clock = opts.clock ?? systemClock;
  // Read once at start: a misspelt RIFF_DEPLOYMENT stops the app here instead of quietly running the wrong deployment.
  const deployment = opts.deployment ?? deploymentFor(process.env.RIFF_DEPLOYMENT);
  const stores: RuntimeStores = {
    repository: new SqliteRepository(db),
    jobQueue: new SqliteJobQueue(db, clock, deployment),
    usage: new SqliteUsageMeter(db, clock),
    settings: new SettingsStore(db, deployment),
    secrets: new SqliteSecretBox(db, readFileKey(dataDir), clock),
    gates: new SqliteGateStore(db),
    ledger: new SqliteLedger(db, clock),
    log: new SqliteAgentLog(db, clock),
    qa: new SqliteQaStore(db, clock),
    voices: new SqliteVoiceStore(db, clock),
    tags: new SqliteTagStore(db),
    recipes: new SqliteRecipeStore(db),
    artifactRows: new SqliteArtifactRows(db),
    extensionStore: new SqliteExtensionStore(db),
    prefs: new SettingsPreferences(new SqliteSettingsBackend(db)),
  };
  const services: LocalServices = {
    ...openRuntime({
      stores,
      dataDir,
      clock,
      deployment,
      start: opts.start !== false,
      onHour: () => walCheckpoint(db),
      onShutdown: () => walCheckpoint(db),
    }),
    db,
  };
  if (!opts.dataDir) {
    singleton = services;
    g[LOCAL_SYMBOL] = services;
  }
  return services;
}

/**
 * Starts the runtime on a set of stores: registers the job handlers, and when `start` is true runs the worker and its
 * upkeep in this process. The free app calls it through `openLocal`; another build passes its own stores.
 */
export function openRuntime(opts: {
  stores: RuntimeStores;
  dataDir: string;
  clock: Clock;
  deployment: Deployment;
  /** Run the job worker, its upkeep and the start-up checks in this process. */
  start: boolean;
  /** Where files are kept. Default: what the settings and secrets say (`buildStorage`). */
  getStorage?: () => Storage;
  accounts?: AccountService | null;
  billing?: BillingService | null;
  engagement?: EngagementService | null;
  support?: SupportDesk | null;
  mcp?: McpHttpServices | null;
  /**
   * The public address providers report to, such as `https://app.example.com`, where `deployment.providerEvents` is
   * "webhook". Requests this process sends carry `<address>/api/provider-events/<provider>`; without one, they poll.
   */
  publicUrl?: string | null;
  /** How a verified report reaches the waiting call where the worker runs in another process. Default: this process. */
  announceProviderEvent?: (requestId: string) => Promise<void> | void;
  /**
   * What provider reports are checked with, where the service takes them. Replicate signs its reports with the account's
   * webhook secret (`whsec_…`, from `GET /v1/webhooks/default/secret`); the online service passes it from its environment
   * (`REPLICATE_WEBHOOK_SECRET`). Without it Replicate's requests carry no webhook and poll; Fal's need nothing here.
   */
  providerEventSecrets?: ProviderEventSecrets;
  /** Called every hour by the worker, after the shared upkeep. */
  onHour?: () => void;
  onShutdown?: () => void;
  /** How the worker waits for new work when it has none (see `StartWorkerOpts.idle`). Default: a short sleep. */
  workerIdle?: () => Promise<void>;
  /** More work the worker runs on its own clock, beside settling costs. */
  periodic?: ReadonlyArray<{ name: string; everyMs: number; run: () => Promise<unknown> }>;
}): RuntimeServices {
  const { dataDir, clock, deployment } = opts;
  // Errors raised inside jobs name a provider only where this deployment does (`deployment.providerNames`).
  recordProviderNames(deployment);
  recordPriceUnit(deployment);
  const { settings, secrets, usage, gates, ledger, log, qa, voices, tags, artifactRows, extensionStore } = opts.stores;
  // A job another job leads to says it was started where that one was.
  const jobQueue = stampStart(opts.stores.jobQueue);
  // Inside a job, every row looked up by its id is its owner's; outside one (upkeep) the store is as it is.
  const repository = ownRepository(placedRepository(opts.stores.repository), scopedOwner);
  bindFakeJobStore(dataDir);
  mkdirSync(join(dataDir, "tmp"), { recursive: true });
  // The hourly upkeep that walks one person's work (poster backfill, Planner reconcile) runs only where there is one person.
  const upkeepOwner = deployment.identity === "single" ? SINGLE_USER.id : null;
  const getStorage = opts.getStorage ?? (() => buildStorage(dataDir, settings, secrets));
  const getArtifacts = () => new ArtifactStore(getStorage(), artifactRows, nodeSha256, () => clock.now());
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
  // Upkeep (start, recovery, the hourly round) never queues paid work: money moves only on a person's request. A lip-synced
  // short whose new HD clips would need syncing again is left for the person, so its final cut is not made with unsynced
  // mouths and no lip sync is started because the app started. The steps of a run that a finishing job hands on keep `resync`.
  const upkeepResync: ResyncLipSync = async ({ ownerId, projectId }) => lipSyncWouldRun({ ownerId, projectId, queue: jobQueue, repository });
  const worker =
    !opts.start
      ? { stop: async () => undefined }
      : startWorker({
          onProvider: watchProviders(settings),
          queue: jobQueue,
          ...(opts.workerIdle ? { idle: opts.workerIdle } : {}),
          onHour: () => {
            opts.onHour?.();
            if (upkeepOwner) void backfillVideoPosters(repository, getStorage(), upkeepOwner).catch(() => undefined);
            void runRetention({ queue: jobQueue, repository, settings, dataDir, clock });
            void sweepTerminalJobs({ ledger, queue: jobQueue, storage: getStorage(), dataDir }).catch(() => undefined);
            if (upkeepOwner) void reconcilePlannerFinals({ ownerId: upkeepOwner, queue: jobQueue, repository, hash: nodeSha256, resync: upkeepResync });
          },
          onShutdown: () => opts.onShutdown?.(),
          // What a job leads to runs as that job was priced: on its owner's Models level and Quality, and started where it was.
          onJobTerminal: (job) => runStartedFrom(jobStartOf(job.payload), () => runWithChoices(jobChoicesOf(job.payload), async () => {
            await cleanupTerminalJob({ jobId: job.id, ledger, storage: getStorage(), dataDir });
            await cleanupRecastIntermediates({ job, queue: jobQueue, rows: artifactRows, storage: getStorage() }).catch(() => undefined);
            // A run asked for long ago does not carry on by itself (`STALE_RUN_MS`): no next step that costs money starts, and
            // the person carries it on from Planner. Joining a cut from clips already made costs nothing and still happens.
            // One the person stopped since ends the same way.
            const over = await runOver(job, clock.now(), repository);
            const finalsResync = over ? upkeepResync : resync;
            await reconcilePlannerFinals({ ownerId: job.ownerId, queue: jobQueue, repository, hash: nodeSha256, resync: finalsResync });
            await joinPlannerDrafts({ job, queue: jobQueue, repository, hash: nodeSha256 }).catch(() => null);
            if (over) {
              log.append({ jobId: job.id, actor: "runner", action: "note", detail: { message: over } });
              await bindCastSheet({ job, repository }).catch(() => false);
              await rejoinAfterLipSync({ job, queue: jobQueue, repository, hash: nodeSha256, resync: upkeepResync }).catch(() => null);
              return;
            }
            // A cast picture with a fault is made once more before anyone is bound to it; the better of the two is bound.
            const sheetAgain = await remakeFaultySheet({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            if (!sheetAgain) await bindCastSheet({ job, repository }).catch(() => false);
            await continueAfterCastSheets({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await continueAfterPlaceLeads({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await continueToSetPicture({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await remakeFaultyStill({ job, queue: jobQueue, hash: nodeSha256 }).catch(() => false);
            await remakeFaultyPicture({ job, ownerId: job.ownerId, groupId: job.groupId ?? "", queue: jobQueue, settings, secrets, repository, hash: nodeSha256 }).catch(() => false);
            await rejoinAfterLipSync({ job, queue: jobQueue, repository, hash: nodeSha256, resync }).catch(() => null);
          })),
          onRecover: async () => {
            if (upkeepOwner) void backfillVideoPosters(repository, getStorage(), upkeepOwner).catch(() => undefined);
            await sweepTerminalJobs({ ledger, queue: jobQueue, storage: getStorage(), dataDir });
            if (upkeepOwner) await reconcilePlannerFinals({ ownerId: upkeepOwner, queue: jobQueue, repository, hash: nodeSha256, resync: upkeepResync });
          },
          // A call's actual cost comes later, on the provider's bill: settling costs are looked up on their schedule. The
          // same clock notices a switch of the service's active provider, and forgets the old provider's prices.
          periodic: [...(opts.periodic ?? []), { name: "active-provider", everyMs: SETTLE_SWEEP_MS, run: watchActiveProvider({ settings, dataDir }) }, {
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
  const services: RuntimeServices = {
    ...opts.stores,
    jobQueue,
    repository,
    dataDir,
    getStorage,
    getArtifacts,
    worker,
    deployment,
    accounts: opts.accounts ?? null,
    billing: opts.billing ?? null,
    engagement: opts.engagement ?? null,
    support: opts.support ?? null,
    mcp: opts.mcp ?? null,
    providerEvents: deployment.providerEvents === "webhook" ? providerEvents({ announce: opts.announceProviderEvent, secrets: opts.providerEventSecrets }) : null,
  };
  // Where providers report back, requests carry the address: every provider whose reports this service can check (Fal
  // always, Replicate with its webhook secret), whichever is active, so jobs still draining on the other one get theirs.
  const publicUrl = deployment.providerEvents === "webhook" ? (opts.publicUrl ?? "").replace(/\/+$/, "") : "";
  for (const provider of ["fal", "replicate"] as const) {
    const verifiable = /^https:\/\//.test(publicUrl) && providerReportsVerifiable(provider, opts.providerEventSecrets);
    setProviderWebhook(provider, verifiable ? `${publicUrl}${PROVIDER_EVENT_ROUTE}/${provider}` : null);
  }
  // A call picked up after the service switched providers asks the provider that made it, with that provider's key.
  setProviderKeySource((kind) => services.secrets.getText(kind));
  // Where a provider sends no bill, a call's cost is worked out from what it made: the seconds of its stored files.
  setPaidOutputMeasure(storedOutputMeasure({ getStorage, tmpDir: join(dataDir, "tmp") }));
  // Runs in every deployment: the bundled providers and themes are how Riff reaches its providers and draws its default theme.
  // An deployment that hides extensions starts only the providers that ship with Riff, so nothing added by hand ever runs there.
  installBundledExtensions(dataDir);
  syncProviderExtensions({ dataDir, enabled: toolShown(deployment, "extensions") ? settings.getEnabledProviderExtensions() : BUNDLED_PROVIDERS.map((p) => p.id), store: extensionStore });
  setRatesKeySource(dataDir, {
    getKey: (kind) => services.secrets.getText(kind),
    // A service's own background-removal models have no role, so no role's pick brings their prices.
    extraIds: () => [...Object.values(settings.getModelRoles()), ...Object.values(settings.getModelRoster()?.cutout ?? {})].map((raw) => parseRolePick(raw ?? "")).filter((pick) => pick?.provider === "fal").map((pick) => pick!.id),
  });
  if (opts.start) {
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
    if (upkeepOwner) void reconcilePlannerFinals({ ownerId: upkeepOwner, queue: jobQueue, repository, hash: nodeSha256, resync: upkeepResync });
    // A Planner run cut short by a restart is not carried on here: its next shot waits for the person's Resume in the Planner.
    if (upkeepOwner) void cutShortChains({ ownerId: upkeepOwner, queue: jobQueue, repository }).then(waiting => {
      for (const shot of waiting) log.append({ actor: "runner", action: "note", projectId: shot.projectId, detail: { message: `Shot ${shot.index + 1} of ${shot.projectTitle} waits for you: choose Resume on it in Planner to make it.`, shotId: shot.shotId } });
    }).catch(() => undefined);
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
export { SqliteLedger, type Ledger } from "./ledger/reservations.js";
export { SqliteAgentLog, type AgentLog } from "./ledger/agent-log.js";
export { SqliteGateStore, type GateStore } from "./ledger/gates.js";
export { SqliteSecretBox, billingSecretName, secretSlot, last4FromPlain, ALLOWED_SECRET_NAMES, type SecretBox } from "./secrets/secrets.js";
export { SettingsStore, SqliteSettingsBackend } from "./settings/settings-store.js";
export { SettingsPreferences } from "./settings/preferences.js";
export { readPersonChoices } from "./settings/person-choices.js";
export { runStartedFrom, stampStart } from "./jobs/start-scope.js";
export { runWithChoices, scopedChoices, scopedProvider, setActiveProvider, stampChoices, watchActiveProvider } from "./settings/choice-scope.js";
import { watchProviders } from "./settings/pick-provider.js";
export { onPickProvider, otherProviderFor, reachablePick, rolesWithPick, watchProviders } from "./settings/pick-provider.js";
export { ownRepository, runAsOwner, scopedOwner } from "./own-repository.js";
export { providerReportsVerifiable, verifyReplicateWebhook, type ProviderEventSecrets } from "./provider/provider-events.js";
export { buildStorage as buildSettingsStorage };
export { nodeSha256 } from "./hash.js";
export { listUsage, publicUsageRow, usageForJobs, usageHeaderTotal } from "./usage/usage-api.js";
export type { PublicUsageRow } from "./usage/usage-api.js";
export { subscribeSpent, notifySpent } from "./usage/events.js";
export { loadRates, refreshRatesCache, setRatesKeySource } from "./usage/rates-cache.js";
export { estimateFromQuery, estimateSettingsFrom } from "./usage/estimate-job.js";
export type { EstimateQuery } from "./usage/estimate-job.js";
export { quoteJob, type JobQuoteQuery, type QuoteEnv } from "./usage/quote-job.js";
export { defaultPathStyle } from "./storage/s3-storage.js";
export { enqueueExtensionJob } from "./jobs/extension-api.js";
export { loadExtensions } from "./mcp/extensions.js";
export { listLibraryAudio, deleteLibraryAudio } from "./jobs/library-api.js";
export { saveAudioAsset } from "./jobs/audio-api.js";
export { isAudioUploadType } from "./jobs/intake.js";
export { pendingQuestion, answerQuestion } from "./mcp/questions.js";
export { providerDescriptors, providerPresets } from "@riff/core";
export { SqliteExtensionStore, type ExtensionStore } from "./extensions/store.js";
export { bundledExtensionIds, installBundledExtensions, removeExtensionFolder };
export { discoverThemes, resolveTheme } from "./extensions/theme-extensions.js";
export { discoverProviderExtensions, syncProviderExtensions } from "./extensions/provider-extensions.js";
export { saveLocalModels, localProviderId } from "./extensions/local-models.js";
export { addToolExtensions, inputsFromSchema, parseServerEntry, probeServerTools, removeToolExtension, type FoundTool } from "./mcp/tool-setup.js";
export { mcpClientBlocks, mcpRemoteBlocks, type McpClientBlock, type McpClientId, type McpEntry, type McpRemoteClientId } from "./mcp/clients.js";
export { createMcpHandler, type McpDeps } from "./mcp/server.js";
export { serveMcpHttp, MCP_HTTP_VERSIONS } from "./mcp/http.js";
export { stableNodePath } from "./mcp/node-path.js";
export { planAutoRoute } from "./jobs/route-auto.js";
export { withKeptFiles } from "./jobs/kept-takes.js";
export { renameInProjects } from "./jobs/rename-in-projects.js";
export { SameInputsError } from "./jobs/same-inputs.js";
export { enqueueVideoJob, saveStartFrame, publicJob, type EnqueueVideoBody } from "./jobs/video-api.js";
export { enqueueRecastJob, saveSourceClip, sourceClipFacts, type EnqueueRecastBody } from "./jobs/recast-api.js";
export { recastSourceLimits } from "./jobs/recast-length.js";
export { previewRecastPairing, enqueueRecastTailor, type RecastPairingRow } from "./jobs/recast-pairing.js";
export { enqueueQaJob, retryQaJob } from "./jobs/qa-api.js";
export { framesHaveFaces } from "./face-track/inputs.js";
export { enqueueTagJob } from "./jobs/tag-api.js";
export { SqliteQaStore, qaScoreId, type QaStore, type QaScoreRow } from "./qa/store.js";
export { SqliteTagStore, type TagStore } from "./qa/tags.js";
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
export { clearLastPlan } from "./jobs/last-plan.js";
export { addPlannerShot, duplicatePlannerProject, renamePlannerProject, duplicatePlannerShot, removePlannerShot, movePlannerShot, setPlannerDefaults, checkShotPatch } from "./jobs/shot-authoring.js";
export { enqueueShotPicture, enqueueShotAngle, enqueueShotPictureModels, alternateImagePick, enqueueShotPreview, useShotPicture, enqueueMissingPictures, enqueueEndPicture, draftTakesLastFrame, setEndPictures, setFilmModels } from "./jobs/shot-pictures.js";
export { framesOnlyShots } from "./jobs/end-pictures.js";
export { draftModelOf, readFilm, type FilmEnv, type FilmRead } from "./jobs/film-read.js";
export { cutShortChains, enqueueChainedShot, enqueueResumeShot, type WaitingShot } from "./jobs/chain-api.js";
export { stopPlannerWork } from "./jobs/stop-work.js";
export { enqueueStitchJob, enqueuePlannerHd, enqueueFinalStitch, reconcilePlannerFinals } from "./jobs/stitch-api.js";
export { enqueueCastSheets, bindCastSheet, remakeFaultySheet, castSheetPrompt, castWithoutPictures } from "./jobs/cast-sheets.js";
export { saveCastVoice, castVoice, castVoices, syncVoiceWords, keepApprovedVoices, setCastVoice } from "./jobs/cast-voice.js";
export { SqliteVoiceStore, type VoiceStore } from "./voice/voice-store.js";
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
export { SqliteRecipeStore, type RecipeStore, type RecipeRow } from "./jobs/recipes.js";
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
  listLibraryTrash,
  restoreLibraryAsset,
  purgeLibraryTrash,
  purgeExpiredTrash,
  allTrashIds,
  type PublicTrashed,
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
export { routeShot, refreshShotRoutes, PLANNED_PICTURE, routeLines, routeRefusal, routeNote, forgetRoutes, type ShotRoute, type RouteAsk, type RouteSummary } from "./jobs/shot-route.js";
export { plannedPiecesFrom, pieceTimeoutMultiplier, stableJobSeed } from "./person-track/freeze.js";

export { ensureEditorSequence, editEditorSequence, includeEditorShot, ownedSequenceTake } from "./jobs/sequence-api.js";

export { castBehindPicture, projectReviewInputs } from "./jobs/project-inputs.js";
export { parsePictureOptions, saveEditorPicture, type PictureFormat, type PictureOptions } from "./jobs/still-picture.js";
