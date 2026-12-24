import type { AccountService, Asset, BillingMeta, BrowserEvent, EmailChoices, EmailClick, EngagementService, QuestionAnswer, Unsubscribed, BillingService, LoadAmount, BillingSummary, CreditWorth, PlanOffer, Identity, Job, JobQueue, MemoryPatch, OutcomeStatus, ProviderKind, RequestMeta, SessionGrant, SignInResult, SignUpChoices, StorageTestResult, BotCheckWidget, BotPass, AccountProof, User, FailureReport } from "@riff/core";
import { EDIT_OPS, EDIT_ROLE, endPicturesDue, isBlockedShot, readSignUpChoices, MAX_ANSWER_TEXT, MAX_EVENT_BATCH, QUESTION_KEYS, TIP_KEYS, parseBrowserEvent, DEFAULT_SOUND, plannerProjectOf, OUTCOME_LABELS, compareKeys, jobNeedsYou, outcomeOf, pageSorted, workLine, parseWorld, markMissing, themeCss, type Appearance, APPEARANCE_THEME_IDS, SYSTEM_THEME, appearanceChoice, appearanceOf, isAppearance, systemThemeCss, combineEstimates, encodeRolePick, parseModelOverride, withModelOverride, RiffError, defaultProviderFor, parseRolePick, invalidInput, isProviderKind, isRecastSourceType, isRiffError, paidWorkNeedsBucket, suggestMotionGuide, modelSpeech, effectiveTalking, filmKey, recastSent, plannerActionRefusal, paidAmount, settledAmount, incomingUploadKey, isOwnIncomingUpload, isQaMode, isQualityTier, type QaMode, type QualityTier } from "@riff/core";
import { LocalIdentity } from "@riff/local";
import { UPLOAD_IMAGE_MAX_BYTES, UPLOAD_MAX_BYTES } from "@/uploads";
import { recastPick, recastLengthIssue, RECAST_TRIM_IN_EDITOR_HINT, startScreenAt, type StartScreen } from "@riff/core";
import { BUILT_IN_THEMES, LOCAL_NO_KEY, MICRO_USD_PER_CREDIT, listLocalServerModels, MAX_REPORT_NOTE, MAX_FAILURE_NOTE, buildFailureReport, isContentReportReason, workById, MAX_CONTACT_MESSAGE, isContactTopic, looksLikeEmail, parseContactLink, contactLinkText } from "@riff/core";
import { brand, capabilities, deployment } from "@/brand";
import { SessionIdentity } from "@/security/session-identity";
import { sceneDraftOf, takeDestination, takePayload, type HistoryRange, HISTORY_KIND_FILTERS, type HistoryKind, type HistoryStatus } from "@/history-target";
import type { EngagementView } from "@/ui/engagement/view";
import { GUEST, guestQuote } from "@/guest-quote";
import type { AssetDownloadItem } from "@/asset-download";
import { googleLanding } from "@/google-landing";

export { brand, capabilities };

type LocalRuntime = typeof import("@riff/local/runtime");

async function runtime(): Promise<LocalRuntime> {
  return import("@riff/local/runtime");
}

/**
 * The only place the app picks implementations. UI code imports from here, never from @riff/local.
 * The stores come from `@riff/local/services`: the free app's local database and files, or the module a build puts in its
 * place (`next.config.ts`). The steps that run on them are the same in every build.
 */
export async function getServices() {
  const shared = await (await import("@riff/local/services")).openServices();
  if (asked?.shared !== shared) asked = { shared, services: { ...shared, jobQueue: (await runtime()).stampStart(shared.jobQueue, requestStart) } };
  return asked.services;
}

/** The services, with a queue that says on every job which page asked for it. One copy for each opening of the services. */
let asked: { shared: OpenServices; services: OpenServices } | null = null;
type OpenServices = Awaited<ReturnType<typeof import("@riff/local/services")["openServices"]>>;

/** The screen the request running here came from, read only when it queues a job. Null outside a request. */
async function requestStart(): Promise<StartScreen | null> {
  try {
    return startScreenAt((await (await import("next/headers")).headers()).get("referer"));
  } catch {
    return null;
  }
}

/**
 * The services as one person uses them. Where the service owns the shared settings, each role's model and the checks follow
 * that person's Models level and Quality (`person-choices.ts`), and every job they queue carries those choices, so it runs as it
 * was priced. In the free app the settings are the person's own already, and nothing changes.
 */
async function servicesFor(user: Pick<User, "id">): Promise<Awaited<ReturnType<typeof getServices>>> {
  const shared = await getServices();
  // Where people sign in, whatever a request names by its id is looked up as the person who sent it.
  const s = deployment.identity === "accounts" ? { ...shared, repository: (await runtime()).ownRepository(shared.repository, () => user.id) } : shared;
  if (deployment.settings !== "service") return s;
  const rt = await runtime();
  const choices = await rt.readPersonChoices(s.prefs, s.settings, user.id);
  return { ...s, settings: s.settings.withChoices(choices), jobQueue: rt.stampChoices(s.jobQueue, choices) };
}

/** The services as the person sending this request uses them, or as everyone does when nobody is signed in. */
async function ownServices(): Promise<Awaited<ReturnType<typeof getServices>>> {
  if (deployment.settings !== "service") return getServices();
  const user = await identity.currentUser().catch(() => null);
  return user ? servicesFor(user) : getServices();
}

/** Who is acting: the one local person, or, where people sign in, the person whose session sent this request. */
export const identity: Identity = deployment.identity === "accounts" ? new SessionIdentity(async () => (await getServices()).accounts) : new LocalIdentity();

/**
 * Whether someone is signed in. Always true in the free app, where the one person at this computer is the user. Where people
 * sign in, false only when this request carries no live session, so a public page can render for a visitor.
 */
export async function readSignedIn(): Promise<boolean> {
  try {
    await identity.currentUser();
    return true;
  } catch (e) {
    if (isRiffError(e) && e.code === "unauthorized") return false;
    throw e;
  }
}

function withListedPiecePlan<T extends { payload: unknown; checkpoint?: unknown }>(job: T): T {
  const payload = job.payload;
  if (!payload || typeof payload !== "object") return job;
  const row = job.checkpoint && typeof job.checkpoint === "object" ? job.checkpoint as { piecePlan?: unknown; videoPieces?: { plan?: unknown } } : {};
  const piecePlan = (payload as { piecePlan?: unknown }).piecePlan ?? row.piecePlan ?? row.videoPieces?.plan;
  return piecePlan ? { ...job, payload: { ...payload, piecePlan } } : job;
}

export function startAppWorker(): void {
  getServices().catch((e: unknown) => console.error(`[riff] the app's services could not start: ${e instanceof Error ? e.message : String(e)}`));
}

export async function getJobQueue(): Promise<JobQueue> {
  return (await getServices()).jobQueue;
}

/** The signed-in person's account, for Settings, Account; null where nobody signs in or the session has ended. */
export async function readAccountSettings(token: string | null) {
  const accounts = (await getServices()).accounts;
  return accounts && token ? accounts.accountSettings(token) : null;
}

/** The models this service offers, where it chooses them; null in the free app. */
export async function readModelRoster() {
  return (await getServices()).settings.getOfferedRoster();
}

export async function readSettingsSnapshot(opts: { includeDisk?: boolean } = {}) {
  const rt = await runtime();
  const s = await ownServices();
  const snap = serviceSafeSnapshot(await rt.buildSnapshot({
    settings: s.settings,
    secrets: s.secrets,
    storage: s.getStorage(),
    queue: s.jobQueue,
    extraVideoProvider: capabilities.extraVideoProvider,
    includeDisk: opts.includeDisk && deployment.settings !== "service",
  }));
  return { ...snap, choices: personChoicesView(s.settings), homeBackdrop: s.settings.getHomeBackdrop() };
}

/** The person's Models level and Quality, and whether Careful is offered, where they are the person's own; null in the free app. */
function personChoicesView(settings: Awaited<ReturnType<typeof getServices>>["settings"]): { tier: QualityTier; qa: QaMode; carefulOffered: boolean } | null {
  const choices = deployment.settings === "service" ? settings.activeChoices() : null;
  // Only what the person chose: the provider stamp in these choices is the service's, and never leaves the server.
  return choices ? { tier: choices.tier, qa: choices.qa, carefulOffered: settings.getChoiceDefaults().carefulOffered } : null;
}

/**
 * Saves a person's own Models level or Quality with their account, where the service owns the shared settings. Careful is
 * refused while the service has turned it off. Returns the snapshot as they now see it.
 */
export async function savePersonChoices(body: { tier?: unknown; qa?: unknown }) {
  if (deployment.settings !== "service") throw new RiffError("unsupported", "These are set in Settings here.", "Choose them in Settings, Models and Quality.");
  const user = await identity.currentUser();
  const s = await getServices();
  if (body.tier !== undefined && !isQualityTier(body.tier)) throw invalidInput("That level is not one Riff offers.", "Choose Low, Medium or High.");
  if (body.qa !== undefined && !isQaMode(body.qa)) throw invalidInput("That choice is not one Riff offers.", "Choose Careful or Fast.");
  if (body.qa === "careful" && !s.settings.getChoiceDefaults().carefulOffered) throw new RiffError("unsupported", "Careful is not offered right now.", "Choose Fast. Riff will say when Careful is back.");
  if (isQualityTier(body.tier)) await s.prefs.set(user.id, "modelTier", body.tier);
  if (isQaMode(body.qa)) await s.prefs.set(user.id, "qaMode", body.qa);
  return readSettingsSnapshot();
}

/**
 * Where the service owns the settings and keys, the snapshot anyone signed in can read carries nothing of the service's own:
 * no bucket, endpoint or region, no part of any key (only whether one is set), no disk figures and no provider names.
 */
function serviceSafeSnapshot<T extends { storage: { kind: string }; secrets: Record<string, { last4: string | null }>; billingKeys: Record<string, { last4: string | null }>; providers: unknown[]; disk: unknown }>(snap: T): T {
  if (deployment.settings !== "service") return snap;
  const set = (rows: Record<string, { last4: string | null }>) => Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, { last4: row.last4 ? "set" : null }]));
  return {
    ...snap,
    storage: snap.storage.kind === "s3" ? { kind: "s3", bucket: "", region: "", endpoint: "", pathStyle: false } : { kind: snap.storage.kind, localDir: "" },
    secrets: set(snap.secrets), billingKeys: set(snap.billingKeys), providers: [], disk: { bytesUsed: 0, bytesFree: null },
  } as T;
}

/**
 * Where the service owns the shared settings and keys (`deployment.settings` "service", `deployment.secrets`
 * "environment"), no one's request may change them: one person's change would change Riff for everyone.
 */
function assertSharedSettingsOpen(): void {
  if (deployment.settings === "service" || deployment.secrets === "environment") {
    throw new RiffError("unsupported", "These settings are set by Riff for everyone.", "Nothing to change here.");
  }
}

export async function saveSettingsPatch(patch: import("@riff/local/runtime").SettingsPatch) {
  assertSharedSettingsOpen();
  const rt = await runtime();
  const s = await getServices();
  rt.applySettingsPatch(s.settings, s.secrets, patch);
  return rt.buildSnapshot({
    settings: s.settings,
    secrets: s.secrets,
    storage: s.getStorage(),
    queue: s.jobQueue,
    extraVideoProvider: capabilities.extraVideoProvider,
  });
}

export async function runKeyTest(key: string, kind: ProviderKind = "replicate") {
  assertSharedSettingsOpen();
  const rt = await runtime();
  const s = await getServices();
  const trimmed = key.trim();
  const use = trimmed || s.secrets.getText(kind) || "";
  const result = await rt.testProviderKey(use, fetch, kind);
  if (!result.ok) return result;
  if (trimmed) s.secrets.set(kind, Buffer.from(trimmed, "utf8"));
  return rt.loadConnectedLists({
    getKey: (k) => s.secrets.getText(k),
    getRoles: () => s.settings.getModelRoles(),
    setRoles: (roles) => s.settings.set("modelRoles", roles),
    fetchFn: fetch,
    cached: result,
  });
}

export async function loadRoleLists() {
  const rt = await runtime();
  const s = await ownServices();
  return rt.loadConnectedLists({
    getKey: (k) => s.secrets.getText(k),
    getRoles: () => s.settings.getModelRoles(),
    // Reading the lists may fill empty roles with the presets; where the service owns the roles, a read changes nothing.
    setRoles: (roles) => { if (deployment.settings === "person") s.settings.set("modelRoles", roles); },
    fetchFn: fetch,
  });
}

export function parseProviderKind(raw: unknown): ProviderKind {
  return typeof raw === "string" && isProviderKind(raw) ? raw : "replicate";
}

export async function runStorageTest(input: {
  kind: "local" | "s3";
  localDir?: string;
  bucket?: string;
  region?: string;
  endpoint?: string;
  pathStyle?: boolean;
  accessKeyId?: string;
  secretAccessKey?: string;
}): Promise<StorageTestResult> {
  // A probe reaches whatever address the form names, so it is only for whoever owns the settings.
  assertSharedSettingsOpen();
  const rt = await runtime();
  const s = await getServices();
  let accessKeyId = input.accessKeyId?.trim() ?? "";
  let secretAccessKey = input.secretAccessKey ?? "";
  if (input.kind === "s3" && (!accessKeyId || !secretAccessKey.trim())) {
    const raw = s.secrets.getText("s3");
    if (raw) {
      try {
        const parsed = JSON.parse(raw) as { accessKeyId?: string; secretAccessKey?: string };
        accessKeyId = accessKeyId || parsed.accessKeyId || "";
        secretAccessKey = secretAccessKey.trim() ? secretAccessKey : parsed.secretAccessKey || "";
      } catch {
        // Probe with whatever the form sent.
      }
    }
  }
  return rt.probeStorageInput({
    kind: input.kind,
    dataDir: s.dataDir,
    localDir: input.localDir,
    bucket: input.bucket,
    region: input.region,
    endpoint: input.endpoint,
    pathStyle: input.pathStyle,
    accessKeyId,
    secretAccessKey,
  });
}

export async function enqueueStorageMigrate() {
  assertSharedSettingsOpen();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return s.jobQueue.enqueue({
    ownerId: user.id,
    kind: "storage-migrate",
    payload: { from: "local", to: "s3" },
    idempotencyKey: `storage-migrate:${user.id}`,
    timeoutMs: 6 * 60 * 60 * 1000,
    maxAttempts: 1,
  });
}

export function httpError(e: unknown): { message: string; hint: string; status: number } {
  if (isRiffError(e)) {
    // `unsupported` is a request this build will not do (a hidden tool, a model without that option), not a server fault.
    const status =
      e.code === "invalid_input" || e.code === "storage_local_only" || e.code === "unsupported"
        ? 400
        : e.code === "not_found"
          ? 404
          : e.code === "budget" || e.code === "conflict" || e.code === "storage_full"
            ? 409
            : e.code === "unauthorized"
              ? 401
              : e.code === "rate_limited"
                ? 429
                : e.code === "insufficient_credit"
                  ? 402
                  : e.code === "region_unavailable"
                    ? 451
                    : 500;
    return { message: e.message, hint: e.hint, status };
  }
  console.error("[riff] unexpected request error", e);
  return { ...UNEXPECTED_ERROR, status: 500 };
}

/** What any route says for an error it does not know. Every route uses this reader, so it names no one screen's data. */
export const UNEXPECTED_ERROR = { message: "Something went wrong.", hint: "Reload the page." } as const;

export { paidWorkNeedsBucket };

export async function enqueueStylePackPreviews(body: { stylePackId?: string; groupId?: string }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const packId = typeof body.stylePackId === "string" ? body.stylePackId : "";
  const groupId = typeof body.groupId === "string" ? body.groupId : "";
  return rt.withToolWork(s.jobQueue, user.id, "generate", () => rt.enqueueStylePreviews({
    ownerId: user.id,
    packId,
    groupId,
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    repository: s.repository,
    hash: rt.nodeSha256,
  }));
}

export async function enqueueGenerate(
  body: import("@riff/local/runtime").EnqueueVideoBody &
    import("@riff/local/runtime").EnqueueImageBody & { output?: string },
) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  let replacement: import("@riff/core").Estimate | null = null;
  const changed = new Error("Output review changed");
  try {
  const job = await rt.withToolWork(s.jobQueue, user.id, "generate", async () =>
    body.output === "still"
      ? await rt.enqueueImageJob({
          ownerId: user.id,
          body,
          queue: s.jobQueue,
          settings: s.settings,
          secrets: s.secrets,
          repository: s.repository,
          hash: rt.nodeSha256,
        })
      : await rt.enqueueVideoJob({
          storage: s.getStorage(), dataDir: s.dataDir,
          ownerId: user.id,
          body,
          queue: s.jobQueue,
          settings: s.settings,
          secrets: s.secrets,
          repository: s.repository,
          gates: s.gates,
          ledger: s.ledger,
          log: s.log,
          hash: rt.nodeSha256,
          beforeEnqueue: body.reviewKey ? async (payload, review) => {
            const estimate = await readJobEstimate({ kind: payload.quality === "final" ? "hd" : body.reshoot ? "reshoot" : "video",
              jobId: payload.quality === "final" ? body.draftJobId : body.reshoot, durationSec: payload.durationSec, aspectRatio: payload.aspectRatio,
              resolution: payload.resolution, references: payload.references, startImageAssetId: payload.startImageAssetId, lastImageAssetId: payload.lastImageAssetId,
              motionGuideAssetId: payload.motionGuide?.clipAssetId, stylePresetId: payload.stylePresetId, rejectedFaceModels: payload.rejectedFaceModels,
              layout: payload.layout ? { durationSec: payload.layout.sceneSpec.durationSec, cuts: payload.layout.sceneSpec.cuts } : undefined,
              shots: 1, count: 1, packs: 1, motionGuide: "fast", upscale: payload.quality === "final", hdMode: payload.hdMode, missing: false, hasAudio: payload.generateAudio }, review);
            if (estimate.reviewKey !== body.reviewKey) { replacement = estimate; throw changed; }
          } : undefined,
        }));
  rt.notifySpent();
  if (typeof body.reshoot === "string" && body.reshoot && !body.retry) {
    const gen = await s.repository.getGeneration(body.reshoot);
    if (gen?.jobId) await noteVerdict(gen.jobId, "reshot");
  }
  return job;
  } catch (error) {
    if (error === changed && replacement) return { reviewRequired: replacement };
    if (error instanceof rt.SameInputsError) return { sameInputs: error.job };
    throw error;
  }
}

const CREATE_TAKE_KINDS: Job["kind"][] = ["video", "image", "edit"];
const projectOfJob = (job: Job) => (job.payload as { projectId?: unknown } | null)?.projectId ?? null;
const isShotJob = (job: Job) => Boolean((job.payload as { shotId?: unknown } | null)?.shotId);

/**
 * Create's takes. With a project, the strip shows that project's takes (Planner shot renders stay on the Board), plus this tab's
 * takes that were sent before any project was known. Without one, it lists the tab's session group as before.
 */
export async function listGenerateJobs(scope: { groupId: string; projectId?: string }, limit = 20, takeId?: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const { groupId, projectId } = scope;
  const listedPage = projectId
    ? await (async () => {
      const wide = Math.min(200, limit * 3);
      const [inProject, inTab] = await Promise.all([
        s.jobQueue.list({ ownerId: user.id, kind: CREATE_TAKE_KINDS, projectId }, { limit: wide }),
        groupId ? s.jobQueue.list({ ownerId: user.id, kind: CREATE_TAKE_KINDS, groupId }, { limit: wide }) : Promise.resolve({ items: [] as Job[], nextCursor: null }),
      ]);
      const seen = new Set<string>();
      const items = [...inProject.items, ...inTab.items.filter(job => projectOfJob(job) === null)]
        .filter(job => !isShotJob(job) && !seen.has(job.id) && Boolean(seen.add(job.id)))
        .sort((a, b) => (a.createdAt === b.createdAt ? b.id.localeCompare(a.id) : b.createdAt.localeCompare(a.createdAt)))
        .slice(0, limit);
      return { items, nextCursor: null };
    })()
    : await s.jobQueue.list({ ownerId: user.id, kind: CREATE_TAKE_KINDS, groupId }, { limit });
  // An improved clip is a take of its own; other edits are not takes.
  const page = { ...listedPage, items: await rt.withImprovedTakes(listedPage.items, id => s.jobQueue.get(id)) };
  const requested = takeId && !page.items.some(job => job.id === takeId) ? await s.jobQueue.get(takeId) : null;
  const belongs = (job: Job) => projectId ? projectOfJob(job) === projectId || (!projectOfJob(job) && (!job.groupId || job.groupId === groupId)) : !job.groupId || job.groupId === groupId;
  const jobs = requested?.ownerId === user.id && belongs(requested) && (requested.kind === "video" || requested.kind === "image") ? [...page.items, requested] : page.items;
  const groups = [...new Set(jobs.map(job => job.groupId).filter((id): id is string => Boolean(id)))];
  const qaPages = await Promise.all(groups.map(id => s.jobQueue.list({ ownerId: user.id, kind: ["qa"], groupId: id }, { limit: 50 })));
  const items = await rt.attachQa({
    jobs,
    qaJobs: qaPages.flatMap(row => row.items),
    store: s.qa,
    maxReshoots: s.settings.getQa().maxReshoots,
    floor: s.settings.getQa().floor,
    autoReshoot: s.settings.getQa().autoReshoot,
  });
  // What the takes listed here have cost, their checks included, so Create can say it beside the price of the next one.
  const spent = await rt.usageForJobs({ ownerId: user.id, usage: s.usage, jobIds: [...jobs, ...qaPages.flatMap(row => row.items)].map(job => job.id) });
  return { ...page, spent, items: await Promise.all((await rt.withKeptFiles(items, s.repository)).map(async job => {
    const sha = (job.result as { artifactSha256?: string } | null)?.artifactSha256;
    return { ...withListedPiecePlan(job), approved: Boolean(sha && await s.qa.takeApproved(job.id, sha)) };
  })) };
}

export async function readGenerateCaps(videoPick?: string) {
  const rt = await runtime();
  const s = await ownServices();
  return rt.readGenerateCaps({ settings: s.settings, secrets: s.secrets, videoPick });
}

/** The source lengths the Recast model in Settings takes: its own, else Riff's fallback (`recastSourceLimits`). */
export async function readRecastLengths() {
  const rt = await runtime();
  const s = await ownServices();
  return rt.recastSourceLimits({ settings: s.settings, secrets: s.secrets });
}

/** The prompt, picture and clip limits read from every model the app can send media to, from each live schema. */
export async function readModelLimits() {
  const rt = await runtime();
  const s = await ownServices();
  return rt.modelLimitsReport({ settings: s.settings, secrets: s.secrets, dataDir: s.dataDir });
}

/** Output limits for one job's own picks. Each pick is a role value like `fal:owner/name`; a provider without a saved key is refused. */
export async function readGenerateCapsFor(picks: { video?: string | null; image?: string | null; imageEdit?: string | null }) {
  const rt = await runtime();
  const s = await ownServices();
  const checked = (raw: string | null | undefined): string | undefined => {
    if (!raw) return undefined;
    const pick = parseRolePick(raw);
    if (!pick || !s.secrets.getText(pick.provider)) throw invalidInput("That model needs a saved key.", "Add the key in Settings.");
    return raw;
  };
  const there = rt.otherProviderFor(s.settings, "videoPreview", picks.video) ?? rt.otherProviderFor(s.settings, "image", picks.image) ?? rt.otherProviderFor(s.settings, "imageEdit", picks.imageEdit);
  return rt.readGenerateCaps({ settings: there ? s.settings.onProvider(there) : s.settings, secrets: s.secrets, videoPick: checked(picks.video), imagePick: checked(picks.image), imageEditPick: checked(picks.imageEdit) });
}

export async function listUsageRows(from?: string, to?: string, page?: { limit?: number; cursor?: string }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.listUsage({
    ownerId: user.id,
    usage: s.usage,
    since: typeof from === "string" && from ? from : undefined,
    until: typeof to === "string" && to ? to : undefined,
    page,
  });
}

export async function readUsageTotal() {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const rates = await rt.loadRates(s.dataDir);
  const billing = s.billing;
  return rt.usageHeaderTotal({
    ownerId: user.id,
    usage: s.usage,
    queue: s.jobQueue,
    rates,
    settings: rt.estimateSettingsFrom(s.settings),
    roles: s.settings.getModelRoles(),
    // A take a free generation pays for adds nothing while it runs (where there are free generations).
    ...(billing ? { freeJobs: async (ids: string[]) => new Set(ids.length ? await billing.freeGenerationJobs(user.id, ids) : []) } : {}),
  });
}

export async function readJobEstimate(query: import("@riff/local/runtime").VideoInputReview & {
  kind: string;
  projectId?: string;
  prompt?: string;
  castIds?: string[];
  /** Create: the take is tied to the project (its place pictures and pinned cast go too). */
  useProject?: boolean;
  photoreal?: boolean;
  /** A Planner draft: the model its HD goes to (`spec.route.final`), as `provider:id`. */
  finalModel?: string;
  /** This job's own model pick; the quote follows it. */
  modelOverride?: unknown;
  imageTask?: string;
  jobId?: string | null;
  shotIds?: string[];
  durationSec: number;
  shots: number;
  durationsSec?: number[];
  count: number;
  packs: number;
  motionGuide: string;
  upscale: boolean;
  missing: boolean;
  hasReferences?: boolean;
  hasGuide?: boolean;
  hasAudio?: boolean;
  describe?: boolean;
  hdMode?: "rerender" | "upscale-draft";
  pickBest?: boolean;
  reviseScene?: boolean;
  film?: boolean;
  planReview?: boolean;
  pictureCheck?: boolean;
  likeness?: boolean;
  op?: string;
  /** A blocked shot: priced on the model the layout route picks, per shot at that model's minimum plus its request fee. */
  layout?: { durationSec: number; cuts: number[] };
  /** Planner drafts: the lengths of the shots that get extra takes. */
  /** A voiceover's words in characters, for a voice billed by the character. */
  characters?: number;
  takeShotsSec?: number[];
}, verified?: Awaited<ReturnType<LocalRuntime["reviewVideoInputs"]>>) {
  const rt = await runtime();
  let s = await getServices();
  const video = ["video", "reshoot", "hd", "recast", "recast-hd"].includes(query.kind);
  const role = query.kind === "hd" || query.kind === "recast-hd" ? "videoFinal" : "videoPreview";
  let ownPick = query.kind === "recast" || query.kind === "recast-hd" ? null : parseModelOverride(query.modelOverride);
  // A guest (`deployment.guests`) sees prices too, for a question that names none of anyone's own work.
  const user = await identity.currentUser().catch((e: unknown) => {
    if (isRiffError(e) && e.code === "unauthorized" && guestQuote(query)) return GUEST;
    throw e;
  });
  // A signed-in person's price follows their own Models level and Quality; a guest's follows the service's defaults.
  if (user !== GUEST) s = await servicesFor(user);
  // A picked model is priced where it runs, as the job will be: on its own provider, or on the other while that one is down.
  const editRole = query.kind === "edit" ? EDIT_ROLE[EDIT_OPS.find((op) => op === query.op) ?? "fix"] : null;
  const pickRole = video ? role : editRole ?? (query.imageTask === "edit" ? "imageEdit" : "image");
  ownPick = rt.reachablePick(s.settings, pickRole, ownPick) as typeof ownPick;
  const there = rt.otherProviderFor(s.settings, pickRole, ownPick);
  if (there) s = { ...s, settings: s.settings.onProvider(there) };
  const settingsRoles = s.settings.getModelRoles();
  if (query.projectId && !query.jobId && !query.shotIds?.length && ["video", "image"].includes(query.kind)) {
    const caps = await rt.readGenerateCaps({ settings: s.settings, secrets: s.secrets, ...(ownPick ? query.kind === "video" ? { videoPick: encodeRolePick(ownPick.provider, ownPick.id) } : query.imageTask === "edit" ? { imageEditPick: encodeRolePick(ownPick.provider, ownPick.id) } : { imagePick: encodeRolePick(ownPick.provider, ownPick.id) } : {}) });
    const take: Parameters<typeof rt.projectReviewInputs>[0] = { repository: s.repository, ownerId: user.id, projectId: query.projectId, text: query.prompt ?? "", references: query.references ?? [], scope: query.useProject ? "tied" : "own", cap: query.kind === "video" ? caps.videoReferenceMax : query.imageTask === "edit" ? caps.imageEditReferenceMax : caps.imageReferenceMax, selectedIds: query.castIds, startImageAssetId: query.startImageAssetId };
    const references = await rt.projectReviewInputs(take);
    query = { ...query, references, hasReferences: references.length > 0 || await rt.castBehindPicture(take) };
  }
  // In auto mode a new draft is priced on the model the router would pick, so the quote matches what runs.
  if (!ownPick && (query.kind === "video" || query.kind === "reshoot") && !query.jobId && !query.shotIds?.length && s.settings.getRoutingMode() === "auto") {
    const planned = await rt.planAutoRoute({ body: { references: query.references, durationSec: query.durationSec, startImageAssetId: query.startImageAssetId, generateAudio: query.hasAudio === true, photoreal: query.photoreal }, roles: settingsRoles, secrets: s.secrets, dataDir: s.dataDir });
    if (planned && "decision" in planned) ownPick = planned.override;
  }
  // A blocked shot is always priced on the model its own route picks, whatever the routing mode.
  let layoutNote: string | null = null;
  if (!ownPick && query.layout && (query.kind === "video" || query.kind === "reshoot") && !query.jobId && !query.shotIds?.length) {
    const planned = await rt.planAutoRoute({ body: { references: query.references, durationSec: query.layout.durationSec, generateAudio: query.hasAudio === true, photoreal: query.photoreal, layoutClip: query.layout }, roles: settingsRoles, secrets: s.secrets, dataDir: s.dataDir });
    if (!planned || !("decision" in planned)) return { oneTake: null, upTo: null, lines: [], reviewError: "No available model takes a layout clip for this shot. Add a key for a model that takes a guide video, or turn blocking off." };
    ownPick = planned.override; layoutNote = planned.note;
  }
  const imageRole = query.imageTask === "edit" ? "imageEdit" : "image";
  const picked = withModelOverride(settingsRoles, video ? role : editRole ?? imageRole, ownPick);
  // A Planner draft's "up to" counts its HD on the model the shot is finished on, not the default one.
  const roles = role === "videoPreview" && query.finalModel ? { ...picked, videoFinal: query.finalModel } : picked;
  if (!video || !roles[role]) {
    if (query.kind === "image") {
      const caps = await rt.readGenerateCaps({ settings: s.settings, secrets: s.secrets, ...(ownPick ? (imageRole === "imageEdit" ? { imageEditPick: roles.imageEdit } : { imagePick: roles.image }) : {}) });
      const output = query.imageTask === "edit" ? caps.outputs.imageEdit : caps.outputs.image;
      // Priced at the size that will be asked for: the person's choice, else this model's default size.
      const resolution = query.resolution ?? (output.status === "ready" ? output.defaultResolution : "model default");
      const estimate = await rt.estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query: { ...query, resolution, hasReferences: query.hasReferences || Boolean(query.references?.length) }, roles: { ...roles, image: encodeRolePick(output.model.provider, output.model.version ? `${output.model.id}:${output.model.version}` : output.model.id) } });
      return { ...estimate, review: { output, model: output.model.id, aspectRatio: query.aspectRatio ?? "16:9", resolution, durationSec: 0, faceNote: null, settingsNote: null } };
    }
    return rt.estimateFromQuery({ dataDir: s.dataDir, settings: s.settings, query, ...(editRole && ownPick ? { roles } : {}) });
  }
  if (query.shotIds?.length) {
    const quotes: import("@riff/core").Estimate[] = [];
    // A Planner draft is priced on the model each shot is really routed to, at the length that model makes. A shot no model
    // can make is named, with its fix, and left out of the sum; it no longer takes the whole price with it.
    const drafts = query.kind === "video";
    const firstShot = drafts ? await s.repository.getShot(query.shotIds[0]!) : null;
    const routing = firstShot ? await rt.refreshShotRoutes({ sending: true, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, ownerId: user.id, projectId: firstShot.projectId, only: query.shotIds, runs: await rt.routedRuns(s.repository, firstShot.projectId, s.dataDir) }) : null;
    const refused = routing ? rt.routeRefusal(routing, query.shotIds) : null;
    const unmakeable = new Set(routing?.problems.map(row => row.shotId) ?? []);
    for (const id of query.shotIds) {
      const shot = await s.repository.getShot(id);
      const project = shot ? await s.repository.getProject(shot.projectId) : null;
      if (!shot || project?.ownerId !== user.id) throw invalidInput("That shot was not found.", "Reload the page.");
      // A shot made inside an earlier shot's clip (several blocked shots as one) is paid for there, at the run's length.
      if (unmakeable.has(id) || (drafts && shot.spec?.route?.joined)) continue;
      const generation = shot.latestGenerationId ? await s.repository.getGeneration(shot.latestGenerationId) : null;
      const route = drafts && !ownPick ? shot.spec?.route : undefined;
      // HD of a shot with no draft yet is priced on the model its HD goes to; once there is a draft, on what that draft froze.
      const hdModel = query.kind === "hd" && !ownPick && !generation ? shot.spec?.route?.final?.model : undefined;
      const routed = route?.model ? parseRolePick(route.model) : hdModel ? parseRolePick(hdModel) : null;
      quotes.push(await readJobEstimate({ ...query, shotIds: undefined, shots: 1, durationsSec: undefined, durationSec: route?.madeSec || shot.durationSec, references: shot.references,
        ...(routed ? { modelOverride: { provider: routed.provider, id: routed.id } } : {}),
        startImageAssetId: shot.startImageAssetId ?? (routed && !isBlockedShot(shot) ? rt.PLANNED_PICTURE : null), jobId: query.kind === "hd" ? generation?.jobId : undefined,
        // The route has already settled what this shot is made on. Asked again without its frames, a model that takes no pictures
        // of people was passed over for its cast, and the shot was priced on another model than the one it was made on.
        ...(routed && !isBlockedShot(shot) ? { framesShowCast: true } : {}), ...(route?.final?.model ? { finalModel: route.final.model } : {}) }));
    }
    const lines = routing ? rt.routeLines(routing) : [];
    return { ...combineEstimates(quotes), ...(lines.length ? { routeLines: lines } : {}), ...(refused ? { reviewError: `${refused.message} ${refused.fix}` } : {}) };
  }
  const owned = query.jobId ? await s.jobQueue.get(query.jobId) : null;
  if (query.jobId && (!owned || owned.ownerId !== user.id)) throw invalidInput("That clip was not found.", "Reload the page.");
  const frozen = owned?.payload as import("@riff/core").VideoPayload | import("@riff/core").RecastPayload | undefined;
  const planned = frozen ? rt.plannedPiecesFrom(frozen, owned?.checkpoint) : { piecePlan: undefined, identityMap: undefined, seed: null };
  const redo = owned?.status === "failed" && Boolean(planned.piecePlan) && query.kind !== "hd" && query.kind !== "recast-hd";
  const sourceId = query.sourceAssetId ?? query.motionGuideAssetId ?? (frozen && "sourceAssetId" in frozen ? frozen.sourceAssetId : undefined)
    ?? (frozen && "motionGuide" in frozen && frozen.motionGuide && typeof frozen.motionGuide === "object" ? frozen.motionGuide.clipAssetId : undefined);
  const source = sourceId ? await s.repository.getAsset(sourceId) : null;
  const recastEstimate = query.kind === "recast" || query.kind === "recast-hd";
  // Recast follows its own model's lengths, source and output alike (`recastLengthLimits`). Other video follows each model's
  // documented lengths, checked where the job is made.
  const durationSec = (recastEstimate && source && source.ownerId === user.id && source.durationSec) || frozen?.durationSec || query.durationSec;
  // Only a length that is known is checked: a price asked before any clip is chosen has none.
  if (recastEstimate && ((source && source.ownerId === user.id) || frozen)) {
    const frozenPick = frozen && "faceModel" in frozen ? frozen.faceModel ?? null : null;
    const limits = await rt.recastSourceLimits({ settings: s.settings, secrets: s.secrets, pick: frozenPick ?? recastPick({ setting: s.settings.getRecast().videoModel, quality: query.kind === "recast-hd" ? "final" : "draft" }) });
    const issue = recastLengthIssue(durationSec, limits);
    if (issue) throw invalidInput(issue.message, issue.kind === "short" ? issue.hint : RECAST_TRIM_IN_EDITOR_HINT);
  }
  if (!recastEstimate && !redo) {
    const input = { ...query, ...(frozen ?? {}), quality: role === "videoFinal" ? "final" : "draft", model: undefined,
      faceModel: undefined, durationSec, aspectRatio: frozen && "aspectRatio" in frozen ? frozen.aspectRatio : query.aspectRatio,
      resolution: role === "videoFinal" ? undefined : frozen?.resolution ?? query.resolution,
      rejectedFaceModels: query.rejectedFaceModels ?? frozen?.rejectedFaceModels };
    // A take made on its own pick, or by the router, is finished and re-shot on that same pick.
    const frozenVideo = frozen as { modelOverride?: unknown; routed?: { final?: unknown } } | undefined;
    const frozenPick = parseModelOverride(query.kind === "hd" && frozenVideo?.routed?.final ? frozenVideo.routed.final : frozenVideo?.modelOverride);
    if (!ownPick && rt.otherProviderFor(s.settings, role, rt.reachablePick(s.settings, role, frozenPick))) return readJobEstimate({ ...query, modelOverride: frozenPick }, verified);
    const reviewRoles = ownPick ? roles : withModelOverride(roles, role, frozenPick);
    const review = verified ?? await rt.reviewVideoInputs({ input, inspectMedia: false, roles: reviewRoles, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, ownerId: user.id, getKey: kind => s.secrets.getText(kind), roster: s.settings.getModelRoster() });
    const estimate = await rt.estimateFromQuery({ dataDir: s.dataDir, settings: s.settings,
      roles: { ...roles, [role]: encodeRolePick(review.provider, review.version ? `${review.model}:${review.version}` : review.model) },
      query: { ...query, durationSec: query.layout?.durationSec ?? review.durationSec, resolution: review.resolution, modelRates: { id: review.model, rates: review.rates },
        hasReferences: Boolean(input.references?.length) || query.hasReferences, hasGuide: Boolean(sourceId) || query.hasGuide, hasFrames: Boolean(input.startImageAssetId || input.lastImageAssetId),
        hasAudio: frozen && "generateAudio" in frozen ? frozen.generateAudio : query.hasAudio } });
    const hash = rt.nodeSha256();
    hash.update(new TextEncoder().encode(JSON.stringify([review.provider, review.model, review.version, review.durationSec, review.aspectRatio, review.resolution, estimate.oneTake, estimate.upTo, estimate.lines, estimate.unknownReasons])));
    return { ...estimate, reviewKey: hash.digestHex(), review: { output: review.output, model: review.model, durationSec: review.durationSec, aspectRatio: review.aspectRatio, resolution: review.resolution, faceNote: review.faceNote ?? layoutNote, settingsNote: review.settingsNote } };
  }
  const resolution = frozen?.resolution && frozen.resolution !== "model default" ? frozen.resolution : role === "videoFinal" ? "1080p" : "480p";
  const checkpoint = (owned?.checkpoint as { videoPieces?: { pieces: Record<string, { checked?: boolean; paid?: { charged?: boolean }; retryMode?: string }> } } | null)?.videoPieces;
  let pieceCalls: import("@riff/core").EstimateJob["pieceCalls"];
  if (redo && planned.piecePlan) {
    pieceCalls = planned.piecePlan.pieces.filter(piece => !checkpoint?.pieces[String(piece.index)]?.checked).filter(piece => !checkpoint?.pieces[String(piece.index)]?.paid?.charged || checkpoint.pieces[String(piece.index)]?.retryMode === "redo").map(piece => ({ durationSec: piece.callSec, inputDurationSec: source && source.ownerId === user.id ? piece.durationSec : 0, billsInput: Boolean(source && source.ownerId === user.id) }));
  }
  const estimate = await rt.estimateFromQuery({
    dataDir: s.dataDir,
    settings: s.settings,
    // A Recast take already started is priced on its own model, not the one Settings name now.
    recastStarted: (frozen as { faceModel?: { provider: string; id: string } } | undefined)?.faceModel ?? null,
    query: {
      ...query,
      durationSec,
      resolution,
      chunked: Boolean(redo && planned.piecePlan),
      pieceCalls,
      hasReferences: query.hasReferences || Boolean(query.references?.length),
      // A start or end picture is a picture, not a clip: only a source clip can be billed by the second as input.
      hasGuide: query.hasGuide || Boolean(query.sourceAssetId || sourceId),
      hasFrames: Boolean(query.startImageAssetId || query.lastImageAssetId),
      ...(redo && frozen?.quality === "final" ? { kind: owned?.kind === "recast" ? "recast-hd" : "hd", upscale: true } : {}),
    },
  });
  const pick = parseRolePick(roles[role]);
  return {
    ...estimate,
    review: {
      model: frozen?.faceModel?.id ?? pick?.id ?? "",
      durationSec,
      aspectRatio: frozen && "aspectRatio" in frozen ? frozen.aspectRatio : "16:9",
      resolution,
      faceNote: frozen?.faceNote ?? null,
      settingsNote: null,
    },
  };
}

export async function subscribeUsageEvents(fn: () => void): Promise<() => void> {
  const rt = await runtime();
  await getServices();
  return rt.subscribeSpent(fn);
}

export async function listLibraryReferences(q?: string, page?: { limit?: number; cursor?: string }) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).listLibraryReferences({ ownerId: user.id, repository: s.repository, tags: s.tags, q, page });
}

export async function listLibraryGenerated(q?: string, page?: { limit?: number; cursor?: string }, kind?: "still" | "clip") {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).listLibraryGenerated({ ownerId: user.id, repository: s.repository, tags: s.tags, q, page, kind });
}

async function readCollectionPages<T>(get: (page: { limit: number; cursor?: string }) => Promise<{ items: T[]; nextCursor: string | null }>) {
  const rows: T[] = [];
  let cursor: string | undefined;
  do {
    const page = await get({ limit: 200, cursor });
    rows.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return rows;
}

export async function readAssetCollection(filter: "all" | "video" | "stills" | "references", q?: string, page?: { limit?: number; cursor?: string }) {
  const rt = await runtime();
  const { repository, tags } = await getServices();
  const { id: ownerId } = await identity.currentUser();
  const scope = { ownerId, repository, tags };
  if (filter === "references") return rt.listLibraryReferences({ ...scope, q, page });
  if (filter !== "all") return rt.listLibraryGenerated({ ...scope, q, page, kind: filter === "video" ? "clip" : "still", includeUploads: true });
  const [refs, media, audio, cast] = await Promise.all([
    readCollectionPages(page => rt.listLibraryReferences({ ...scope, q, page })),
    // A film's files are inside its card (`readAssetProjects`). A search looks through everything.
    readCollectionPages(page => rt.listLibraryGenerated({ ...scope, q, page, includeUploads: true, ...(q?.trim() ? {} : { projectId: null }) })),
    readCollectionPages(page => rt.listLibraryAudio({ ...scope, q, page })),
    readCollectionPages(page => rt.listLibraryAvatars({ ...scope, page })),
  ]);
  const avatarRows = cast.filter(row => !q || row.name.toLowerCase().includes(q.trim().toLowerCase())).map(row => ({ id: row.id, name: row.name, kind: "avatar" as const, createdAt: row.createdAt, assetIds: row.views.length ? row.views.map(view => view.assetId) : row.sourceAssetId ? [row.sourceAssetId] : [] }));
  const audioRows = audio.map(row => ({ ...row, kind: "audio" as const, assetIds: [] }));
  const known = new Set([...refs, ...avatarRows].flatMap(row => row.assetIds));
  const rows = [...refs, ...media.filter(row => !known.has(row.id)), ...audioRows, ...avatarRows];
  const newest = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);
  const key = (row: typeof rows[number]) => [row.createdAt, row.id];
  return pageSorted(rows.sort((a, b) => newest(key(a), key(b))), page, key, newest);
}

/** The films that hold files, for the cards at the top of Assets. */
export async function readAssetProjects() {
  const { repository } = await getServices();
  const { id: ownerId } = await identity.currentUser();
  return repository.assetProjects(ownerId, { kinds: ["image", "video"], sources: ["generated", "stitch", "export"] });
}

/** One film's files, its shots in order, and which files those shots use now. Null for a project that is not theirs. */
export async function readProjectAssets(projectId: string) {
  const rt = await runtime();
  const { repository, tags } = await getServices();
  const { id: ownerId } = await identity.currentUser();
  const project = await repository.getProject(projectId);
  if (!project || project.ownerId !== ownerId) return null;
  const [items, shots] = await Promise.all([readCollectionPages(page => rt.listLibraryGenerated({ ownerId, repository, tags, page, projectId })), allShots(repository, projectId)]);
  const takes = await Promise.all(shots.map(shot => shot.latestGenerationId ? repository.getGeneration(shot.latestGenerationId) : null));
  const inUse = [...shots.flatMap(shot => [shot.startImageAssetId, shot.endImageAssetId]), ...takes.map(take => take?.ownerId === ownerId ? take.outputAssetId : null)].filter((id): id is string => Boolean(id));
  return { project: { id: project.id, title: project.title }, shots: shots.map(shot => ({ id: shot.id, index: shot.index })), inUse, items };
}

export async function readAssetUses(ids: string[]) {
  const rt = await runtime();
  const { repository } = await getServices();
  const { id: ownerId } = await identity.currentUser();
  const wanted = new Set(ids);
  const projects = await rt.listPlannerProjects(repository, ownerId);
  return (await Promise.all(projects.map(async project => {
    const [shots, sequence] = await Promise.all([allShots(repository, project.id), repository.getSequence(ownerId, project.id)]);
    const memory = project.world.memory;
    const inMemory = [...(memory?.cast.flatMap(item => item.references) ?? []), ...(memory?.sceneReferences ?? [])].some(use => wanted.has(use.source.id));
    const links = await Promise.all(shots.map(async shot => {
      const authoringUses = wanted.has(shot.startImageAssetId ?? "") || wanted.has(shot.endImageAssetId ?? "") || shot.references.some(use => wanted.has(use.source.id));
      if (authoringUses) return shot;
      const take = shot.latestGenerationId ? await repository.getGeneration(shot.latestGenerationId) : null;
      return take?.ownerId === ownerId && (wanted.has(take.outputAssetId ?? "") || take.references.some(use => wanted.has(use.source.id))) ? shot : null;
    }));
    const usedShots = links.filter(shot => shot !== null);
    const inSequence = [...(sequence?.clips ?? []), ...(sequence?.overlays ?? []), ...(sequence?.music ?? [])].some(clip => wanted.has(clip.assetId ?? ""));
    if (!inMemory && !inSequence && !usedShots.length) return null;
    return { id: project.id, title: project.title, shots: usedShots.map(shot => ({ id: shot.id, title: shot.title })), inMemory, inSequence };
  }))).filter(row => row !== null);
}

export async function readMediaDetails(id: string) {
  const s = await getServices(); const user = await identity.currentUser();
  const asset = await s.repository.getAsset(id);
  if (!asset || asset.ownerId !== user.id) return null;
  return { named: Boolean(asset.name), source: asset.source, id: asset.id, name: asset.name ?? (asset.kind === "video" ? "Clip" : asset.kind === "audio" ? "Sound" : "Still"), kind: asset.kind, durationSec: asset.durationSec, width: asset.width, height: asset.height, bytes: asset.bytes, contentType: asset.contentType, createdAt: asset.createdAt, hasPoster: asset.kind === "image" || Boolean(asset.posterKey), tags: (await s.tags.listForAssets([id])).get(id) ?? [] };
}

export async function renameMedia(id: string, raw: unknown) {
  const s = await getServices(); const user = await identity.currentUser();
  const asset = await s.repository.getAsset(id);
  if (!asset || asset.ownerId !== user.id) throw new RiffError("not_found", "The media was not found.", "Reload the page.");
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name || name.length > 80) throw new RiffError("invalid_input", "Use a name of 1 to 80 characters.", "");
  await s.repository.saveAsset({ ...asset, name });
  if (name !== asset.name) await (await runtime()).renameInProjects({ repository: s.repository, ownerId: user.id, sourceId: id, name, now: new Date().toISOString() });
  return { id, name };
}

export async function listLibraryClips() {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).listMotionClips({ ownerId: user.id, repository: s.repository });
}

export async function getLibraryReference(id: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).getLibraryReference({ ownerId: user.id, id, repository: s.repository, tags: s.tags });
}

export async function saveLibraryReference(body: { name?: unknown; kind?: unknown; notes?: unknown; assetIds?: unknown }, id?: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.saveLibraryReference({ ownerId: user.id, id, body, repository: s.repository });
}

export async function deleteLibraryReference(id: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).deleteLibraryReference({ ownerId: user.id, id, repository: s.repository });
}

export async function listLibraryAudio(q?: string, page?: { limit?: number; cursor?: string }) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).listLibraryAudio({ ownerId: user.id, repository: s.repository, q, page });
}

/** When a file deleted now goes to Trash, or null where deleting removes it at once (`deployment.trashDays`). */
function trashedNow(): string | null {
  return deployment.trashDays > 0 ? new Date().toISOString() : null;
}

export async function deleteLibraryAudio(id: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).deleteLibraryAudio({ ownerId: user.id, id, repository: s.repository, storage: s.getStorage(), trashedAt: trashedNow() });
}

export async function deleteLibraryGenerated(id: string, includeUploads = false) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).deleteLibraryGenerated({ ownerId: user.id, id, repository: s.repository, storage: s.getStorage(), includeUploads, trashedAt: trashedNow() });
}

/** The signed-in person's Trash, newest deleted first. A build without one answers 404 at its proxy. */
export async function readLibraryTrash(page?: { limit?: number; cursor?: string }) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).listLibraryTrash({ ownerId: user.id, repository: s.repository, keepDays: deployment.trashDays, now: Date.now(), page });
}

/**
 * What a person does in Trash: restore a file (refused when their storage has no room for it), remove one for good
 * (Delete now), or remove everything (Empty trash).
 */
export async function runLibraryTrashAction(action: string, body: unknown): Promise<{ ok: true; count?: number }> {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const rt = await runtime();
  switch (action) {
    case "restore": {
      const id = field(body, "id", 80);
      const ok = await rt.restoreLibraryAsset({ ownerId: user.id, id, repository: s.repository, assertRoom: s.billing ? (bytes) => s.billing!.assertRoom(user.id, bytes) : undefined });
      if (!ok) throw new RiffError("not_found", "That file is no longer in Trash.", "Reload the page.");
      return { ok: true };
    }
    case "delete":
      return { ok: true, count: await rt.purgeLibraryTrash({ ownerId: user.id, ids: [field(body, "id", 80)], repository: s.repository, storage: s.getStorage() }) };
    case "empty":
      return { ok: true, count: await rt.purgeLibraryTrash({ ownerId: user.id, ids: await rt.allTrashIds({ ownerId: user.id, repository: s.repository }), repository: s.repository, storage: s.getStorage() }) };
    default:
      throw new RiffError("not_found", "That action does not exist.", "Reload the page.");
  }
}

export async function makeCutout(body: { assetId?: string; strength?: unknown; refine?: unknown; preview?: boolean; name?: string; mode?: string; again?: boolean; media?: string }) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const rt = await runtime();
  const assetId = typeof body.assetId === "string" ? body.assetId : "";
  const name = typeof body.name === "string" ? body.name : undefined;
  if (body.mode === "model") {
    const job = await rt.enqueueCutoutJob({ ownerId: user.id, assetId, name, groupId: "cutout", again: body.again === true, media: body.media === "video" ? "video" : "image", queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: rt.nodeSha256 });
    return { jobId: job.id };
  }
  return rt.cutoutAsset({ ownerId: user.id, assetId, strength: rt.parseCutoutStrength(body.strength), refine: rt.parseCutoutRefine(body.refine), preview: body.preview === true, name, repository: s.repository, storage: s.getStorage() });
}

export async function listLibraryAvatars(page?: { limit?: number; cursor?: string }, query?: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const rt = await runtime();
  const scope = { ownerId: user.id, repository: s.repository };
  const q = query?.trim().toLowerCase();
  if (!q) return rt.listLibraryAvatars({ ...scope, page });
  const rows = await readCollectionPages(page => rt.listLibraryAvatars({ ...scope, page }));
  return pageSorted(rows.filter(row => row.name.toLowerCase().includes(q)), page, row => [row.createdAt, row.id], (a, b) => compareKeys(b, a));
}

export async function getLibraryAvatar(id: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).getLibraryAvatar({ ownerId: user.id, id, repository: s.repository });
}

export async function saveLibraryAvatar(body: { name?: unknown; look?: unknown; assetIds?: unknown; photoAssetId?: unknown; stylePackId?: unknown; traits?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.withToolWork(s.jobQueue, user.id, "avatars", () => rt.saveLibraryAvatar({
    ownerId: user.id,
    body,
    repository: s.repository,
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    hash: rt.nodeSha256,
  }));
}

export async function patchLibraryAvatar(id: string, body: { name?: unknown; look?: unknown; locked?: unknown }) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).patchLibraryAvatar({ ownerId: user.id, id, body, repository: s.repository });
}

export async function deleteLibraryAvatar(id: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).deleteLibraryAvatar({ ownerId: user.id, id, repository: s.repository });
}

export async function fillMissingAvatarViews(id: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.withToolWork(s.jobQueue, user.id, "avatars", () => rt.fillMissingAvatarViews({
    ownerId: user.id,
    id,
    repository: s.repository,
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    hash: rt.nodeSha256,
  }));
}

export async function reshootAvatarView(id: string, label: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.withToolWork(s.jobQueue, user.id, "avatars", () => rt.reshootAvatarView({
    ownerId: user.id,
    id,
    label,
    repository: s.repository,
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    hash: rt.nodeSha256,
  }));
}

export async function replaceAvatarView(id: string, label: string, assetId: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return (await runtime()).replaceAvatarView({ ownerId: user.id, id, label, assetId, repository: s.repository });
}

export async function getGenerateJob(id: string): Promise<(Job & { displayName?: string }) | null> {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const job = await s.jobQueue.get(id);
  if (!job || job.ownerId !== user.id) return null;
  return (await (await runtime()).attachMediaNames([job], s.repository))[0] ?? null;
}

export async function cancelGenerateJob(id: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const job = await s.jobQueue.get(id);
  if (!job || job.ownerId !== user.id) return null;
  return s.jobQueue.cancel(id);
}

export async function keepGenerateTake(id: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const out = await rt.keepTake({ ownerId: user.id, jobId: id, queue: s.jobQueue, qa: s.qa, log: s.log });
  await noteVerdict(id, "kept");
  await keepVoiceOfTake(id);
  return out;
}

/** What the person did with a take, kept locally for learning. A failure here never changes the take's own result. */
async function noteVerdict(jobId: string, verdict: "kept" | "used" | "reshot" | "rejected", note = "") {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  await rt.recordTakeVerdict({
    repository: s.repository, queue: s.jobQueue, qa: s.qa, ownerId: user.id, jobId, verdict, note,
    promptHash: (text) => { const sha = rt.nodeSha256(); sha.update(new TextEncoder().encode(text)); return sha.digestHex(); },
  });
}

export async function useGenerateTake(id: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const out = await rt.useTake({ ownerId: user.id, jobId: id, queue: s.jobQueue, qa: s.qa, log: s.log });
  await noteVerdict(id, "used");
  await keepVoiceOfTake(id);
  return out;
}

export async function retryGenerateQa(id: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.retryQaJob({ ownerId: user.id, jobId: id, queue: s.jobQueue });
}

export async function saveGenerateStartFrame(file: { type: string; size: number; stream: () => AsyncIterable<Uint8Array> }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.saveStartFrame({
    ownerId: user.id,
    file,
    repository: s.repository,
    storage: s.getStorage(),
  });
}

/** Where storage has a limit, an upload that would pass it is refused before anything is kept. */
async function assertUploadRoom(bytes: number): Promise<void> {
  const billing = (await getServices()).billing;
  if (billing) await billing.assertRoom((await identity.currentUser()).id, bytes);
}

const tooBig = () => invalidInput("Use an image under 20 MB or a clip under 200 MB.", "Try another file.");

function directUploadFits(type: string, bytes: number): boolean {
  return /^(image|video|audio)\/[a-z0-9.+-]{1,60}$/.test(type) && Number.isSafeInteger(bytes) && bytes > 0 && bytes <= (type.startsWith("image/") ? UPLOAD_IMAGE_MAX_BYTES : UPLOAD_MAX_BYTES);
}

/**
 * Starts an upload straight to storage, where the deployment sends them that way (`deployment.uploads`) and the storage
 * can sign the link. The link takes exactly this file's type and size, for 15 minutes. `{ direct: false }` tells the
 * browser to send the file to the app instead. A file too big, or over the person's storage, is refused here, before
 * anything is sent.
 */
export async function startDirectUpload(body: { type?: unknown; size?: unknown }): Promise<{ direct: false } | { direct: true; key: string; url: string; headers: Record<string, string> }> {
  if (deployment.uploads !== "direct") return { direct: false };
  const storage = (await getServices()).getStorage();
  if (!storage.presignPut) return { direct: false };
  const type = typeof body.type === "string" ? body.type.trim().toLowerCase() : "";
  const size = typeof body.size === "number" ? body.size : Number.NaN;
  if (!directUploadFits(type, size)) throw tooBig();
  await assertUploadRoom(size);
  const user = await identity.currentUser();
  const { randomBytes } = await import("node:crypto");
  const key = incomingUploadKey(user.id, Date.now(), randomBytes(12).toString("hex"));
  const url = await storage.presignPut(key, { contentType: type, contentLength: size });
  return url ? { direct: true, key, url, headers: { "Content-Type": type } } : { direct: false };
}

/**
 * Finishes an upload the browser sent straight to storage: the same checks and saving as a file sent to the app
 * (`saveGenerateUpload`), read back from storage, then the waiting copy is deleted. Only the signed-in person's own
 * waiting files can be finished.
 */
export async function finishDirectUpload(body: { key?: unknown; name?: unknown; reference?: unknown; recastSource?: unknown }) {
  const user = await identity.currentUser();
  const key = typeof body.key === "string" ? body.key : "";
  if (!isOwnIncomingUpload(key, user.id)) throw invalidInput("That upload was not found.", "Add the file again.");
  const storage = (await getServices()).getStorage();
  const info = await storage.head(key);
  if (!info) throw invalidInput("That upload did not arrive.", "Add the file again.");
  try {
    if (!directUploadFits(info.contentType.toLowerCase(), info.bytes)) throw tooBig();
    const name = typeof body.name === "string" ? body.name.replace(/^.*[\\/]/, "").slice(0, 160) || "Upload" : "Upload";
    const stream = async function* () {
      const got = await storage.get(key);
      if (!got) throw invalidInput("That upload did not arrive.", "Add the file again.");
      yield* got.body;
    };
    const file = { name, type: info.contentType.toLowerCase(), size: info.bytes, stream };
    return body.recastSource === true ? await saveRecastSource(file) : await saveGenerateUpload(file, body.reference === true);
  } finally {
    await storage.delete(key).catch(() => undefined);
  }
}

export async function saveGenerateUpload(file: { name?: string; type: string; size: number; stream: () => AsyncIterable<Uint8Array> }, asReference = false) {
  if (isRecastSourceType(file.type)) return saveRecastSource(file);
  await assertUploadRoom(file.size);
  const audioRt = await runtime();
  if (audioRt.isAudioUploadType(file.type)) {
    const s = await getServices();
    return audioRt.saveAudioAsset({ ownerId: (await identity.currentUser()).id, file, repository: s.repository, storage: s.getStorage() });
  }
  const uploaded = await saveGenerateStartFrame(file);
  if (asReference) {
    const rt = await runtime(); const s = await getServices(); const user = await identity.currentUser();
    // Only a detected face makes an upload a character (an identity input). Anything else is an object until the person picks a kind in Assets.
    const { mkdtemp, rm } = await import("node:fs/promises"); const { tmpdir } = await import("node:os"); const { join } = await import("node:path");
    const tmp = await mkdtemp(join(tmpdir(), "riff-upload-kind-"));
    const hasFace = await rt.framesHaveFaces({ assetIds: [uploaded.assetId], repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, tmp }).catch(() => false);
    await rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    await rt.saveLibraryReference({ ownerId: user.id, repository: s.repository, body: { name: (file.name ?? "Upload").replace(/\.[^.]+$/, "").slice(0, 80) || "Upload", kind: hasFace ? "character" : "object", notes: "", assetIds: [uploaded.assetId] } });
  }
  return uploaded;
}

/** A file of the signed-in person, to serve. `trashed` reads one in Trash instead, for the Trash view's tiles. */
export async function readGenerateAsset(assetId: string, opts: { trashed?: boolean } = {}) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const asset = opts.trashed ? await s.repository.getTrashedAsset(assetId) : await s.repository.getAsset(assetId);
  if (!asset || asset.ownerId !== user.id) return null;
  return { asset, storage: s.getStorage() };
}

export type { AssetDownloadItem } from "@/asset-download";

/**
 * The files of one "Download selected" zip, checked before a byte is sent (`planAssetDownload`): every id is the signed-in
 * person's own and not in Trash, and the zip stays inside this deployment's limits.
 */
export async function prepareAssetDownload(items: AssetDownloadItem[]) {
  const { planAssetDownload } = await import("@/asset-download");
  const user = await identity.currentUser();
  const s = await getServices();
  return planAssetDownload({ items, ownerId: user.id, limits: deployment.bulkDownload, getAsset: id => s.repository.getAsset(id), storage: s.getStorage() });
}

async function allShots(repository: import("@riff/core").Repository, projectId: string) {
  const items: import("@riff/core").Shot[] = [];
  let cursor: string | undefined;
  for (;;) {
    const page = await repository.listShots(projectId, cursor ? { cursor, limit: 200 } : { limit: 200 });
    items.push(...page.items);
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return items;
}

/** The model a film's clips are made on, from its shots: one can be picked on them, so the default is not always it. */
const draftModelOf = (shots: ReadonlyArray<import("@riff/core").Shot>): string | null => shots.find((shot) => shot.spec?.route?.model)?.spec?.route?.model ?? null;

export async function readPlanner(_groupId?: string, projectId?: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  let project = await rt.ensurePlannerProject({ ownerId: user.id, repository: s.repository, projectId: projectId ?? (await s.prefs.get(user.id, "activeProjectId")) ?? undefined });
  const projects = await rt.listPlannerProjects(s.repository, user.id);
  if (!(await s.prefs.get(user.id, "activeProjectId"))) await s.prefs.set(user.id, "activeProjectId", project.id);
  let shots = await allShots(s.repository, project.id);
  // Every read of the plan routes its shots again, so a change of Settings model, keys, blocking, a length or a picture shows
  // on the shot (and in what the next run will be asked to confirm) before anything is sent.
  let routing: { routes: Array<{ model: string; name: string; shots: number[]; reason: string | null }>; problems: Array<{ shotId: string; shot: number; message: string; fix: string }>; lines: string[] } = { routes: [], problems: [], lines: [] };
  try {
    // Length follows the voice: a talking shot with its voice and no clip yet shows the length it will be made at.
    shots = await rt.fitShotsToVoices({ ownerId: user.id, project, shots, queue: s.jobQueue, repository: s.repository });
    const routed = await rt.refreshShotRoutes({ settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, ownerId: user.id, projectId: project.id, runs: await rt.routedRuns(s.repository, project.id, s.dataDir) });
    if (routed.shots.length === shots.length) shots = routed.shots;
    routing = { routes: routed.routes, problems: routed.problems, lines: rt.routeLines(routed) };
  } catch { /* the plan still opens; the send routes each shot again */ }
  // One speech route for the whole film, from its video model; kept once a clip exists. Decided here so the voices, the
  // lip sync and the cut all read the same answer.
  try { project = await rt.decideFilmSpeech({ project, shots, settings: s.settings, repository: s.repository }); } catch { /* the route is decided at the first render */ }
  const recipes = await s.recipes.list(user.id);
  const filter: { ownerId: string; kind: Array<"plan" | "image" | "video" | "stitch" | "qa" | "edit">; groupId?: string } = {
    ownerId: user.id,
    kind: ["plan", "image", "video", "stitch", "qa", "edit"],
  };
  const root = project.world.variantOf ?? project.id;
  // Newest first, and nothing of a film is older than the film it was made in: an account's earlier work is never read.
  const since = projects.find(row => row.id === root)?.createdAt ?? project.createdAt;
  const all = []; let cursor: string | undefined;
  do { const page = await s.jobQueue.list(filter, { limit: 200, cursor }); all.push(...page.items); cursor = (page.items.at(-1)?.createdAt ?? "") >= since ? page.nextCursor ?? undefined : undefined; } while (cursor);
  const family = new Set(projects.filter(row => row.id === root || row.world.variantOf === root).map(row => row.id));
  const ids = new Set(all.filter(job => { const id = plannerProjectOf(job.payload); return id === project.id || (job.kind === "plan" && id && family.has(id)); }).map(job => job.id));
  // Voice lines and lip syncs are edits the Planner tracks as they are; only clip improvements are shown as takes.
  const listed = { items: await rt.withImprovedTakes(all.filter(job => ids.has(job.id) || (job.kind === "qa" && ids.has((job.payload as { sourceJobId: string }).sourceJobId))), id => s.jobQueue.get(id), { keepOtherEdits: true }) };
  const qaJobs = listed.items.filter((job) => job.kind === "qa");
  const jobs = {
    ...listed,
    items: await rt.attachQa({
      jobs: listed.items.filter((job) => job.kind !== "qa"),
      qaJobs,
      store: s.qa,
      maxReshoots: s.settings.getQa().maxReshoots,
      floor: s.settings.getQa().floor,
      autoReshoot: s.settings.getQa().autoReshoot,
    }),
  };
  const caps = await rt.readGenerateCaps({ settings: s.settings, secrets: s.secrets });
  const snap = await rt.buildSnapshot({
    settings: s.settings,
    secrets: s.secrets,
    storage: s.getStorage(),
    queue: s.jobQueue,
    extraVideoProvider: capabilities.extraVideoProvider,
  });
  const planner = parseRolePick(s.settings.getFilmRoles().planner)?.provider ?? defaultProviderFor("planner");
  const canPlan = Boolean((snap.secrets as Record<string, { last4: string | null } | undefined>)[planner]?.last4);
  const roleConnected = (role: "image" | "videoPreview" | "videoFinal" | "qaVision" | "speech" | "lipSync" | "sfx" | "music") => {
    const provider = parseRolePick(snap.modelRoles[role])?.provider ?? defaultProviderFor(role);
    return Boolean((snap.secrets as Record<string, { last4: string | null } | undefined>)[provider]?.last4);
  };
  const lastAssetId: Record<string, string> = {};
  for (const shot of shots) {
    if (!shot.latestGenerationId) continue;
    const gen = await s.repository.getGeneration(shot.latestGenerationId);
    const id = (gen?.params as { lastAssetId?: unknown } | undefined)?.lastAssetId;
    if (typeof id === "string" && id) lastAssetId[shot.id] = id;
  }
  const seq = await s.repository.getSequence(user.id, project.id);
  const sequenceMs: { byShot: Record<string, number>; totalMs: number } | null = seq ? { byShot: {}, totalMs: 0 } : null;
  for (const clip of seq?.clips ?? []) {
    const kept = Math.max(0, (clip.trimOutMs ?? clip.sourceDurationMs) - clip.trimInMs);
    sequenceMs!.totalMs += kept;
    if (clip.shotId) sequenceMs!.byShot[clip.shotId] = (sequenceMs!.byShot[clip.shotId] ?? 0) + kept;
  }
  // Following the model: speech is settled from the routed model's live schema (saved on the shot), else its playbook.
  const routed = shots.find(shot => shot.spec?.route?.model)?.spec?.route;
  const speechNow = modelSpeech(routed, parseRolePick(routed?.model ?? s.settings.getModelRoles().videoPreview ?? "")?.id);
  const sound = { ...rt.projectSound(project.world), talking: effectiveTalking(project.world.sound ?? DEFAULT_SOUND, speechNow) };
  const voice = await rt.voiceStatus({ ownerId: user.id, project, shots, queue: s.jobQueue });
  const effects = await rt.effectsStatus({ ownerId: user.id, project, shots, queue: s.jobQueue });
  const musicBed = await rt.musicStatus({ ownerId: user.id, project, shots, queue: s.jobQueue });
  const lipSync = await rt.lipSyncStatus({ ownerId: user.id, project, shots, queue: s.jobQueue });
  const planSound = { ...sound, inputs: rt.formatInputs(project.world), voiceLines: voice.lines, voicesMissing: voice.missing.length, voiceCharacters: voice.missing.reduce((sum, line) => sum + line.text.length, 0), voiceWords: voice.words, voiceDefaults: voice.defaults, makeMusic: project.world.sound?.makeMusic === true, musicDue: musicBed.due, musicSeconds: musicBed.seconds, canMusic: roleConnected("music"), voices: await rt.readSpeechVoices({ settings: s.settings, secrets: s.secrets }), canSpeak: roleConnected("speech"), canLipSync: roleConnected("lipSync"), lipSyncMissing: lipSync.missing.length, lipSyncSynced: lipSync.synced, effectsMissing: effects.missing.length, effectsSeconds: effects.seconds, canEffects: roleConnected("sfx"), talkingChoice: project.world.sound?.talking ?? "voice", modelSpeaks: speechNow === "native", endPictures: project.world.endPictures !== false, endPicturesDue: project.world.endPictures !== false && await rt.draftTakesLastFrame({ settings: s.settings, secrets: s.secrets, model: draftModelOf(shots) }) ? endPicturesDue(shots, { framesOnly: await rt.framesOnlyShots({ settings: s.settings, secrets: s.secrets }, shots, project.world), lastFrames: lastAssetId }).map((shot) => shot.id) : [] };
  return { project, projects, shots, routing, recipes, sound: planSound, jobs: await Promise.all(jobs.items.map(async job => { const sha = (job.result as { artifactSha256?: string } | null)?.artifactSha256; return { ...job, approved: !!sha && await s.qa.takeApproved(job.id, sha) }; })), modelRoles: snap.modelRoles, caps, sequenceMs, canPlan, canImage: roleConnected("image"), canRender: roleConnected("videoPreview"), canHd: roleConnected("videoFinal"), canScore: roleConnected("qaVision"), budget: { ...snap.budget, projectCallsUsed: await s.ledger.openCount({ projectId: project.id, kind: "call" }) }, spent: await rt.usageForJobs({ ownerId: user.id, usage: s.usage, jobIds: listed.items.map(job => job.id) }), lastAssetId, film: { gate: project.world.approveFilm === true, approved: project.world.filmApproved === filmKey(shots) } };
}

const PLANNER_STARTS = new Set(["plan", "story-help", "variants", "render", "reshoot", "resume", "stitch", "hd", "make-picture", "make-angle", "make-picture-models", "make-preview", "missing-pictures", "delete-project", "clear-script", "cast-pictures", "end-picture", "voices", "lip-sync", "music", "effects"]);

type PlannerBody = Parameters<typeof runPlannerStep>[0];

/** Anything that spends starts only when nothing in this short is queued or running, so a double click or a second tab cannot start a second set. */
export async function runPlannerAction(body: PlannerBody) {
  const rt = await runtime();
  const s = await getServices();
  // Every tool's projects come through here, so a deployment without the Planner still serves those and refuses the rest.
  const refusal = plannerActionRefusal(s.deployment, body.action);
  if (refusal) throw refusal;
  if (typeof body.action !== "string" || !PLANNER_STARTS.has(body.action)) return runPlannerStep(body);
  const user = await identity.currentUser();
  const projectId = body.projectId ?? (await s.prefs.get(user.id, "activeProjectId")) ?? undefined;
  if (!projectId) return runPlannerStep(body);
  return rt.withToolWork(s.jobQueue, user.id, "planner", () => runPlannerStep({ ...body, projectId }), projectId);
}

async function runPlannerStep(body: {
  action?: string;
  /** Render only: which shots to cover. Without it, render starts the whole short as before. */
  scope?: unknown;
  confirmRerender?: boolean;
  joinAfter?: boolean;
  shotIds?: unknown;
  projectId?: string;
  short?: string;
  replanIndices?: number[];
  /** A different brief on a project that has a plan: replace that plan here, or start a new project carrying the world. */
  briefChoice?: "replace" | "new";
  storyHelp?: boolean;
  references?: import("@riff/core").ReferenceUse[];
  /** Plan: brought pictures for its shots to start from, where its format starts from a picture. */
  starts?: import("@riff/core").ReferenceUse[];
  format?: string | null;
  genre?: string | null;
  /** use-clip: the take to use. */
  jobId?: string;
  aspectRatio?: unknown;
  replace?: boolean;
  retry?: boolean;
  generateAudio?: boolean;
  groupId?: string;
  name?: string;
  recipeId?: string;
  shotId?: string;
  patch?: {
    spec?: Partial<import("@riff/core").ShotSpec>;
    prompt?: string;
    durationSec?: number;
    cameraPresetId?: string | null;
    mood?: string;
    lighting?: string;
    framing?: string;
    cut?: "continue" | "hard";
    title?: string;
    stylePresetId?: string | null;
    startFrom?: "blank" | "previous" | "image";
    startImageAssetId?: string | null;
    references?: import("@riff/core").ReferenceUse[];
  };
  atIndex?: number;
  toIndex?: number;
  assetId?: string | null;
  confirmHardCut?: boolean;
  defaults?: { references?: unknown; stylePresetId?: string | null; apply?: boolean };
}) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const groupId = typeof body.groupId === "string" ? body.groupId : "";
  const action = body.action;
  if (action === "select-project") return rt.selectPlannerProject({ ownerId: user.id, projectId: body.projectId ?? "", repository: s.repository, prefs: s.prefs });
  const projectId = body.projectId ?? (await s.prefs.get(user.id, "activeProjectId")) ?? undefined;
  if (action === "plan" || action === "story-help") {
    const current = await rt.findPlannerProject(s.repository, user.id, projectId);
    // A different brief never silently forks or overwrites: with shots on the project, the person picks once.
    const differs = !body.replanIndices?.length && Boolean(current && (current.world.logline ?? "") !== (body.short?.trim() ?? ""));
    const hasPlan = differs && current ? (await s.repository.listShots(current.id, { limit: 1 })).items.length > 0 : false;
    if (hasPlan && body.briefChoice !== "replace" && body.briefChoice !== "new") throw new RiffError("conflict", "This project already has a plan.", "Replace it, or start a new project with the same cast and look.");
    // Replace keeps the project's cast, look, sound, scenes and aspect, and drops the shots and the old brief.
    if (hasPlan && body.briefChoice === "replace") await rt.resetPlannerShots({ ownerId: user.id, projectId: current!.id, repository: s.repository, scriptOnly: true });
    const job = await rt.enqueuePlanJob({
      ownerId: user.id,
      projectId,
      body: {
        projectId,
        newProject: hasPlan && body.briefChoice === "new",
        replanIndices: body.replanIndices,
        short: body.short,
        references: body.references,
        starts: body.starts,
        storyHelp: action === "story-help" || body.storyHelp === true,
        format: body.format,
        genre: body.genre,
        aspectRatio: body.aspectRatio,
        replace: body.replace,
        retry: body.retry,
        groupId,
      },
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      hash: rt.nodeSha256,
    });
    await s.prefs.set(user.id, "activeProjectId", job.payload.projectId);
    return job;
  }
  if (action === "variants") {
    return rt.enqueueVariantSet({
      ownerId: user.id,
      projectId,
      short: typeof body.short === "string" ? body.short : "",
      references: body.references,
      format: typeof body.format === "string" ? body.format : "",
      aspectRatio: body.aspectRatio,
      groupId,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      hash: rt.nodeSha256,
    });
  }
  if (action === "render" && body.scope !== undefined) {
    const scope = rt.parseRenderScope(body.scope);
    if (!scope) throw invalidInput("Choose what to render.", "Pick a shot, a shot and what follows, or the whole short.");
    return rt.enqueueRenderScope({ storage: s.getStorage(), dataDir: s.dataDir, log: s.log, ledger: s.ledger,
      ownerId: user.id,
      projectId,
      groupId,
      scope,
      confirmRerender: body.confirmRerender === true,
      generateAudio: body.generateAudio,
      joinAfter: body.joinAfter,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates, voices: s.voices,
      hash: rt.nodeSha256,
    });
  }
  if (action === "render") {
    return rt.enqueueShotOne({ storage: s.getStorage(), dataDir: s.dataDir, log: s.log, ledger: s.ledger,
      ownerId: user.id,
      projectId,
      groupId,
      generateAudio: body.generateAudio,
      joinAfter: body.joinAfter,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates, voices: s.voices,
      hash: rt.nodeSha256,
    });
  }
  if (action === "reshoot") {
    return rt.enqueueReshootShot({ storage: s.getStorage(), dataDir: s.dataDir, log: s.log,
      onVerdict: (v) => noteVerdict(v.jobId, v.verdict, v.note),
      ownerId: user.id,
      projectId,
      groupId,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      generateAudio: body.generateAudio,
      joinAfter: body.joinAfter,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: rt.nodeSha256,
    });
  }
  if (action === "resume") {
    return rt.enqueueResumeShot({ storage: s.getStorage(), dataDir: s.dataDir,
      ownerId: user.id,
      projectId,
      groupId,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: rt.nodeSha256,
      log: s.log,
    });
  }
  if (action === "stitch") {
    // Joining the cut accepts its takes: each one-speaker shot in it gives that person their voice, if they have none.
    await keepVoicesOf(projectId, Array.isArray(body.shotIds) ? (body.shotIds as unknown[]).filter((id): id is string => typeof id === "string") : undefined);
    return rt.enqueueStitchJob({
      ownerId: user.id,
      projectId,
      groupId,
      replace: body.replace === true,
      ...(Array.isArray(body.shotIds) ? { shotIds: (body.shotIds as unknown[]).filter((id): id is string => typeof id === "string") } : {}),
      queue: s.jobQueue,
      repository: s.repository,
      hash: rt.nodeSha256,
    });
  }
  if (action === "hd") {
    return rt.enqueuePlannerHd({ storage: s.getStorage(), dataDir: s.dataDir,
      ownerId: user.id,
      projectId,
      groupId,
      generateAudio: body.generateAudio,
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: rt.nodeSha256,
    });
  }
  if (action === "save-recipe") {
    return rt.saveRecipe({
      ownerId: user.id,
      projectId,
      name: typeof body.name === "string" ? body.name : "",
      repository: s.repository,
      recipes: s.recipes,
    });
  }
  if (action === "load-recipe") {
    return rt.loadRecipe({
      ownerId: user.id,
      projectId,
      recipeId: typeof body.recipeId === "string" ? body.recipeId : "",
      replace: body.replace === true,
      repository: s.repository,
      recipes: s.recipes,
    });
  }
  if (action === "delete-recipe") {
    const row = await s.recipes.get(typeof body.recipeId === "string" ? body.recipeId : "");
    if (!row || row.ownerId !== user.id) return { ok: true };
    await s.recipes.delete(row.id);
    return { ok: true };
  }
  if (action === "set-aspect") {
    return rt.setProjectAspect({ ownerId: user.id, projectId, aspectRatio: (body as { aspectRatio?: unknown }).aspectRatio, repository: s.repository });
  }
  if (action === "patch-shot") {
    return rt.patchPlannerShot({
      ownerId: user.id,
      projectId,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      patch: rt.checkShotPatch((body.patch ?? {}) as Record<string, unknown>),
      repository: s.repository,
    });
  }
  const shotId = typeof body.shotId === "string" ? body.shotId : "";
  if (action === "add-shot") return rt.addPlannerShot({ ownerId: user.id, projectId, atIndex: body.atIndex, prompt: body.patch?.prompt, repository: s.repository });
  if (action === "create-project") {
    const project = await rt.createEmptyPlannerProject({ ownerId: user.id, repository: s.repository, reuseEmpty: (body as { reuseEmpty?: unknown }).reuseEmpty === true,
      hasWork: async (id) => (await s.jobQueue.list({ ownerId: user.id }, { limit: 200 })).items.some((job) => { const p = job.payload as { projectId?: unknown; take?: { projectId?: unknown } } | null; return p?.projectId === id || p?.take?.projectId === id; }) });
    await s.prefs.set(user.id, "activeProjectId", project.id);
    return project;
  }
  if (action === "rename-project" && projectId) return rt.renamePlannerProject({ ownerId: user.id, projectId, title: (body as { title?: unknown }).title, repository: s.repository });
  if (action === "duplicate-project" && projectId) {
    const project = await rt.duplicatePlannerProject({ ownerId: user.id, projectId, repository: s.repository });
    await s.prefs.set(user.id, "activeProjectId", project.id); return project;
  }
  if (action === "duplicate-shot") return rt.duplicatePlannerShot({ ownerId: user.id, shotId, repository: s.repository });
  if (action === "remove-shot") { await rt.removePlannerShot({ ownerId: user.id, shotId, repository: s.repository }); return { ok: true }; }
  if (action === "move-shot") return { items: await rt.movePlannerShot({ ownerId: user.id, shotId, toIndex: Number(body.toIndex), repository: s.repository }) };
  const pictureOpts = { ownerId: user.id, groupId, queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: rt.nodeSha256 };
  if (action === "make-picture") return rt.enqueueShotPicture({ ...pictureOpts, shotId });
  if (action === "make-angle") return rt.enqueueShotAngle({ ...pictureOpts, shotId, angle: (body as { angle?: unknown }).angle });
  if (action === "make-picture-models") return { items: await rt.enqueueShotPictureModels({ ...pictureOpts, shotId }) };
  if (action === "make-preview") return rt.enqueueShotPreview({ ...pictureOpts, shotId });
  const pictureScope = action === "missing-pictures" && body.scope !== undefined ? rt.parseRenderScope(body.scope) : null;
  if (action === "missing-pictures" && body.scope !== undefined && pictureScope?.kind !== "all" && pictureScope?.kind !== "shots") throw invalidInput("Choose the shots to make pictures for.", "Pick them on the Board, or make them for the whole short.");
  if (action === "missing-pictures") return { items: await rt.enqueueMissingPictures({ ...pictureOpts, projectId, ...(pictureScope?.kind === "shots" ? { shotIds: pictureScope.shotIds } : {}), endsTakeLastFrame: await rt.draftTakesLastFrame({ settings: s.settings, secrets: s.secrets, model: projectId ? draftModelOf(await allShots(s.repository, projectId)) : null }) }) };
  if (action === "end-picture") return rt.enqueueEndPicture({ ...pictureOpts, shotId });
  if (action === "set-end-pictures") return rt.setEndPictures({ ownerId: user.id, projectId, on: (body as { on?: unknown }).on, repository: s.repository });
  if (action === "set-film-models") return rt.setFilmModels({ ownerId: user.id, projectId, models: (body as { models?: unknown }).models, everyShot: (body as { everyShot?: unknown }).everyShot === true, settings: s.settings, repository: s.repository });
  if (action === "cast-pictures") return { items: await rt.enqueueCastSheets({ ...pictureOpts, projectId, castIds: Array.isArray((body as { castIds?: unknown }).castIds) ? ((body as { castIds: unknown[] }).castIds).filter((id): id is string => typeof id === "string") : undefined }) };
  if (action === "approve-film") return rt.approvePlannerFilm({ ownerId: user.id, projectId, repository: s.repository });
  if (action === "set-approve-film") return rt.setApproveFilm({ ownerId: user.id, projectId, on: (body as { on?: unknown }).on, repository: s.repository });
  if (action === "set-multi-shot") return rt.setMultiShotClips({ ownerId: user.id, projectId, on: (body as { on?: unknown }).on, repository: s.repository });
  if (action === "set-effects") return rt.setPlannerEffects({ ownerId: user.id, projectId, on: (body as { on?: unknown }).on, repository: s.repository });
  if (action === "set-sound") return rt.setPlannerSound({ ownerId: user.id, projectId, sound: (body as { sound?: unknown }).sound, repository: s.repository });
  if (action === "set-plan-options") return rt.setPlanOptions({ ownerId: user.id, projectId, format: (body as { format?: unknown }).format ?? null, genre: (body as { genre?: unknown }).genre ?? null, repository: s.repository });
  if (action === "music") {
    const project = await rt.findPlannerProject(s.repository, user.id, projectId);
    if (!project) throw invalidInput("Plan the shots first.", "");
    return { items: [await rt.enqueuePlannerMusic({ ownerId: user.id, project, groupId, consent: true, queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: rt.nodeSha256 })] };
  }
  if (action === "effects") {
    const project = await rt.findPlannerProject(s.repository, user.id, projectId);
    if (!project) throw invalidInput("Plan the shots first.", "");
    return { items: await rt.enqueuePlannerEffects({ ownerId: user.id, project, groupId, consent: true, queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: rt.nodeSha256 }) };
  }
  if (action === "voices" || action === "lip-sync") {
    const project = await rt.findPlannerProject(s.repository, user.id, projectId);
    if (!project) throw invalidInput("Plan the shots first.", "");
    const soundOpts = { ownerId: user.id, project, groupId, consent: (body as { consent?: unknown }).consent === true, queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: rt.nodeSha256, voices: s.voices };
    return { items: action === "voices" ? await rt.enqueuePlannerVoices(soundOpts) : await rt.enqueuePlannerLipSync(soundOpts) };
  }
  if (action === "keep-join") return rt.keepPlannerJoin({ ownerId: user.id, shotId, repository: s.repository });
  if (action === "use-clip") return rt.useShotClip({ ownerId: user.id, shotId: shotId ?? "", jobId: typeof body.jobId === "string" ? body.jobId : "", queue: s.jobQueue, repository: s.repository });
  if (action === "use-picture") return rt.useShotPicture({ ownerId: user.id, shotId, assetId: typeof body.assetId === "string" ? body.assetId : null, confirmHardCut: body.confirmHardCut === true, repository: s.repository });
  if (action === "set-defaults") return rt.setPlannerDefaults({ ownerId: user.id, projectId, references: body.defaults?.references ?? [], stylePresetId: body.defaults?.stylePresetId ?? null, apply: body.defaults?.apply === true, repository: s.repository });
  if (action === "stop-all") {
    return { stopped: await rt.stopPlannerWork({ ownerId: user.id, projectId, queue: s.jobQueue, repository: s.repository }) };
  }
  if (action === "delete-project") {
    // Removes the plan, its shots and its edit history. Pictures and clips stay in Library.
    // There is always a project afterwards: the latest one left, or a new empty one when this was the last.
    const project = await rt.findPlannerProject(s.repository, user.id, projectId);
    if (project) {
      await s.repository.deleteProject(project.id);
      await s.ledger.clearProject(project.id);
    }
    const next = (await rt.listPlannerProjects(s.repository, user.id))[0] ?? await rt.createEmptyPlannerProject({ ownerId: user.id, repository: s.repository });
    const active = (await s.prefs.get(user.id, "activeProjectId"));
    if (!active || active === project?.id || active === projectId) await s.prefs.set(user.id, "activeProjectId", next.id);
    return { ok: true, nextId: next.id };
  }
  if (action === "reset" || action === "clear-script") {
    await rt.resetPlannerShots({ ownerId: user.id, projectId, repository: s.repository, ledger: s.ledger, scriptOnly: action === "clear-script" });
    return { ok: true };
  }
  throw invalidInput("That action is not valid.", "Reload the page.");
}

export async function readEditorView(projectId?: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const view = await rt.readEditor({
    ownerId: user.id,
    projectId: projectId ?? (await s.prefs.get(user.id, "activeProjectId")) ?? undefined,
    repository: s.repository,
    queue: s.jobQueue,
    settings: s.settings,
    secrets: s.secrets,
    qa: s.qa,
  });
  return { ...view, projects: await rt.listPlannerProjects(s.repository, user.id) };
}

export async function runEditorAction(body: {
  action?: string;
  clipId?: string;
  /** add-clip only: the clip the new one goes right after. */
  afterClipId?: string;
  /** Save as a picture: its file type and size (`parsePictureOptions`). */
  picture?: unknown;
  expectedRevision?: number;
  /** Export only: finishing steps, `{ mode, steps? }`. */
  finish?: unknown;
  edit?: import("@riff/core").SequenceEdit;
  projectId?: string;
  groupId?: string;
  shotId?: string;
  toIndex?: number;
  name?: string;
  generateAudio?: boolean;
  replace?: boolean;
  patch?: Record<string, unknown>;
  markup?: unknown;
  startImageAssetId?: string | null;
  note?: string;
  generationId?: string;
  jobId?: string;
  assetId?: string;
}) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const groupId = typeof body.groupId === "string" ? body.groupId : "";
  const action = body.action;
  const projectId = body.projectId ?? (await s.prefs.get(user.id, "activeProjectId")) ?? undefined;
  if (action === "select-project") return rt.selectPlannerProject({ ownerId: user.id, projectId: body.projectId ?? "", repository: s.repository, prefs: s.prefs });
  if (action === "sequence-edit") {
    return rt.editEditorSequence({ ownerId: user.id, projectId: projectId ?? "", expectedRevision: body.expectedRevision ?? -1, edit: body.edit!, repository: s.repository });
  }
  if (action === "reorder") {
    const sequence = await rt.ensureEditorSequence({ ownerId: user.id, projectId: projectId ?? "", repository: s.repository });
    const clip = sequence.clips.find(clip => clip.id === (body.clipId ?? body.shotId) || clip.shotId === body.shotId);
    return rt.editEditorSequence({ ownerId: user.id, projectId: projectId ?? "", expectedRevision: body.expectedRevision ?? sequence.revision, edit: { action: "move", clipId: clip?.id ?? "", toIndex: body.toIndex ?? -1 }, repository: s.repository });
  }
  if (action === "patch-shot") {
    return rt.patchEditorShot({
      ownerId: user.id,
      projectId,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      patch: (body.patch ?? {}) as Parameters<typeof rt.patchEditorShot>[0]["patch"],
      repository: s.repository,
    });
  }
  if (action === "reshoot") {
    return rt.enqueueEditorReshoot({
      ownerId: user.id,
      projectId,
      groupId,
      clipId: body.clipId,
      expectedRevision: body.expectedRevision,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      generateAudio: body.generateAudio,
      startImageAssetId: typeof body.startImageAssetId === "string" ? body.startImageAssetId : null,
      note: typeof body.note === "string" ? body.note : undefined,
      onVerdict: (v) => noteVerdict(v.jobId, v.verdict, v.note),
      queue: s.jobQueue,
      settings: s.settings,
      secrets: s.secrets,
      repository: s.repository,
      gates: s.gates,
      hash: rt.nodeSha256,
    });
  }
  if (action === "export") {
    return rt.enqueueEditorExport({
      ownerId: user.id,
      projectId,
      groupId,
      replace: body.replace === true,
      expectedRevision: body.expectedRevision,
      finish: body.finish,
      queue: s.jobQueue,
      repository: s.repository,
      hash: rt.nodeSha256,
    });
  }
  if (action === "save-clip") {
    return rt.enqueueEditorSaveClip({
      ownerId: user.id,
      projectId,
      groupId,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      name: typeof body.name === "string" ? body.name : "",
      clipId: body.clipId,
      expectedRevision: body.expectedRevision,
      queue: s.jobQueue,
      repository: s.repository,
    });
  }
  if (action === "save-picture") {
    // A photo on the timeline, as the preview shows it, saved as a picture in Assets. Made here; nothing is spent.
    return rt.saveEditorPicture({ ownerId: user.id, projectId, clipId: typeof body.clipId === "string" ? body.clipId : "", options: rt.parsePictureOptions(body.picture), repository: s.repository, storage: s.getStorage() });
  }
  if (action === "save-markup") {
    return rt.saveEditorMarkup({
      ownerId: user.id,
      projectId,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      markup: body.markup,
      clipId: body.clipId,
      expectedRevision: body.expectedRevision,
      repository: s.repository,
    });
  }
  if (action === "pick-take" && body.clipId) {
    const take = await rt.ownedSequenceTake(s.repository, user.id, body.generationId ?? "");
    return rt.editEditorSequence({ ownerId: user.id, projectId: projectId ?? "", expectedRevision: body.expectedRevision ?? -1,
      edit: { action: "replace", clipId: body.clipId, generationId: take.generation.id, assetId: take.asset.id, sourceDurationMs: Math.round(take.asset.durationSec! * 1000) }, repository: s.repository });
  }
  if (action === "pick-take") {
    return rt.pickEditorTake({
      ownerId: user.id,
      projectId,
      shotId: typeof body.shotId === "string" ? body.shotId : "",
      generationId: typeof body.generationId === "string" ? body.generationId : "",
      repository: s.repository,
    });
  }
  if (action === "edit-start") {
    const job = await rt.enqueueEditJob({ ownerId: user.id, body: (body.edit ?? {}) as Record<string, unknown>, groupId: typeof body.groupId === "string" ? body.groupId : "editor-edit", queue: s.jobQueue, repository: s.repository, settings: s.settings, secrets: s.secrets, hash: rt.nodeSha256 });
    return { id: job.id, status: job.status };
  }
  if (action === "add-clip") {
    return rt.addEditorClip({
      ownerId: user.id,
      projectId,
      jobId: typeof body.jobId === "string" ? body.jobId : undefined,
      name: typeof body.name === "string" ? body.name : undefined,
      assetId: typeof body.assetId === "string" ? body.assetId : undefined,
      afterClipId: typeof body.afterClipId === "string" ? body.afterClipId : undefined,
      repository: s.repository,
      queue: s.jobQueue,
    });
  }
  throw invalidInput("That action is not valid.", "Reload the page.");
}

export async function enqueueRecast(body: import("@riff/local/runtime").EnqueueRecastBody) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const job = await rt.withToolWork(s.jobQueue, user.id, "recast", () => rt.enqueueRecastJob({
    settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir,
    ownerId: user.id,
    body,
    queue: s.jobQueue,
    hash: rt.nodeSha256,
    gates: s.gates,
    qa: s.qa,
  }));
  rt.notifySpent();
  return job;
}

/** Who becomes whom for a Recast that has not started: nothing is queued and nothing is paid for. */
export async function previewRecastPairing(body: { sourceAssetId?: unknown; references?: unknown; mode?: unknown; replaceRole?: unknown; motionGuide?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  if (typeof body.sourceAssetId !== "string" || !body.sourceAssetId || !Array.isArray(body.references)) throw invalidInput("Add a source clip and your cast first.", "");
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  return rt.previewRecastPairing({
    ownerId: user.id, sourceAssetId: body.sourceAssetId, references: body.references as import("@riff/core").ReferenceUse[], repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir,
    take: { roles: s.settings.getModelRoles(), getKey: kind => s.secrets.getText(kind), recastModel: s.settings.getRecast().videoModel, mode: text(body.mode) as import("@riff/core").RecastMode | undefined, replaceRole: (text(body.replaceRole) ?? null) as import("@riff/core").RecastReplaceRole, motionGuide: text(body.motionGuide) as import("@riff/core").RecastMotionGuide | undefined },
  });
}

/** Tailor a Recast direction that is longer than its room: one paid text call; nothing changes until the person accepts it. */
export async function enqueueRecastTailor(body: { prompt?: unknown; sourceAssetId?: unknown; references?: unknown; mode?: unknown; replaceRole?: unknown; motionGuide?: unknown; groupId?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  if (typeof body.sourceAssetId !== "string" || !body.sourceAssetId || !Array.isArray(body.references)) throw invalidInput("Add a source clip and your cast first.", "");
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  const project = await rt.ensurePlannerProject({ ownerId: user.id, repository: s.repository, projectId: (await s.prefs.get(user.id, "activeProjectId")) ?? undefined });
  return rt.enqueueRecastTailor({
    ownerId: user.id, projectId: project.id, groupId: text(body.groupId) ?? "group_tailor", prompt: typeof body.prompt === "string" ? body.prompt : "",
    sourceAssetId: body.sourceAssetId, references: body.references as import("@riff/core").ReferenceUse[],
    take: { roles: s.settings.getModelRoles(), getKey: kind => s.secrets.getText(kind), recastModel: s.settings.getRecast().videoModel, mode: text(body.mode) as import("@riff/core").RecastMode | undefined, replaceRole: (text(body.replaceRole) ?? null) as import("@riff/core").RecastReplaceRole, motionGuide: text(body.motionGuide) as import("@riff/core").RecastMotionGuide | undefined },
    queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, storage: s.getStorage(), dataDir: s.dataDir, hash: rt.nodeSha256,
  });
}

export async function listRecastJobs(groupId: string, limit = 20) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const page = await s.jobQueue.list({ ownerId: user.id, kind: ["recast"], groupId }, { limit });
  const qaPage = await s.jobQueue.list({ ownerId: user.id, kind: ["qa"], groupId }, { limit: 50 });
  const items = await rt.attachQa({
    jobs: page.items,
    qaJobs: qaPage.items,
    store: s.qa,
    maxReshoots: s.settings.getQa().maxReshoots,
    floor: s.settings.getQa().floor,
    autoReshoot: s.settings.getQa().autoReshoot,
  });
  // What this Recast session has cost, scoring included, so the studio can say it beside the price of the next run.
  const spent = await rt.usageForJobs({ ownerId: user.id, usage: s.usage, jobIds: [...page.items, ...qaPage.items].map(job => job.id) });
  return { ...page, spent, items: (await rt.withKeptFiles(items, s.repository)).map(job => withListedPiecePlan(job)) };
}

export async function saveRecastSource(file: { type: string; size: number; stream: () => AsyncIterable<Uint8Array> }) {
  await assertUploadRoom(file.size);
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const saved = await rt.saveSourceClip({
    ownerId: user.id,
    file,
    repository: s.repository,
    storage: s.getStorage(),
  });
  return { ...saved, ...recastSourceGuide(saved.durationSec) };
}

/**
 * Whether one of this person's saved clips has a soundtrack, for a Recast source chosen from Editor or Assets, and the
 * motion guide suggested for it, read the same way as for an uploaded source.
 */
export async function readRecastSourceFacts(assetId: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const facts = await rt.sourceClipFacts({ ownerId: user.id, assetId, repository: s.repository, storage: s.getStorage() });
  return { ...facts, ...recastSourceGuide(facts.durationSec ?? 0) };
}

/** The motion guide Recast suggests for a source clip, wherever the clip came from. */
function recastSourceGuide(durationSec: number) {
  return suggestMotionGuide({ faceCount: null, durationSec });
}


/** Cut a Recast source to the chosen range as a new clip; the job's result names the new asset. */
export async function enqueueSourceTrim(body: { assetId?: unknown; name?: unknown; trimInMs?: unknown; trimOutMs?: unknown; groupId?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.enqueueAssetTrim({
    ownerId: user.id,
    groupId: typeof body.groupId === "string" && body.groupId ? body.groupId : `trim_${Date.now()}`,
    assetId: typeof body.assetId === "string" ? body.assetId : "",
    name: typeof body.name === "string" ? body.name : "",
    trimInMs: typeof body.trimInMs === "number" ? body.trimInMs : Number.NaN,
    trimOutMs: typeof body.trimOutMs === "number" ? body.trimOutMs : Number.NaN,
    queue: s.jobQueue,
    repository: s.repository,
    // Recast's own trim keeps to the lengths its model takes.
    limits: await rt.recastSourceLimits({ settings: s.settings, secrets: s.secrets }),
  });
}

export async function readFaceRecovery(job: import("@riff/core").Job) {
  const rt = await runtime();
  const s = await ownServices();
  const checkpoint = job.checkpoint as { faceModel?: string; faceProvider?: string; faceNote?: string } | null;
  const recovery = await rt.faceRecoveryForJob({ job, roles: s.settings.getModelRoles(), roster: s.settings.getModelRoster(), getKey: kind => s.secrets.getText(kind), repository: s.repository, storage: s.getStorage() });
  return { recovery, routedModel: checkpoint?.faceModel, faceNote: checkpoint?.faceNote };
}

/** A Recast take's words, pictures and checks for each piece, and who became whom. Null for any other job. */
export async function readRecastSent(job: import("@riff/core").Job) {
  if (job.kind !== "recast") return { sent: null };
  return { sent: recastSent(job.checkpoint) };
}

export async function listExtensions() {
  const rt = await runtime();
  const s = await getServices();
  const { items, warnings } = rt.loadExtensions(s.dataDir);
  return { items: items.map(({ server: _server, ...row }) => row), warnings };
}

export async function runExtension(body: { extensionId?: unknown; input?: unknown; durationSec?: unknown; maxUsd?: unknown; confirmUnpriced?: unknown; idempotencyKey?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.enqueueExtensionJob({
    ownerId: user.id,
    dataDir: s.dataDir,
    repository: s.repository,
    extensionId: typeof body.extensionId === "string" ? body.extensionId : "",
    input: body.input && typeof body.input === "object" && !Array.isArray(body.input) ? (body.input as Record<string, unknown>) : {},
    ...(typeof body.durationSec === "number" ? { durationSec: body.durationSec } : {}),
    ...(typeof body.maxUsd === "number" ? { maxUsd: body.maxUsd } : {}),
    ...(body.confirmUnpriced === true ? { confirmUnpriced: true } : {}),
    ...(typeof body.idempotencyKey === "string" ? { idempotencyKey: body.idempotencyKey } : {}),
    queue: s.jobQueue,
    hash: rt.nodeSha256,
  });
}

/** The question a running extension is waiting on, or null. Only the job's owner can see it. */
export async function readExtensionQuestion(jobId: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const job = await s.jobQueue.get(jobId);
  if (!job || job.ownerId !== user.id || job.kind !== "extension") return null;
  return rt.pendingQuestion(jobId);
}

export async function answerExtensionQuestion(jobId: string, body: { action?: unknown; content?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const job = await s.jobQueue.get(jobId);
  if (!job || job.ownerId !== user.id || job.kind !== "extension") throw invalidInput("That job was not found.", "Reload the page.");
  const action = body.action === "accept" || body.action === "cancel" ? body.action : "decline";
  const content = body.content && typeof body.content === "object" && !Array.isArray(body.content) ? (body.content as Record<string, unknown>) : undefined;
  return rt.answerQuestion(jobId, { action, ...(content ? { content } : {}) });
}

/** What the browser needs to show a provider an extension added: its id, label and the models it offers per role. */
export async function readProviderCatalog() {
  const rt = await runtime();
  await getServices();
  return { providers: rt.providerDescriptors().map((row) => ({ id: row.id, label: row.label, builtIn: row.builtIn, presets: row.builtIn ? [] : rt.providerPresets().filter((p) => p.provider === row.id) })) };
}

/**
 * The extensions that ship with Riff are put in the extensions folder at start. This runs the same step again before the
 * lists are read, so a server that was already running when the app was updated (a dev server reloading its code) shows them too.
 * It never overwrites a folder; missing defaults are restored.
 */
async function ensureBundledExtensions() {
  const rt = await runtime();
  const s = await getServices();
  const written = rt.installBundledExtensions(s.dataDir);
  if (written.length) rt.syncProviderExtensions({ dataDir: s.dataDir, enabled: s.settings.getEnabledProviderExtensions(), store: s.extensionStore });
  return { rt, s };
}

/** Provider extensions installed in the data folder (Replicate and Fal among them), with what each asks for and whether it is on. */
export async function listProviderExtensions() {
  const { rt, s } = await ensureBundledExtensions();
  const enabled = s.settings.getEnabledProviderExtensions();
  const { items, warnings } = rt.discoverProviderExtensions(s.dataDir);
  return {
    items: await Promise.all(items.map(async ({ manifest, bundled }) => ({ id: manifest.id, name: manifest.name, version: manifest.version, net: manifest.permissions.net, models: bundled ? rt.providerPresets().filter((p) => p.provider === manifest.id).length : manifest.contributes.local ? manifest.contributes.local.models.length : manifest.contributes.presets.length, enabled: enabled === null ? bundled : enabled.includes(manifest.id), bundled, storedBytes: (await s.extensionStore.usage(manifest.id)).bytes, local: manifest.contributes.local ?? null }))),
    warnings,
    removedBundled: s.settings.getRemovedBundledExtensions(),
  };
}

export async function setProviderExtension(id: string, on: boolean) {
  const rt = await runtime();
  const s = await getServices();
  const { items } = rt.discoverProviderExtensions(s.dataDir);
  if (!items.some((row) => row.manifest.id === id)) throw invalidInput("That provider extension was not found.", "Install it under extensions in your data folder.");
  const next = new Set(s.settings.getEnabledProviderExtensions() ?? items.filter((row) => row.bundled).map((row) => row.manifest.id));
  if (on) next.add(id); else next.delete(id);
  s.settings.set("enabledProviderExtensions", [...next]);
  const { warnings } = rt.syncProviderExtensions({ dataDir: s.dataDir, enabled: [...next], store: s.extensionStore });
  return { warnings };
}

/** The models a person's own model server lists, so they can pick from them instead of typing names. The saved key is used when none is typed. */
export async function findLocalModels(body: { address?: unknown; key?: unknown; id?: unknown }) {
  const s = await getServices();
  const typed = typeof body.key === "string" ? body.key.trim() : "";
  const saved = typeof body.id === "string" && body.id ? s.secrets.getText(body.id) : null;
  return { models: await listLocalServerModels(typeof body.address === "string" ? body.address : "", typed || saved) };
}

/**
 * Add or change a local-models provider: write its extension, save its key (or a stand-in when the server needs none, so it
 * counts as connected), and turn it on. Nothing else is needed for its models to show in Settings, Models.
 */
export async function saveLocalModelsExtension(body: { id?: unknown; name?: unknown; address?: unknown; models?: unknown; key?: unknown }) {
  const rt = await runtime();
  const s = await getServices();
  const { id, created, manifest } = rt.saveLocalModels(s.dataDir, body);
  const { items } = rt.discoverProviderExtensions(s.dataDir);
  const enabled = new Set(s.settings.getEnabledProviderExtensions() ?? items.filter((row) => row.bundled).map((row) => row.manifest.id));
  enabled.add(id);
  s.settings.set("enabledProviderExtensions", [...enabled]);
  const { warnings } = rt.syncProviderExtensions({ dataDir: s.dataDir, enabled: [...enabled], store: s.extensionStore });
  // The key is saved after the provider is registered: an extension's key has a slot of its own, found by its provider id.
  const typed = typeof body.key === "string" ? body.key.trim() : "";
  if (typed) s.secrets.set(id, Buffer.from(typed, "utf8"));
  else if (!s.secrets.getText(id)) s.secrets.set(id, Buffer.from(LOCAL_NO_KEY, "utf8"));
  return { id, created, name: manifest.name, models: manifest.contributes.local?.models.length ?? 0, warnings };
}

/** Start the server a person pasted, read the tools it offers, and stop it. No tool is run. */
export async function findToolsOnServer(body: { entry?: unknown }) {
  const rt = await runtime();
  await getServices();
  const servers = rt.parseServerEntry(typeof body.entry === "string" ? body.entry : "");
  const out = [];
  for (const { name, server } of servers.slice(0, 3)) out.push({ name, server, tools: await rt.probeServerTools(server) });
  return { servers: out };
}

/** Add the tools a person ticked to extensions.json. */
export async function addTools(body: { server?: unknown; tools?: unknown }) {
  const rt = await runtime();
  const s = await getServices();
  const server = body.server as { command?: unknown; args?: unknown; env?: unknown } | null;
  if (!server || typeof server.command !== "string") throw invalidInput("The server has no command.", "Find its tools again.");
  const env: Record<string, string> = {};
  if (server.env && typeof server.env === "object") for (const [k, v] of Object.entries(server.env as Record<string, unknown>)) if (typeof v === "string") env[k] = v;
  return rt.addToolExtensions(s.dataDir, { command: server.command, args: Array.isArray(server.args) ? server.args.filter((a): a is string => typeof a === "string") : [], ...(Object.keys(env).length ? { env } : {}) }, Array.isArray(body.tools) ? (body.tools as Array<Record<string, unknown>>) : []);
}

export async function removeTool(id: string) {
  const rt = await runtime();
  const s = await getServices();
  if (!rt.removeToolExtension(s.dataDir, id)) throw invalidInput("That tool was not found.", "Reload the page.");
  return { ok: true };
}

/**
 * How each AI app adds Riff's MCP server, with this install's own paths filled in: node by its full path (apps opened from
 * the Dock or Start menu do not get the terminal's PATH), the launcher and the data folder. `ready` is false when the
 * launcher is not beside the app (a packaged build does not carry it); the blocks then show placeholder paths.
 */
export async function mcpLaunchConfig() {
  const rt = await runtime();
  const s = await getServices();
  const { existsSync } = await import("node:fs");
  const { dirname, join, resolve } = await import("node:path");
  const paidJobs = s.settings.getMcpSpend();
  let dir = process.cwd();
  for (let i = 0; i < 8; i++) {
    const launcher = join(dir, "scripts", "mcp.mjs");
    if (existsSync(launcher) && existsSync(join(dir, "packages", "local", "src", "mcp", "main.ts"))) {
      const entry = { command: rt.stableNodePath(), args: [launcher], env: { RIFF_DATA_DIR: resolve(s.dataDir) } };
      return { ready: true, clients: rt.mcpClientBlocks(entry, process.platform), paidJobs };
    }
    const up = dirname(dir);
    if (up === dir) break;
    dir = up;
  }
  const placeholder = { command: "node", args: ["/path/to/riff/scripts/mcp.mjs"], env: { RIFF_DATA_DIR: "/path/to/riff/data" } };
  return { ready: false, clients: rt.mcpClientBlocks(placeholder, process.platform), paidJobs };
}

/** Remove an added extension. Bundled providers and themes stay installed. */
export async function removeInstalledExtension(id: string) {
  const rt = await runtime();
  const s = await getServices();
  if (rt.bundledExtensionIds().includes(id)) throw invalidInput("Default providers and themes cannot be removed.", "Choose another theme or turn the provider off instead.");
  if (!rt.removeExtensionFolder(s.dataDir, id)) throw invalidInput("That extension was not found.", "Reload the page.");
  await s.extensionStore.purge(id);
  const enabled = s.settings.getEnabledProviderExtensions();
  if (enabled) s.settings.set("enabledProviderExtensions", enabled.filter((row) => row !== id));
  rt.syncProviderExtensions({ dataDir: s.dataDir, enabled: s.settings.getEnabledProviderExtensions(), store: s.extensionStore });
  themeMemo = null;
  return { ok: true };
}

export async function restoreBundledExtensions() {
  const rt = await runtime();
  const s = await getServices();
  s.settings.set("removedBundledExtensions", []);
  const written = rt.installBundledExtensions(s.dataDir);
  const enabled = s.settings.getEnabledProviderExtensions();
  if (enabled) s.settings.set("enabledProviderExtensions", [...new Set([...enabled, ...written])]);
  rt.syncProviderExtensions({ dataDir: s.dataDir, enabled: s.settings.getEnabledProviderExtensions(), store: s.extensionStore });
  themeMemo = null;
  return { restored: written };
}

type ActiveTheme = { id: string; css: string; scheme: "dark" | "light" | "system" };
let themeMemo: ActiveTheme | null = null;

/** The theme this person picked ("system" follows the device), else the build's default. Before anyone has signed in, the default. */
async function themeChoice(s: Awaited<ReturnType<typeof getServices>>): Promise<string> {
  try {
    const user = await identity.currentUser();
    return (await s.prefs.get(user.id, "theme")) ?? s.settings.getTheme();
  } catch (e) {
    if (isRiffError(e, "unauthorized")) return s.settings.getTheme();
    throw e;
  }
}

/** The CSS a saved choice draws: one theme, or Riff Light and Riff Dark by the device's own setting. */
async function themeFor(choice: string): Promise<ActiveTheme> {
  const rt = await runtime();
  const s = await getServices();
  if (choice === SYSTEM_THEME) {
    const light = rt.resolveTheme(s.dataDir, APPEARANCE_THEME_IDS.light);
    const dark = rt.resolveTheme(s.dataDir, APPEARANCE_THEME_IDS.dark);
    return { id: SYSTEM_THEME, css: systemThemeCss(light, dark), scheme: "system" };
  }
  const theme = rt.resolveTheme(s.dataDir, choice);
  return { id: theme.id, css: themeCss(theme), scheme: theme.scheme };
}

/** The active theme's CSS for the page head. Cached until the choice changes; never throws (a missing data folder is the default). */
export async function readActiveTheme(): Promise<ActiveTheme> {
  try {
    const wanted = await themeChoice(await getServices());
    if (themeMemo?.id === wanted) return themeMemo;
    themeMemo = await themeFor(wanted);
    return themeMemo;
  } catch {
    return { id: "riff-dark", css: "", scheme: "dark" };
  }
}

export async function listThemes() {
  const { rt, s } = await ensureBundledExtensions();
  const { themes, warnings } = rt.discoverThemes(s.dataDir);
  const choice = await themeChoice(s);
  // Following the device is no one theme: no card is on, and Themes says so.
  const active = choice === SYSTEM_THEME ? SYSTEM_THEME : rt.resolveTheme(s.dataDir, choice).id;
  // Five colours to show on the theme's card. A theme that leaves one out takes it from the bundled theme of its scheme, as the app does.
  const swatch = (row: (typeof themes)[number]) => {
    const base = BUILT_IN_THEMES.find((theme) => theme.scheme === row.scheme)?.tokens ?? {};
    return ["--bg", "--surface-2", "--text", "--hot", "--volt"].map((name) => (row.tokens as Record<string, string>)[name] ?? (base as Record<string, string>)[name] ?? "transparent");
  };
  return { active, items: themes.map((row) => ({ id: row.id, label: row.label, scheme: row.scheme, source: row.source, bundled: row.bundled, swatch: swatch(row) })), warnings };
}

export async function setTheme(id: string) {
  const rt = await runtime();
  const s = await getServices();
  const { themes } = rt.discoverThemes(s.dataDir);
  const theme = themes.find((row) => row.id === id);
  if (!theme) throw invalidInput("That theme was not found.", "Pick one from the list.");
  await s.prefs.set((await identity.currentUser()).id, "theme", theme.id);
  themeMemo = null;
  return themeFor(theme.id);
}

/**
 * How Riff looks for this person: System, Light or Dark, or null while a theme of their own is on (the free app's theme
 * extensions), with that theme's name.
 */
export async function readAppearance(): Promise<{ appearance: Appearance | null; custom: string | null }> {
  const s = await getServices();
  const choice = await themeChoice(s);
  const look = appearanceOf(choice);
  if (look) return { appearance: look, custom: null };
  // A theme of their own, or Riff Dark when that theme's extension was removed.
  const shown = (await runtime()).resolveTheme(s.dataDir, choice);
  return shown.id === choice ? { appearance: null, custom: shown.label } : { appearance: appearanceOf(shown.id), custom: null };
}

/** Saves System, Light or Dark in the same place a theme is saved; the answer carries the CSS to apply without a reload. */
export async function setAppearance(appearance: unknown) {
  if (!isAppearance(appearance)) throw invalidInput("Pick System, Light or Dark.", "Choose one of the three.");
  const s = await getServices();
  await s.prefs.set((await identity.currentUser()).id, "theme", appearanceChoice(appearance));
  themeMemo = null;
  return themeFor(appearanceChoice(appearance));
}

/** Project memory with items whose assets were deleted flagged as missing. Frozen takes are not touched. */
export async function readProjectMemory(projectId: string) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const project = await s.repository.getProject(projectId);
  if (!project || project.ownerId !== user.id) return null;
  const memory = parseWorld(project.world).memory!;
  for (const item of memory.cast) {
    if (!/^Character [A-Z]+$/.test(item.name)) continue;
    const source = item.references[0]?.source;
    const row = source?.type === "avatar" ? await s.repository.getAvatar(source.id) : source?.type === "reference" ? await s.repository.getReference(source.id) : null;
    if (row?.name) item.name = row.name;
  }
  const ids = [...new Set(memory.cast.flatMap((c) => [c.sheetAssetId, ...c.viewAssetIds]).filter((x): x is string => !!x))];
  const present = new Set<string>();
  for (const id of ids) {
    const a = await s.repository.getAsset(id);
    if (a && a.ownerId === user.id) present.add(id);
  }
  return markMissing(memory, present);
}

export async function writeProjectMemory(projectId: string, expectedRevision: number, patch: MemoryPatch) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return s.repository.updateProjectMemory(user.id, projectId, expectedRevision, patch);
}

/** Forget what Riff learned: Settings > Advanced in the free app, Settings > Account where people sign in. */
export async function forgetVerdicts() {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return s.repository.resetVerdicts(user.id);
}

const HISTORY_KINDS: Job["kind"][] = ["video", "image", "plan", "stitch", "export", "trim", "recast", "cutout", "edit", "extension"];
const TAKE_KINDS: Job["kind"][] = ["video", "image", "recast"];
type HistoryCharge = import("@riff/local/runtime").PublicUsageRow;
type HistoryServices = Awaited<ReturnType<typeof getServices>>;

function takeAssetId(job: Job) {
  const result = job.result as { assetId?: string; assetIds?: string[]; draftAssetId?: string } | null;
  return result?.assetId ?? result?.assetIds?.[0] ?? result?.draftAssetId ?? null;
}

/**
 * A take's charge, by the one rule every total uses (`paidAmount`): the actual cost once reported, else the estimate, less
 * what a free generation paid. `free` says a free generation paid for some of it, so the screen can say so.
 */
function chargeTotal(rows: HistoryCharge[]) {
  const settled = rows.map(settledAmount);
  const paid = rows.map(paidAmount);
  return {
    microUsd: paid.reduce((total, row) => total + row.microUsd, 0),
    estimated: paid.some(row => row.estimated),
    unreported: rows.some((row, i) => row.costSource !== "reported" && !settled[i]!.estimated),
    free: paid.some(row => row.free),
  };
}

async function takeReviewData(job: Job, s: HistoryServices, rt: LocalRuntime) {
  if (job.status !== "succeeded" || (job.kind !== "video" && job.kind !== "recast")) return null;
  const qa = s.settings.getQa();
  const qaJobs = await s.jobQueue.list({ ownerId: job.ownerId, kind: ["qa"], ...(job.groupId ? { groupId: job.groupId } : {}) }, { limit: 50 });
  return rt.qaForJob({ job, qaJobs: qaJobs.items, store: s.qa, maxReshoots: qa.maxReshoots, floor: qa.floor, autoReshoot: qa.autoReshoot });
}

function takeOutcome(job: Job, qa: Awaited<ReturnType<typeof takeReviewData>>) {
  // A layout draft the model answered but Riff could not read is a failed draft, not a ready one.
  const draft = sceneDraftOf(job);
  if (job.status === "succeeded" && draft && !draft.spec) return outcomeOf("failed");
  return outcomeOf(job.status, jobNeedsYou(job) || Boolean(qa && ["fail", "held", "unreadable", "capped"].includes(qa.status)));
}

/** A finished job as History's status filter reads it. Queued and running jobs are none of the three. */
function historyStatusOf(job: Job): HistoryStatus | null {
  if (job.status === "succeeded") return "done";
  if (job.status === "failed") return "failed";
  if (job.status === "cancelled") return "cancelled";
  return null;
}

async function historyItem(job: Job, rows: HistoryCharge[], s: HistoryServices, rt: LocalRuntime) {
  const assetId = takeAssetId(job);
  const payload = takePayload(job);
  const projectId = payload.projectId || payload.memoryProjectId;
  const [asset, project, qa] = await Promise.all([
    assetId ? s.repository.getAsset(assetId) : null,
    projectId && !TAKE_KINDS.includes(job.kind) ? s.repository.getProject(projectId) : null,
    takeReviewData(job, s, rt),
  ]);
  const preview = asset?.ownerId === job.ownerId && asset.kind !== "audio" ? { id: asset.id, video: asset.kind === "video", hasPoster: asset.kind === "image" || Boolean(asset.posterKey) } : null;
  const title = (asset?.ownerId === job.ownerId ? asset.name : null) || (project?.ownerId === job.ownerId ? project.title : null) || payload.userText || payload.short || payload.prompt || workLine(job.kind, payload.quality);
  const model = rows[0]?.model ?? payload.model ?? null;
  const cost = chargeTotal(rows);
  // Where people pay from a balance, a failed job's charges were all given back.
  // A cancelled take keeps what it was charged; one that had cost nothing yet says so.
  const refund = deployment.history !== "charges" ? null
    : job.status === "failed" ? (cost.microUsd > 0 || cost.unreported ? "refunded" as const : "not-charged" as const)
    : job.status === "cancelled" && cost.microUsd === 0 && !cost.unreported && !cost.free ? "not-charged" as const : null;
  return { id: job.id, jobId: job.id, at: job.createdAt, kind: job.kind, status: job.status, title, model, preview, outcome: takeOutcome(job, qa), cost, refund, qa };
}

/**
 * History, newest first. Where History shows only what was paid for (`deployment.history` "charges"), `filter` narrows it
 * to a kind and a status, cancelled takes are listed too, and a failed take reads as refunded or not charged: a failed
 * job's charges always go back to the balance.
 */
export async function readHistory(range: HistoryRange, cursor?: string, filter: { kind?: HistoryKind | null; status?: HistoryStatus | null } = {}) {
  const rt = await runtime();
  const s = await getServices();
  const { id: ownerId } = await identity.currentUser();
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  date.setDate(date.getDate() - (range === "30" ? 29 : 6));
  const since = range === "all" ? undefined : date.toISOString();
  const usageScope = { ownerId, usage: s.usage, since };
  const [ledger, jobs] = await Promise.all([
    rt.listUsage({ ...usageScope, page: { limit: 200 } }),
    readCollectionPages(page => s.jobQueue.list({ ownerId }, page)),
  ]);
  const charges = [...ledger.rows];
  let next = ledger.nextCursor;
  while (next) {
    const page = await rt.listUsage({ ...usageScope, page: { limit: 200, cursor: next } });
    charges.push(...page.rows);
    next = page.nextCursor;
  }
  const byJob = new Map<string, HistoryCharge[]>();
  for (const row of charges) if (row.jobId) {
    const list = byJob.get(row.jobId) ?? [];
    list.push(row);
    byJob.set(row.jobId, list);
  }
  const charged = deployment.history === "charges";
  const kinds = filter.kind ? (HISTORY_KIND_FILTERS.find(k => k.id === filter.kind)?.kinds ?? []) as readonly Job["kind"][] : null;
  const wanted = (job: Job) => (!kinds || kinds.includes(job.kind)) && (!filter.status || historyStatusOf(job) === filter.status);
  const listed = jobs.filter(job => (byJob.has(job.id) || ((charged || job.status !== "cancelled") && HISTORY_KINDS.includes(job.kind) && (!since || job.createdAt >= since))) && (!charged || wanted(job)));
  const matched = new Set(listed.map(job => job.id));
  const rows = [
    ...listed.map(job => ({ id: job.id, at: job.createdAt, job, charge: null })),
    ...(charged && (filter.kind || filter.status) ? [] : charges.filter(row => !row.jobId || !matched.has(row.jobId)).map(charge => ({ id: charge.id, at: charge.at, job: null, charge }))),
  ];
  const newest = (a: Array<string | number>, b: Array<string | number>) => compareKeys(b, a);
  const key = (row: typeof rows[number]) => [row.at, row.id];
  const page = pageSorted(rows.sort((a, b) => newest(key(a), key(b))), { limit: 50, cursor }, key, newest);
  const items = await Promise.all(page.items.map(async row => {
    if (row.job) return historyItem(row.job, byJob.get(row.job.id) ?? [], s, rt);
    const charge = row.charge!;
    return { id: row.id, jobId: null, at: row.at, kind: null, status: null, title: workLine(charge.kind), model: charge.model, preview: null, outcome: "ready" as const, cost: chargeTotal([charge]), refund: null, qa: null };
  }));
  const failed = listed.filter(job => job.status === "failed");
  return { items, nextCursor: page.nextCursor, daily: ledger.daily, accuracy: ledger.accuracy, summary: {
    microUsd: ledger.totalMicroUsd, estimated: ledger.estimated, takes: listed.filter(job => TAKE_KINDS.includes(job.kind)).length,
    failed: failed.length, noCharge: failed.every(job => {
      const cost = chargeTotal(byJob.get(job.id) ?? []);
      return cost.microUsd === 0 && !cost.unreported;
    }),
  } };
}

export async function readHistoryTake(id: string) {
  const rt = await runtime();
  const s = await getServices();
  const { id: ownerId } = await identity.currentUser();
  const job = await s.jobQueue.get(id);
  if (!job || job.ownerId !== ownerId) return null;
  // The browser gets each call without its bill, and without its provider where this deployment names none.
  const charges = (await readCollectionPages(page => s.usage.list(ownerId, { jobId: id }, page))).map(rt.publicUsageRow);
  const take = await historyItem(job, charges, s, rt);
  const payload = takePayload(job);
  return { ...take, status: job.status, error: job.error, sent: { words: payload.userText, prompt: payload.prompt ?? payload.short, model: payload.model, compile: payload.compile, references: (job.result as { referenceSnapshot?: { references?: import("@riff/core").ReferenceUse[] } } | null)?.referenceSnapshot?.references ?? payload.references }, destination: takeDestination(job), charges };
}

/** One short list for the Activity tray: work in progress first, then what finished lately. Read only when the tray opens. */
export async function readActivity() {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const kinds = ["video", "image", "plan", "stitch", "export", "trim", "recast"] as Array<"video" | "image" | "plan" | "stitch" | "export" | "trim" | "recast">;
  const live = await s.jobQueue.list({ ownerId: user.id, kind: kinds, status: ["queued", "running"] }, { limit: 20 });
  const done = await s.jobQueue.list({ ownerId: user.id, kind: kinds, status: ["succeeded", "failed"] }, { limit: 8 });
  const rt = await runtime();
  const rows = await Promise.all([...live.items, ...done.items].map(async job => {
    const outcome = takeOutcome(job, await takeReviewData(job, s, rt));
    const href = job.kind === "recast" ? null : takeDestination(job)?.href;
    return { id: job.id, kind: job.kind, outcome, label: OUTCOME_LABELS[outcome], work: workLine(job.kind, takePayload(job).quality, takePayload(job).mode), createdAt: job.createdAt, href: href ?? `/usage?job=${encodeURIComponent(job.id)}` };
  }));
  const attention = rows.filter((r) => r.outcome === "needs_you" || r.outcome === "failed").length;
  const startOfDay = new Date(); startOfDay.setHours(0, 0, 0, 0);
  const weekAgo = new Date(startOfDay.getTime() - 6 * 86_400_000);
  const [todayMicroUsd, weekMicroUsd] = await Promise.all([s.usage.total(user.id, { since: startOfDay.toISOString() }), s.usage.total(user.id, { since: weekAgo.toISOString() })]);
  return { spent: { todayMicroUsd, weekMicroUsd }, items: rows, working: live.items.filter((j) => j.status === "running").length + live.items.filter((j) => j.status === "queued").length, attention };
}

export async function listProjectsLight() {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const runtimeRef = await runtime();
  const projects = await runtimeRef.listPlannerProjects(s.repository, user.id);
  return projects.map((p: { id: string; title: string; updatedAt: string }) => ({ id: p.id, title: p.title, updatedAt: p.updatedAt }));
}

export async function readRecentProjects() {
  const { repository, jobQueue } = await getServices();
  const { id: ownerId } = await identity.currentUser();
  const { items } = await repository.listProjects(ownerId, { limit: 3 });
  return Promise.all(items.map(async ({ id, title }) => {
    const filter = { ownerId, projectId: id, kind: ["image", "video", "stitch", "export"] } satisfies Parameters<JobQueue["list"]>[0];
    const [jobs, shots, sequence] = await Promise.all([
      jobQueue.list(filter, { limit: 12 }), allShots(repository, id), repository.getSequence(ownerId, id),
    ]);
    const ids = new Set<string>();
    for (const shot of shots) {
      if (shot.startImageAssetId) ids.add(shot.startImageAssetId);
      if (shot.endImageAssetId) ids.add(shot.endImageAssetId);
      if (shot.latestGenerationId) {
        const generation = await repository.getGeneration(shot.latestGenerationId);
        if (generation?.ownerId === ownerId && generation.outputAssetId) ids.add(generation.outputAssetId);
      }
    }
    for (const clip of sequence?.clips ?? []) if (clip.assetId) ids.add(clip.assetId);
    for (const job of jobs.items) {
      const result = job.result as { assetId?: string; assetIds?: string[] } | null;
      if (result?.assetId) ids.add(result.assetId);
      for (const assetId of result?.assetIds ?? []) ids.add(assetId);
    }
    const assets = await Promise.all([...ids].map(assetId => repository.getAsset(assetId)));
    const cover = assets.filter((asset): asset is Asset => Boolean(asset?.ownerId === ownerId && (asset.kind === "image" || asset.kind === "video")))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))[0];
    const latest = jobs.items.find(job => job.status !== "cancelled");
    const outcome: OutcomeStatus = latest ? outcomeOf(latest.status, jobNeedsYou(latest)) : "ready";
    return { id, title, cover: cover ? { id: cover.id, hasPoster: cover.kind === "image" || Boolean(cover.posterKey) } : null, outcome };
  }));
}

/** Improve one prompt. A paid text call on the planner job, so it goes through Let it rip with its estimate in the UI. */
export async function enqueueImprove(body: { prompt?: unknown; modelId?: unknown; imageToVideo?: unknown; castNames?: unknown; groupId?: unknown; projectId?: unknown; shotId?: unknown; media?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  // A Planner shot improves within its own project; Create uses the project its cast comes from.
  const shot = typeof body.shotId === "string" ? await s.repository.getShot(body.shotId) : null;
  const project = await rt.ensurePlannerProject({ ownerId: user.id, repository: s.repository, projectId: shot?.projectId ?? (typeof body.projectId === "string" ? body.projectId : (await s.prefs.get(user.id, "activeProjectId")) ?? undefined) });
  return rt.enqueuePromptImprove({
    ownerId: user.id, projectId: project.id, groupId: typeof body.groupId === "string" ? body.groupId : "group_improve",
    prompt: typeof body.prompt === "string" ? body.prompt : "", modelId: typeof body.modelId === "string" ? body.modelId : null,
    media: body.media === "image" ? "image" : "video", ...(shot && shot.projectId === project.id ? { shotId: shot.id } : {}),
    imageToVideo: body.imageToVideo === true, castNames: Array.isArray(body.castNames) ? body.castNames.filter((n): n is string => typeof n === "string") : [],
    queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: rt.nodeSha256,
  });
}

/** Improve a finished take: a change in words, an optional marked area and, for a clip, an optional span of seconds. */
export async function enqueueImproveTake(body: { jobId?: unknown; assetId?: unknown; shotId?: unknown; change?: unknown; region?: unknown; startSec?: unknown; endSec?: unknown; groupId?: unknown; kind?: unknown; resolution?: unknown; aspectRatio?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  return rt.enqueueImproveTake({
    kind: body.kind,
    ownerId: user.id, groupId: typeof body.groupId === "string" && body.groupId ? body.groupId : "group_improve", jobId: typeof body.jobId === "string" ? body.jobId : "",
    change: body.change, region: body.region, startSec: body.startSec, endSec: body.endSec, assetId: body.assetId, shotId: body.shotId, resolution: body.resolution, aspectRatio: body.aspectRatio,
    queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: rt.nodeSha256,
  });
}

/** Draft a 3D layout scene for a blocked shot. A paid text call on the planner job; the scene is reviewed in the blocking view before anything is drawn. */
export async function enqueueScene(body: { prompt?: unknown; aspect?: unknown; durationSec?: unknown; castNames?: unknown; presetId?: unknown; shotType?: unknown; groupId?: unknown; projectId?: unknown; revise?: unknown; shotId?: unknown }) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  // A saved shot's draft belongs to the shot's own project, whatever project is active.
  const shot = typeof body.shotId === "string" ? await s.repository.getShot(body.shotId) : null;
  const project = await rt.ensurePlannerProject({ ownerId: user.id, repository: s.repository, projectId: shot?.projectId ?? (typeof body.projectId === "string" ? body.projectId : (await s.prefs.get(user.id, "activeProjectId")) ?? undefined) });
  const { sceneRequestText, castBodyLine, parseWorld } = await import("@riff/core");
  const sceneCastNames = Array.isArray(body.castNames) ? body.castNames.filter((n): n is string => typeof n === "string") : [];
  const sceneCast = (parseWorld(project.world).memory?.cast ?? []).filter((item) => sceneCastNames.some((name) => name.trim().toLowerCase() === item.name.trim().toLowerCase()));
  return rt.enqueueSceneJob({
    ownerId: user.id, projectId: project.id, groupId: typeof body.groupId === "string" ? body.groupId : "group_scene", revise: body.revise === true, ...(shot ? { shotId: shot.id } : {}),
    request: sceneRequestText({
      prompt: typeof body.prompt === "string" ? body.prompt : "", aspect: typeof body.aspect === "string" ? body.aspect : "16:9",
      durationSec: typeof body.durationSec === "number" && body.durationSec > 0 ? body.durationSec : 4,
      castNames: sceneCastNames, bodies: castBodyLine(sceneCast),
      presetId: typeof body.presetId === "string" ? body.presetId : null, shotType: typeof body.shotType === "string" ? body.shotType : null,
    }),
    queue: s.jobQueue, settings: s.settings, secrets: s.secrets, repository: s.repository, hash: rt.nodeSha256,
  });
}

export async function readProjectContext(projectId: string) {
  const s = await getServices();
  const memory = await readProjectMemory(projectId);
  if (!memory) return null;
  const project = await s.repository.getProject(projectId);
  return project ? { ...project, world: { ...project.world, memory, scene: memory.scene } } : null;
}

/** Extend lengths and Reframe shapes the Video edit model lists; nulls when it lists none. */
export async function readEditChoiceList(pick: { op: import("@riff/core").EditOp; model: unknown } | null = null): Promise<Awaited<ReturnType<LocalRuntime["readEditChoices"]>>> {
  const rt = await runtime();
  const s = await ownServices();
  return rt.readEditChoices({ settings: s.settings, secrets: s.secrets, pick });
}

/** What the Improve sheet may offer for the Video edit model: a real mask or only words, and the words and clip length it takes. */
export async function readImproveOptionList(): Promise<{ mask: boolean; promptMax: number | null; clipMinSec: number | null; clipMaxSec: number | null }> {
  const rt = await runtime();
  const s = await ownServices();
  return rt.readImproveOptions({ settings: s.settings, secrets: s.secrets });
}

export async function readSpeechVoiceList(): Promise<string[]> {
  const rt = await runtime();
  const s = await ownServices();
  return rt.readSpeechVoices({ settings: s.settings, secrets: s.secrets });
}

/** The voices on offer and whether a name outside them may be typed, for the cast's voice picker. */
/** Each person's saved voice in a project, for the cast panel. */
export async function readCastVoices(projectId: string) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const project = projectId ? await s.repository.getProject(projectId) : null;
  if (!project || project.ownerId !== user.id) return { items: [] };
  return { items: await rt.castVoices(s.voices, user.id, project) };
}

/** The person replaces a cast member's voice with a sound or clip from Assets, changes its words, or removes the sample. */
export async function writeCastVoice(body: unknown) {
  const rt = await runtime();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const input = (body ?? {}) as { projectId?: unknown; castId?: unknown; assetId?: unknown; words?: unknown };
  const project = typeof input.projectId === "string" ? await s.repository.getProject(input.projectId) : null;
  if (!project || project.ownerId !== user.id || typeof input.castId !== "string") throw new RiffError("not_found", "The cast member was not found.", "Reload the page.");
  await rt.setCastVoice({ ownerId: user.id, repository: s.repository, storage: s.getStorage(), voices: s.voices, project, castId: input.castId,
    ...(input.assetId === null || typeof input.assetId === "string" ? { assetId: input.assetId } : {}), ...(typeof input.words === "string" ? { words: input.words } : {}) });
  return readCastVoices(project.id);
}

/**
 * A line the person approved gives its speaker their voice: the shots named, or every shot of the project. Never
 * fails the action it follows.
 */
async function keepVoicesOf(projectId: string | null | undefined, shotIds?: readonly string[]) {
  try {
    const rt = await runtime();
    const user = await identity.currentUser();
    const s = await servicesFor(user);
    const project = projectId ? await s.repository.getProject(projectId) : null;
    if (!project || project.ownerId !== user.id) return;
    const shots = (await allShots(s.repository, project.id)).filter(shot => !shotIds || shotIds.includes(shot.id));
    await rt.keepApprovedVoices({ ownerId: user.id, repository: s.repository, storage: s.getStorage(), voices: s.voices, project, shots, queue: s.jobQueue });
  } catch { /* the take stays approved; the voice can be saved from the cast panel */ }
}

/** The shot and project a take belongs to, for saving its speaker's voice. */
async function keepVoiceOfTake(jobId: string) {
  try {
    const s = await getServices();
    const job = await s.jobQueue.get(jobId);
    const payload = job?.payload as { shotId?: string | null; projectId?: string | null } | undefined;
    if (payload?.shotId && payload.projectId) await keepVoicesOf(payload.projectId, [payload.shotId]);
  } catch { /* as above */ }
}

export async function readSpeechVoiceChoices(model: unknown = null): Promise<{ items: string[]; typed: boolean }> {
  const rt = await runtime();
  const s = await ownServices();
  const choices = await rt.readSpeechChoices({ settings: s.settings, secrets: s.secrets, model });
  return { items: choices.voices.map(voice => voice.id).slice(0, 60), typed: choices.typed };
}

/** Sign-in, where people sign in. A build without accounts has none: its proxy answers 404 before this runs. */
async function accountService(): Promise<AccountService> {
  const accounts = (await getServices()).accounts;
  if (!accounts) throw new RiffError("not_found", "This is not part of this version of Riff.", "Use the tools shown in the menu.");
  return accounts;
}

function field(body: unknown, name: string, max: number): string {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined;
  if (typeof raw !== "string" || raw.length === 0 || raw.length > max) throw invalidInput("Something in the form is missing or too long.", "Check the form and try again.");
  return raw;
}

/**
 * What the sign-in page may offer. Nothing where nobody signs in. `news`: creating an account offers the news and offers
 * box, where this build sends email beyond the account's own (`deployment.engagement`).
 */
export async function accountOptions(pass: string | null = null): Promise<{ google: boolean; botCheck: BotCheckWidget | null; freeAppUrl: string | null; news: boolean }> {
  const services = await getServices();
  const accounts = services.accounts;
  // The bot check exists only where this build has one; the page runs it only for a visitor without a pass that counts.
  const botCheck = accounts && deployment.botCheck !== "none" ? await accounts.botCheckFor(pass) : null;
  return { google: accounts?.googleEnabled() ?? false, botCheck, freeAppUrl: (await services.billing?.freeAppUrl()) ?? null, news: Boolean(accounts) && deployment.engagement === "on" };
}

/** What a step that may make an account or send email needs to pass the bot check: its token and the remembered pass. */
export type BotCheckInput = { token: string | null; pass: string | null; ip: string; host: string };

/** Passes a step through the bot check, where this build has one. Answers a new pass to remember, if any. */
async function passBotCheck(accounts: AccountService, check: BotCheckInput, email: string | null): Promise<BotPass | null> {
  if (deployment.botCheck === "none") return null;
  return (await accounts.checkBot({ ...check, email })).pass;
}

/** Starts Continue with Google, carrying what the person chose to make an account. No bot check: Google checks for bots. */
export async function startGoogleSignIn(next: string, signUp?: SignUpChoices): Promise<{ url: string }> {
  return { url: (await (await accountService()).startGoogle(signUp ? { next, signUp } : { next })).url };
}

/**
 * Finishes Continue with Google. Answers where to send the browser, and the session to set when one was made. A refusal
 * goes back to the sign-in page with its reason, which the page words itself.
 */
export async function finishGoogleSignIn(query: URLSearchParams, meta: RequestMeta & { token: string | null }): Promise<{ location: string; session: SessionGrant | null }> {
  const code = query.get("code");
  const state = query.get("state");
  if (!code || !state) return { location: "/sign-in?problem=google-failed", session: null };
  try {
    const out = await (await accountService()).finishGoogle({ code, state, ip: meta.ip, userAgent: meta.userAgent.slice(0, 300), previousToken: meta.token, country: meta.country ?? null });
    return googleLanding(out);
  } catch (e) {
    if (!isRiffError(e)) console.error("[riff] Google sign-in failed", e);
    return { location: "/sign-in?problem=google-failed", session: null };
  }
}

/** What an account action answers: a body for the page, and the session cookie to set (a grant) or clear (null). */
export type AccountReply = {
  body: { ok: true } | { ok: true; resendInSec: number } | { status: "signed-in" } | { status: "two-step"; ticket: string } | { status: "deleted"; restoreUntil: string } | { status: "new-account" };
  session?: SessionGrant | null;
  pass?: BotPass | null;
};

function signInReply(result: SignInResult): AccountReply {
  if (result.status === "signed-in") return { body: { status: "signed-in" }, session: result.session };
  return { body: result };
}

/**
 * The sign-in page's actions. The session token travels only in the cookie, never in a body. Every field is bounded
 * before it reaches the account service.
 */
export async function runAccountAction(action: string, body: unknown, meta: RequestMeta & { token: string | null; pass?: string | null; host?: string }): Promise<AccountReply> {
  const accounts = await accountService();
  const who = { ip: meta.ip, userAgent: meta.userAgent.slice(0, 300), previousToken: meta.token, country: meta.country ?? null };
  switch (action) {
    case "code": {
      const purpose = body && typeof body === "object" && (body as { purpose?: unknown }).purpose === "reset" ? "reset" : "sign-in";
      const email = field(body, "email", 254);
      const raw = body && typeof body === "object" ? (body as { check?: unknown }).check : undefined;
      const token = typeof raw === "string" && raw.length > 0 && raw.length <= 2048 ? raw : null;
      const pass = await passBotCheck(accounts, { token, pass: meta.pass ?? null, ip: meta.ip, host: meta.host ?? "" }, email);
      const { resendInSec } = await accounts.requestCode({ email, purpose, ip: meta.ip });
      return { body: { ok: true, resendInSec }, pass };
    }
    case "sign-in": {
      const signUp = readSignUpChoices(body);
      return signInReply(await accounts.signInWithCode({ email: field(body, "email", 254), code: field(body, "code", 12), ...(signUp ? { signUp } : {}), ...who }));
    }
    case "restore":
      return signInReply(await accounts.signInWithCode({ email: field(body, "email", 254), code: field(body, "code", 12), restore: true, ...who }));
    case "delete-code":
      if (!meta.token) throw new RiffError("unauthorized", "Sign in to continue.", "Sign in with your email, then try again.");
      await accounts.requestDeletionCode(meta.token, meta.ip);
      return { body: { ok: true } };
    case "delete": {
      if (!meta.token) throw new RiffError("unauthorized", "Sign in to continue.", "Sign in with your email, then try again.");
      const { restoreUntil } = await accounts.deleteAccount({ token: meta.token, code: field(body, "code", 12), ip: meta.ip });
      return { body: { status: "deleted", restoreUntil }, session: null };
    }
    case "password":
      return signInReply(await accounts.signInWithPassword({ email: field(body, "email", 254), password: field(body, "password", 256), ...who }));
    case "two-step":
      return signInReply(await accounts.completeTwoStep({ ticket: field(body, "ticket", 200), code: field(body, "code", 12), ...who }));
    case "reset":
      return signInReply(await accounts.resetPassword({ email: field(body, "email", 254), code: field(body, "code", 12), newPassword: field(body, "password", 256), ...who }));
    case "sign-out":
      if (meta.token) await accounts.signOut(meta.token, meta.ip);
      return { body: { ok: true }, session: null };
    case "change-code":
      await accounts.requestChangeCode(signedInToken(meta), meta.ip);
      return { body: { ok: true } };
    case "set-password":
      await accounts.setPassword({ token: signedInToken(meta), newPassword: field(body, "newPassword", 256), proof: accountProof(body), ip: meta.ip });
      return { body: { ok: true } };
    case "set-two-step": {
      const on = body && typeof body === "object" ? (body as { on?: unknown }).on : undefined;
      if (typeof on !== "boolean") throw invalidInput("Choose whether to ask for a code.", "Turn it on or off and try again.");
      await accounts.setTwoStep({ token: signedInToken(meta), on, proof: accountProof(body), ip: meta.ip });
      return { body: { ok: true } };
    }
    case "sign-out-everywhere":
      await accounts.signOutEverywhere({ token: signedInToken(meta), ip: meta.ip });
      return { body: { ok: true } };
    case "unlink-google":
      await accounts.unlinkGoogle({ token: signedInToken(meta), ip: meta.ip });
      return { body: { ok: true } };
    default:
      throw new RiffError("not_found", "That account action does not exist.", "Reload the page.");
  }
}

/** The session token of a request that changes the signed-in person's account. */
function signedInToken(meta: { token: string | null }): string {
  if (!meta.token) throw new RiffError("unauthorized", "Sign in to continue.", "Sign in with your email, then try again.");
  return meta.token;
}

/** The current password or an emailed code, whichever the form sends, proving a change to how someone signs in. */
function accountProof(body: unknown): AccountProof {
  const row = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  if (typeof row.code === "string" && row.code.length > 0) return { code: field(body, "code", 12) };
  if (typeof row.currentPassword === "string" && row.currentPassword.length > 0) return { currentPassword: field(body, "currentPassword", 256) };
  throw invalidInput("Confirm it's you first.", "Enter your current password, or the code we emailed you.");
}

/** Plans, credits and payments, where people pay from a balance. A build without credits has none: its proxy answers 404 first. */
async function billingService(): Promise<BillingService> {
  const billing = (await getServices()).billing;
  if (!billing) throw new RiffError("not_found", "This is not part of this version of Riff.", "Use the tools shown in the menu.");
  return billing;
}

/** A whole number of micro-dollars from the form, within what one request may name. */
function micros(body: unknown, name: string): number {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined;
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0 || raw > 100_000_000_000) throw invalidInput("An amount in the form is not valid.", "Check the amount and try again.");
  return raw;
}

/** A number of months, when the form sends one. */
function monthsOf(body: unknown): { months?: number } {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>).months : undefined;
  if (raw === undefined) return {};
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 120) throw invalidInput("The number of months is not valid.", "Choose how many months to pay for.");
  return { months: raw };
}

/** One of the offered amounts, or one the person typed in their own currency's smallest unit (`creditMinor`). */
function loadAmount(body: unknown): LoadAmount {
  const typed = body && typeof body === "object" && "creditMinor" in body;
  return typed ? { creditMinor: micros(body, "creditMinor") } : { creditMicroUsd: micros(body, "creditMicroUsd") };
}

/** A path of this app to come back to after paying; anything else comes back to the plan page. */
function backPath(body: unknown): string {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>).back : undefined;
  return typeof raw === "string" && /^\/(?!\/)[\w\-./?=&%]{0,200}$/.test(raw) ? raw : "/settings/plan";
}

/** How long a "short video" is when credit is put in videos. */
const WORTH_VIDEO_SEC = 5;

/**
 * What credit buys, as a guide: one picture and one short clip on the default models for pictures and clips, by their
 * listed prices. Null where a model lists no price.
 */
async function creditWorth(): Promise<CreditWorth> {
  const rt = await runtime();
  const s = await getServices();
  const rates = await rt.loadRates(s.dataDir);
  const roles = s.settings.getModelRoles();
  const priceOf = (role: "image" | "videoPreview", units: number) => {
    const id = parseRolePick(roles[role] ?? "")?.id;
    const rate = id ? rates[id] : undefined;
    if (!rate || rate.microUsd === null || rate.microUsd <= 0) return null;
    return rate.unit === "second" ? rate.microUsd * units : rate.microUsd;
  };
  return { imageMicroUsd: priceOf("image", 1), videoMicroUsd: priceOf("videoPreview", WORTH_VIDEO_SEC), videoSec: WORTH_VIDEO_SEC };
}

/** What the plan page reads: the person's plan and credit, the plans, and what credit buys. */
export async function readBilling(meta: BillingMeta): Promise<{ summary: BillingSummary; plans: PlanOffer[]; worth: CreditWorth }> {
  const billing = await billingService();
  const user = await identity.currentUser();
  const summary = await billing.summary(user.id, meta);
  const [plans, worth] = await Promise.all([billing.plans(user.id), creditWorth()]);
  return { summary, plans, worth };
}

/** History's Balance tab: the signed-in person's statement, a page at a time. */
export async function readStatement(cursor: string | null) {
  const billing = await billingService();
  const user = await identity.currentUser();
  return billing.statement(user.id, { cursor, limit: 50 });
}

/** The whole statement as CSV, read a page at a time as it is sent. Text that a spreadsheet would run is quoted inert. */
export async function statementCsv(): Promise<ReadableStream<Uint8Array>> {
  const billing = await billingService();
  const user = await identity.currentUser();
  const encoder = new TextEncoder();
  const cell = (value: string | number | null) => {
    if (value === null) return "";
    const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(encoder.encode("date_utc,entry,job,credits,paid,currency,estimated,note\r\n"));
      let cursor: string | null = null;
      do {
        const page = await billing.statement(user.id, { cursor, limit: 200 });
        for (const line of page.lines) {
          const row = [line.at, line.kind, line.job ? `${line.job.kind} ${line.job.id}` : null, line.creditMicroUsd === 0 ? null : line.creditMicroUsd / MICRO_USD_PER_CREDIT, line.paid ? line.paid.minor / 100 : null, line.paid ? line.paid.currency.toUpperCase() : null, line.estimated ? "yes" : null, line.note];
          controller.enqueue(encoder.encode(`${row.map(cell).join(",")}\r\n`));
        }
        cursor = page.nextCursor;
      } while (cursor);
      controller.close();
    },
  });
}

/** History's Storage tab: what the signed-in person stores against their plan's room, largest files first. */
export async function readStorageDetail() {
  const billing = await billingService();
  const user = await identity.currentUser();
  return billing.storageDetail(user.id, 12);
}

/**
 * The plan page's actions, for the signed-in person. Paying happens on the processor's own page: a load or a plan answers
 * where to send the browser, and credit is added only when the processor reports the payment.
 */
export async function runBillingAction(action: string, body: unknown, meta: BillingMeta): Promise<unknown> {
  const billing = await billingService();
  const user = await identity.currentUser();
  switch (action) {
    case "quote":
      return billing.quoteLoad(user.id, loadAmount(body));
    case "load":
      return billing.startLoad(user.id, { ...loadAmount(body), back: backPath(body) }, meta);
    case "plan": {
      const interval = body && typeof body === "object" ? (body as { interval?: unknown }).interval : undefined;
      if (interval !== "month" && interval !== "year") throw invalidInput("Choose monthly or yearly.", "Pick one and try again.");
      return billing.startPlan(user.id, { planId: field(body, "planId", 40), interval, back: backPath(body), ...monthsOf(body) }, meta);
    }
    case "cancel":
      return billing.cancelPlan(user.id);
    case "confirm":
      return billing.confirmPayment(user.id, field(body, "reference", 100));
    case "resume":
      return billing.resumePlan(user.id);
    case "auto-reload": {
      const enabled = body && typeof body === "object" ? (body as { enabled?: unknown }).enabled : undefined;
      if (typeof enabled !== "boolean") throw invalidInput("Choose whether to load credit on its own.", "Turn it on or off and try again.");
      return billing.setAutoReload(user.id, { enabled, belowMicroUsd: micros(body, "belowMicroUsd"), amountMinor: micros(body, "amountMinor"), monthlyLimitMinor: micros(body, "monthlyLimitMinor") });
    }
    default:
      throw new RiffError("not_found", "That billing action does not exist.", "Reload the page.");
  }
}

/** A payment processor's report, passed on exactly as it came: the billing service checks its signature. */
export async function receivePaymentEvent(processor: string, body: string, headers: { get(name: string): string | null }): Promise<{ status: number }> {
  return (await billingService()).event(processor, body, headers);
}

/** The jobs a person starts themselves, as opposed to the checks and tags Riff runs after them. */
const PERSON_JOB_KINDS = ["image", "video", "edit", "recast", "export", "stitch", "trim", "cutout"] as const satisfies readonly Job["kind"][];

async function engagementService(): Promise<EngagementService> {
  const engagement = (await getServices()).engagement;
  if (!engagement) throw new RiffError("not_found", "This is not part of this version of Riff.", "Use the tools shown in the menu.");
  return engagement;
}

/** A browser's batch of usage records, for the signed-in person. Anything that is not a record is dropped, never kept. */
export async function recordUsage(body: unknown): Promise<void> {
  const engagement = await engagementService();
  const user = await identity.currentUser();
  const raw = body && typeof body === "object" ? (body as { events?: unknown }).events : undefined;
  if (!Array.isArray(raw) || raw.length > MAX_EVENT_BATCH) return;
  const events = raw.map(parseBrowserEvent).filter((e): e is BrowserEvent => e !== null);
  if (events.length > 0) await engagement.record(user.id, events);
}

/**
 * What the screens show the signed-in person: the getting-started list, tips, questions, the Feedback link, and the
 * figures the tips depend on (credit, storage, running jobs), in one request.
 */
export async function readEngagement(): Promise<EngagementView> {
  const engagement = await engagementService();
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const [state, summary, worth, running] = await Promise.all([
    engagement.state(user.id),
    s.billing ? s.billing.summary(user.id).catch(() => null) : Promise.resolve(null),
    s.billing ? creditWorth().catch(() => null) : Promise.resolve(null),
    // Only work the person started counts: Riff's own follow-up jobs (tags, checks) never hold a question back.
    s.jobQueue.list({ ownerId: user.id, status: ["queued", "running"], kind: [...PERSON_JOB_KINDS] }, { limit: 1 }).then((page) => page.items.length > 0).catch(() => false),
  ]);
  return {
    ...state,
    credit: summary ? { availableMicroUsd: summary.credits.availableMicroUsd, freeImagesLeft: summary.freeImages?.left ?? 0, imageMicroUsd: worth?.imageMicroUsd ?? null, videoMicroUsd: worth?.videoMicroUsd ?? null } : null,
    storage: summary ? summary.storage : null,
    busy: running,
  };
}

function optionalText(body: unknown, name: string, max: number): string | null {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined;
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== "string" || raw.length > max) throw invalidInput("Something in the form is too long.", `Keep it under ${max} characters.`);
  return raw.trim() || null;
}

function optionalBool(body: unknown, name: string): boolean | undefined {
  const raw = body && typeof body === "object" ? (body as Record<string, unknown>)[name] : undefined;
  if (raw === undefined) return undefined;
  if (typeof raw !== "boolean") throw invalidInput("A choice in the form is not valid.", "Turn it on or off and try again.");
  return raw;
}

/** The engagement actions of the signed-in person: put something away, answer a question, change email choices. */
export async function runEngagementAction(action: string, body: unknown): Promise<unknown> {
  const engagement = await engagementService();
  const user = await identity.currentUser();
  switch (action) {
    case "dismiss": {
      const key = field(body, "key", 40);
      if (key !== "start" && !(TIP_KEYS as readonly string[]).includes(key) && !(QUESTION_KEYS as readonly string[]).includes(key)) throw invalidInput("That is not something to put away.", "Reload the page.");
      return engagement.dismiss(user.id, { key: key as "start", collapse: optionalBool(body, "collapse") ?? null, jobId: optionalText(body, "jobId", 80), seen: optionalBool(body, "seen") === true });
    }
    case "answer": {
      const key = field(body, "key", 40);
      if (key !== "feedback" && !(QUESTION_KEYS as readonly string[]).includes(key)) throw invalidInput("That question does not exist.", "Reload the page.");
      const rawScore = body && typeof body === "object" ? (body as Record<string, unknown>).score : undefined;
      if (rawScore !== undefined && rawScore !== null && (typeof rawScore !== "number" || !Number.isInteger(rawScore) || rawScore < 1 || rawScore > 5)) throw invalidInput("Choose a number from 1 to 5.", "Pick one and try again.");
      return engagement.answer(user.id, {
        key: key as QuestionAnswer["key"],
        jobId: optionalText(body, "jobId", 80),
        score: typeof rawScore === "number" ? rawScore : null,
        choice: optionalText(body, "choice", 40),
        text: optionalText(body, "text", MAX_ANSWER_TEXT),
      });
    }
    case "email": {
      const product = optionalBool(body, "product");
      const marketing = optionalBool(body, "marketing");
      return engagement.setEmailChoices(user.id, { ...(product === undefined ? {} : { product }), ...(marketing === undefined ? {} : { marketing }) });
    }
    default:
      throw new RiffError("not_found", "That action does not exist.", "Reload the page.");
  }
}

/* Riff's tools for AI apps over HTTP (`deployment.mcpHttp` "on"): the MCP endpoint, the OAuth endpoints an app signs in
 * through, and the keys and connected apps a person manages in Settings. */

const MCP_NOT_HERE = { message: "This is not part of this version of Riff.", hint: "Use the tools shown in the menu." };

async function mcpServices(): Promise<import("@riff/core").McpHttpServices> {
  const mcp = (await getServices()).mcp;
  if (!mcp) throw new RiffError("not_found", MCP_NOT_HERE.message, MCP_NOT_HERE.hint);
  return mcp;
}

/** Where an app reads the endpoint's protected-resource metadata (RFC 9728): the well-known path, then the endpoint's own path. */
export function protectedResourceMetadataUrl(resource: string): string {
  const url = new URL(resource);
  return `${url.origin}/.well-known/oauth-protected-resource${url.pathname === "/" ? "" : url.pathname}`;
}

/** A request refused by a rate limit: how long to wait, in the header and in words. */
function tooManyRequests(retryAfterSec: number): Response {
  return Response.json({ error: "rate_limited", error_description: `Too many requests. Try again in ${retryAfterSec} seconds.` }, { status: 429, headers: { "retry-after": String(retryAfterSec), "cache-control": "no-store" } });
}

function bearerOf(req: Request): string | null {
  const match = /^Bearer\s+([A-Za-z0-9._~+/=-]{8,512})$/i.exec(req.headers.get("authorization")?.trim() ?? "");
  return match ? match[1]! : null;
}

/**
 * One request to the MCP endpoint. The bearer token names the person and the key or app; the tools act for that person
 * only, start work only when the token may spend, and keep within the key's or app's own daily limit. Without a token, or
 * with one that is not good here, the answer points the app at the metadata it signs in with.
 */
export async function mcpHttpRequest(req: Request, meta: { ip: string }): Promise<Response> {
  const s = await getServices();
  const mcp = s.mcp;
  if (!mcp) return Response.json(MCP_NOT_HERE, { status: 404 });
  const rt = await runtime();
  const metadata = protectedResourceMetadataUrl(mcp.auth.resource);
  const challenge = (extra = "") => ({ "www-authenticate": `Bearer resource_metadata="${metadata}", scope="riff.read riff.spend"${extra}`, "cache-control": "no-store" });
  if (req.method !== "POST") return rt.serveMcpHttp(req, { allowedOrigins: mcp.allowedOrigins, serverInfo: { name: "riff", version: "1" }, handle: async () => null });
  // Counted by address before the token is checked, so guessing tokens is slow too; then by the key or app itself.
  const fromAddress = await mcp.rateLimit?.take("mcp_ip", { ip: meta.ip });
  if (fromAddress && !fromAddress.ok) return tooManyRequests(fromAddress.retryAfterSec);
  const token = bearerOf(req);
  if (!token) return Response.json({ error: "invalid_request", error_description: "Sign in to Riff, or use one of your Riff keys." }, { status: 401, headers: challenge() });
  const caller = await mcp.access.authenticate(token, mcp.auth.resource);
  if (!caller) return Response.json({ error: "invalid_token", error_description: "This sign-in or key is not good here. Sign in again, or use another key." }, { status: 401, headers: challenge(', error="invalid_token"') });
  if (!caller.scopes.includes("riff.read")) {
    return Response.json({ error: "insufficient_scope" }, { status: 403, headers: { "www-authenticate": `Bearer error="insufficient_scope", scope="riff.read", resource_metadata="${metadata}"`, "cache-control": "no-store" } });
  }
  const fromCaller = await mcp.rateLimit?.take("mcp_caller", { ip: meta.ip, caller });
  if (fromCaller && !fromCaller.ok) return tooManyRequests(fromCaller.retryAfterSec);
  const above = s.deployment.mcpConfirmAboveMicroUsd;
  // Jobs started from another app follow the caller's own Models level and Quality, as in Riff itself.
  const own = await servicesFor({ id: caller.userId });
  const handle = rt.createMcpHandler({
    ownerId: caller.userId,
    dataDir: s.dataDir,
    repository: own.repository,
    queue: own.jobQueue,
    settings: own.settings,
    deployment: s.deployment,
    usage: s.usage,
    canSpend: () => caller.scopes.includes("riff.spend"),
    cap: { claim: (key, upTo) => mcp.access.claimSpend(caller, key, upTo), release: (key) => mcp.access.releaseSpend(caller, key), dailyCapMicroUsd: caller.dailyCapMicroUsd },
    ...(above === null ? {} : { confirm: { secret: mcp.confirmSecret, aboveMicroUsd: above, now: () => Date.now() } }),
    spend: { secrets: s.secrets, gates: s.gates, ledger: s.ledger, storage: s.getStorage(), log: s.log, hash: rt.nodeSha256 },
  });
  return rt.serveMcpHttp(req, { allowedOrigins: mcp.allowedOrigins, serverInfo: { name: "riff", version: "1" }, handle: (msg) => handle(msg) });
}

/** The authorization server's metadata (RFC 8414; also served for OpenID discovery) or the endpoint's resource metadata. */
export async function oauthMetadata(kind: "authorization-server" | "protected-resource"): Promise<unknown> {
  const { auth } = await mcpServices();
  return kind === "authorization-server" ? auth.authorizationServerMetadata() : auth.protectedResourceMetadata();
}

/** The client's own credentials, from HTTP Basic or the form, for a client that has a secret. Most apps here have none. */
function clientAuthOf(req: Request, form: URLSearchParams): { id: string; secret: string } | null {
  const basic = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(req.headers.get("authorization")?.trim() ?? "");
  if (basic) {
    const [id, secret] = Buffer.from(basic[1]!, "base64").toString("utf8").split(":");
    if (id && secret) return { id: decodeURIComponent(id), secret: decodeURIComponent(secret) };
  }
  const id = form.get("client_id");
  const secret = form.get("client_secret");
  return id && secret ? { id, secret } : null;
}

/** The token, revocation and registration endpoints. Each reads a small body and answers exactly as the server says. */
export async function oauthEndpoint(endpoint: "token" | "revoke" | "register", req: Request, meta: { ip: string }): Promise<Response> {
  const mcp = (await getServices()).mcp;
  if (!mcp) return Response.json(MCP_NOT_HERE, { status: 404 });
  // Anyone may register an app, so registrations are counted by address.
  if (endpoint === "register") {
    const room = await mcp.rateLimit?.take("register", { ip: meta.ip });
    if (room && !room.ok) return tooManyRequests(room.retryAfterSec);
  }
  const text = await req.text();
  if (text.length > 16 * 1024) return Response.json({ error: "invalid_request", error_description: "The request is too large." }, { status: 413 });
  let answer: import("@riff/core").OAuthAnswer;
  if (endpoint === "register") {
    let body: unknown = null;
    try {
      body = JSON.parse(text);
    } catch {
      return Response.json({ error: "invalid_client_metadata", error_description: "The registration is not JSON." }, { status: 400 });
    }
    answer = await mcp.auth.register(body);
  } else {
    const form = new URLSearchParams(text);
    answer = endpoint === "token" ? await mcp.auth.token(form, clientAuthOf(req, form)) : await mcp.auth.revoke(form, clientAuthOf(req, form));
  }
  const headers = { "cache-control": "no-store", pragma: "no-cache", ...(answer.headers ?? {}) };
  return answer.body === null || answer.body === undefined ? new Response(null, { status: answer.status, headers }) : Response.json(answer.body, { status: answer.status, headers });
}

/** The consent page's question: which app asks, for what. The person is signed in (the proxy sends everyone else to sign-in). */
export async function oauthPending(query: URLSearchParams) {
  const { auth } = await mcpServices();
  await identity.currentUser();
  return auth.checkAuthorize(query);
}

/** The person's answer on the consent page. Allowing makes a code for the app; either way the browser goes back to the app. */
export async function oauthDecide(body: unknown, meta: { ip: string }) {
  const { auth, audit } = await mcpServices();
  const user = await identity.currentUser();
  const fields = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const query = new URLSearchParams(typeof fields.query === "string" ? fields.query.slice(0, 8192) : "");
  const allow = fields.allow === true;
  const scopes = Array.isArray(fields.scopes) ? fields.scopes.filter((v): v is import("@riff/core").McpScope => v === "riff.read" || v === "riff.spend") : ["riff.read" as const];
  const dailyCapMicroUsd = capOf(fields.dailyCapCredits);
  const answer = await auth.decide(user.id, query, { allow, scopes, dailyCapMicroUsd });
  // Connected only when a code went back to the app; a refused request goes back with an error instead.
  if (allow && answer.redirect !== null && new URL(answer.redirect).searchParams.has("code")) await audit?.({ kind: "app_connected", userId: user.id, id: (query.get("client_id") ?? "").slice(0, 200), ip: meta.ip, scopes, dailyCapMicroUsd });
  return answer;
}

/** A daily limit from a form, in whole credits; empty means no limit of its own. */
function capOf(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const credits = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(credits) || credits < 1 || credits > 1_000_000) throw invalidInput("Set the daily limit in whole credits.", "Use a number from 1 to 1,000,000, or leave it empty.");
  return credits * 10_000;
}

/** The person's keys and connected apps, and the changes Settings makes to them. */
export async function runMcpAction(action: string, body: unknown, meta: { ip: string }): Promise<unknown> {
  const { access, audit } = await mcpServices();
  const user = await identity.currentUser();
  const fields = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const id = typeof fields.id === "string" ? fields.id.slice(0, 80) : "";
  switch (action) {
    case "list": {
      const { auth } = await mcpServices();
      const rt = await runtime();
      return { address: auth.resource, clients: rt.mcpRemoteBlocks(auth.resource, "darwin"), keys: await access.listKeys(user.id), apps: await access.listApps(user.id), confirmAboveCredits: deployment.mcpConfirmAboveMicroUsd === null ? null : deployment.mcpConfirmAboveMicroUsd / 10_000 };
    }
    case "create-key": {
      const scopes = fields.spend === true ? (["riff.read", "riff.spend"] as const) : (["riff.read"] as const);
      const made = await access.createKey(user.id, { name: typeof fields.name === "string" ? fields.name : "", scopes, dailyCapMicroUsd: capOf(fields.dailyCapCredits) });
      await audit?.({ kind: "key_created", userId: user.id, id: made.key.id, ip: meta.ip, scopes, dailyCapMicroUsd: made.key.dailyCapMicroUsd });
      return made;
    }
    case "revoke-key": {
      const ok = await access.revokeKey(user.id, id);
      if (ok) await audit?.({ kind: "key_revoked", userId: user.id, id, ip: meta.ip });
      return { ok };
    }
    case "revoke-app": {
      const ok = await access.revokeApp(user.id, id);
      if (ok) await audit?.({ kind: "app_revoked", userId: user.id, id, ip: meta.ip });
      return { ok };
    }
    case "set-cap": {
      const dailyCapMicroUsd = capOf(fields.dailyCapCredits);
      const ok = await access.setDailyCap(user.id, id, dailyCapMicroUsd);
      if (ok) await audit?.({ kind: "limit_changed", userId: user.id, id, ip: meta.ip, dailyCapMicroUsd });
      return { ok };
    }
    default:
      throw new RiffError("not_found", "That action does not exist.", "Reload the page.");
  }
}

/** The signed-in person's email choices, for Settings. */
export async function readEmailChoices(): Promise<EmailChoices> {
  const engagement = await engagementService();
  return engagement.emailChoices((await identity.currentUser()).id);
}

/** An email's unsubscribe link or the mail client's one-click request. No session: the token says whose and which kind. */
export async function unsubscribeEmail(token: string): Promise<Unsubscribed | null> {
  return (await engagementService()).unsubscribe(token);
}

/** An email was opened, or one of its links followed: recorded, and the link's own address returned. */
export async function emailOpened(token: string): Promise<void> {
  await (await engagementService()).opened(token);
}

export async function emailClicked(token: string, link: number): Promise<EmailClick> {
  return (await engagementService()).clicked(token, link);
}

/** The email service's report of a bounce or complaint, passed on exactly as it came: the service checks its signature. */
export async function receiveMailEvent(body: string, headers: { get(name: string): string | null }): Promise<{ status: number }> {
  return (await engagementService()).mailEvent(body, headers);
}

/**
 * A provider's report that a request has finished, passed on exactly as it came: the service checks its signature and
 * wakes the call waiting on it. A build whose calls poll has none: its proxy answers 404 first.
 */
export async function receiveProviderEvent(provider: string, body: Uint8Array, headers: { get(name: string): string | null }): Promise<{ status: number }> {
  const events = (await getServices()).providerEvents;
  if (!events) return { status: 404 };
  return events.receive(provider, body, headers);
}

/** The signed-in person, or null for a visitor. */
async function signedInUser(): Promise<User | null> {
  try {
    return await identity.currentUser();
  } catch (e) {
    if (isRiffError(e) && e.code === "unauthorized") return null;
    throw e;
  }
}

function notHere(): RiffError {
  return new RiffError("not_found", "This is not part of this version of Riff.", "Use the tools shown in the menu.");
}

/** A failed job of the signed-in person, as a report: built from the job itself, with the prompt and pictures only when asked. */
async function failedJobReport(jobId: string, includePrompt: boolean) {
  const user = await identity.currentUser();
  const s = await servicesFor(user);
  const job = await s.jobQueue.get(jobId);
  if (!job || job.ownerId !== user.id) throw new RiffError("not_found", "That job was not found.", "Reload the page.");
  if (job.status !== "failed") throw invalidInput("Only a failed job can be reported.", "Reload the page.");
  return { user, report: buildFailureReport(job, { includePrompt }), support: s.support };
}

/**
 * The report of a failed job, for the free app to copy or open as a filled-in issue (nothing is sent by itself). The page
 * adds what the person wrote, so their words never travel in an address.
 */
export async function readFailureReport(jobId: string, includePrompt: boolean): Promise<{ report: FailureReport }> {
  const { report } = await failedJobReport(jobId, includePrompt);
  return { report };
}

/** Sends a failed job to the support inbox as a ticket with the job attached, once per job. */
export async function sendFailureReport(jobId: string, includePrompt: boolean, note: unknown): Promise<{ status: "sent" | "already-sent"; ref: string }> {
  const { user, report, support } = await failedJobReport(jobId, includePrompt);
  if (!support) throw notHere();
  const words = typeof note === "string" ? note.trim().slice(0, MAX_FAILURE_NOTE) : "";
  return support.sendFailure(user.id, report, words || null);
}

/** Reports an Explore work (the Terms' report button): a reason and an optional note, a ticket with a confirmation email. */
export async function reportContent(body: unknown): Promise<{ ref: string }> {
  const s = await getServices();
  if (!s.support) throw notHere();
  const user = await identity.currentUser();
  const row = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const work = typeof row.workId === "string" ? workById(row.workId) : null;
  if (!work) throw invalidInput("That work was not found.", "Reload the page.");
  if (!isContentReportReason(row.reason)) throw invalidInput("Choose why you're reporting it.", "Pick a reason and try again.");
  const note = typeof row.note === "string" ? row.note.trim().slice(0, MAX_REPORT_NOTE) : "";
  return s.support.reportContent(user.id, { workId: work.id, title: work.title, reason: row.reason, note: note || null });
}

/**
 * What the contact page needs: the signed-in person's address to fill in, and the bot check for a visitor (someone signed
 * in passed one to sign in). Null where there is no support inbox.
 */
export async function contactOptions(token: string | null, pass: string | null): Promise<{ email: string | null; botCheck: BotCheckWidget | null } | null> {
  const services = await getServices();
  if (!services.support) return null;
  const account = services.accounts && token ? await services.accounts.accountSettings(token) : null;
  if (account) return { email: account.email, botCheck: null };
  const botCheck = services.accounts && deployment.botCheck !== "none" ? await services.accounts.botCheckFor(pass) : null;
  return { email: null, botCheck };
}

/**
 * A message from the contact page, as a ticket. A visitor passes the bot check first; someone signed in is linked to
 * their account. Every field is bounded here before it reaches the inbox, which keeps the daily share.
 */
export async function sendContact(body: unknown, meta: BotCheckInput): Promise<{ ref: string; pass: BotPass | null }> {
  const s = await getServices();
  if (!s.support) throw notHere();
  const row = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const email = typeof row.email === "string" ? row.email.trim().toLowerCase() : "";
  if (!looksLikeEmail(email)) throw invalidInput("Enter an email address we can reply to.", "Check it and try again.");
  if (!isContactTopic(row.topic)) throw invalidInput("Choose what it's about.", "Pick a topic and try again.");
  const message = typeof row.message === "string" ? row.message.trim() : "";
  if (!message) throw invalidInput("Write a message.", "Tell us what you need.");
  if (message.length > MAX_CONTACT_MESSAGE) throw invalidInput("That message is too long.", `Keep it under ${MAX_CONTACT_MESSAGE.toLocaleString("en-US")} characters.`);
  // A job id or an https link, checked before it is kept: nothing else reaches the ticket or the admin's screen.
  const parsed = parseContactLink(row.link);
  if (!parsed.ok) throw invalidInput(parsed.message, parsed.hint);
  const link = contactLinkText(parsed.value) ?? "";
  const user = await signedInUser();
  let pass: BotPass | null = null;
  if (!user && s.accounts) pass = await passBotCheck(s.accounts, meta, email);
  const { ref } = await s.support.contact({ accountId: user?.id ?? null, email, topic: row.topic, message, link: link || null, ip: meta.ip });
  return { ref, pass };
}
