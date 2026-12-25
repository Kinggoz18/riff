import {
  assertBudgetCaps,
  assertJson,
  DEFAULT_BUDGET,
  DRAFT_TAKES_MAX,
  encodeRolePick,
  invalidInput,
  MODEL_ROLES,
  parseModelRoster,
  parseRolePick,
  type ModelRoster,
  type BudgetCaps,
  type ModelRole, DEFAULT_RECAST_MODEL, isRecastModelKey, type RecastModelKey,
  DEFAULT_APPEARANCE_CHOICE, LOCAL, CHOICE_DEFAULTS_KEY, parseChoiceDefaults, type ChoiceDefaults, type PersonChoices, RiffError, recastModelIn, recastModelsFor, type Deployment, type SettingsBackend, HOME_BACKDROP_KEY, parseHomeBackdrop, BOTH_PROVIDERS_KEY, PROVIDER_TROUBLE_KEY, parseProviderTrouble, ACTIVE_PROVIDERS, joinRosters, modelName, personChoices, type HomeBackdropId,
  ACTIVE_PROVIDER_KEY, activeProviderFor, isActiveProvider, type ActiveProvider } from "@riff/core";
import type { AppDatabase } from "../db/database.js";
import { chosenSetting, scopedChoices } from "./choice-scope.js";

export type ModelRoles = Record<ModelRole, string>;

export type StorageSettings =
  | { kind: "local"; localDir: string }
  | { kind: "s3"; bucket: string; region: string; endpoint: string; pathStyle: boolean };

function emptyRoles(): ModelRoles {
  const out = {} as ModelRoles;
  for (const role of MODEL_ROLES) out[role] = "";
  return out;
}

export const DEFAULT_ROLES: ModelRoles = emptyRoles();
export const DEFAULT_STORAGE: StorageSettings = { kind: "local", localDir: "files" };
export const DEFAULT_RETENTION_DAYS = 14;

export type RoutingMode = "settings" | "auto";
/** `checkEveryDraft`: a draft with no cast or style pictures is checked too (motion, realism, what was asked, free local measures). */
/** `draftTakes`: how many drafts of a Planner shot are made at once; the checks keep the best (1 to DRAFT_TAKES_MAX). `trimDeadTime`: cut a take's still head and tail from the Planner cut. */
export type QaSettings = { floor: number; maxReshoots: number; autoReshoot: boolean; gateMotion: boolean; checkEveryDraft: boolean; draftTakes: number; trimDeadTime: boolean; planInPasses: boolean; /** One review call after planning. On unless switched off. */ planReview: boolean; /** One look at each Planner picture after it is made. On unless switched off. */ pictureCheck: boolean; measureFixes: boolean };
export const DEFAULT_QA: QaSettings = { floor: 70, maxReshoots: 2, autoReshoot: false, gateMotion: false, checkEveryDraft: true, draftTakes: 1, trimDeadTime: true, planInPasses: false, planReview: true, pictureCheck: true, measureFixes: false };

/**
 * How careful Riff is, as one choice. Careful turns every check on (each costs checking calls, shown in the price);
 * Fast turns them off. Cutting a still start or end from the cut is free and stays on in both.
 */
export type { QaMode } from "@riff/core";
type QaMode = import("@riff/core").QaMode;
const QA_CHECKS = ["autoReshoot", "gateMotion", "checkEveryDraft", "planInPasses", "planReview", "pictureCheck", "measureFixes"] as const;
/** The switches one choice sets. The switches themselves are what is saved, so settings saved before the choice existed keep working. */
export function qaForMode(mode: QaMode): Pick<QaSettings, (typeof QA_CHECKS)[number] | "trimDeadTime"> & { autoRetry: boolean } {
  const on = mode === "careful";
  return { autoReshoot: on, gateMotion: on, checkEveryDraft: on, planInPasses: on, planReview: on, pictureCheck: on, measureFixes: on, trimDeadTime: true, autoRetry: on };
}
/**
 * Which choice the saved switches amount to: "own" is a mix saved before the choice existed. A switch the deployment fixes
 * (automatic reshoots online) is compared as the deployment sets it, so Careful still reads as Careful there.
 */
export function qaModeOf(qa: QaSettings, recast: Pick<RecastSettings, "autoRetry">, deployment: Deployment = LOCAL): QaMode | "own" {
  for (const mode of ["careful", "fast"] as const) {
    const want = { ...qaForMode(mode) };
    want.autoReshoot &&= deployment.autoReshoots;
    if (QA_CHECKS.every((key) => qa[key] === want[key]) && recast.autoRetry === want.autoRetry) return mode;
  }
  return "own";
}

export type RecastSettings = { motionGuide: "fast" | "advanced" | "advanced-face"; autoRetry: boolean; /** The video model Recast runs on. */ videoModel: RecastModelKey };
export const DEFAULT_RECAST: RecastSettings = { motionGuide: "fast", autoRetry: false, videoModel: DEFAULT_RECAST_MODEL };

export function assertRetentionDays(n: number): void {
  if (!Number.isInteger(n) || n < 1 || n > 3650) throw invalidInput("The retention window is not valid.", "Use 1 to 3650 days.");
}

function parseRoles(raw: Partial<ModelRoles> | null | undefined): ModelRoles {
  const next = { ...DEFAULT_ROLES };
  if (!raw) return next;
  for (const role of MODEL_ROLES) {
    const v = raw[role];
    if (typeof v === "string" && v) {
      const pick = parseRolePick(v);
      next[role] = pick ? encodeRolePick(pick.provider, pick.id) : "";
    }
  }
  return next;
}

function intCap(raw: unknown, fallback: number): number {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 0 ? raw : fallback;
}

export function parseBudget(raw: Partial<BudgetCaps> | Record<string, unknown> | null | undefined): BudgetCaps {
  const caps: BudgetCaps = {
    perJobCalls: intCap(raw && "perJobCalls" in raw ? raw.perJobCalls : undefined, DEFAULT_BUDGET.perJobCalls),
    perProjectCalls: intCap(raw && "perProjectCalls" in raw ? raw.perProjectCalls : undefined, DEFAULT_BUDGET.perProjectCalls),
    perJobRetries: intCap(raw && "perJobRetries" in raw ? raw.perJobRetries : undefined, DEFAULT_BUDGET.perJobRetries),
    perProjectRetries: intCap(raw && "perProjectRetries" in raw ? raw.perProjectRetries : undefined, DEFAULT_BUDGET.perProjectRetries),
  };
  assertBudgetCaps(caps);
  return caps;
}

/** Settings in the local database's `settings` table. */
export class SqliteSettingsBackend implements SettingsBackend {
  constructor(private readonly db: AppDatabase) {}

  get(key: string): unknown {
    const row = this.db.prepare("SELECT value_json FROM settings WHERE key = ?").get(key) as { value_json: string } | undefined;
    return row ? (JSON.parse(row.value_json) as unknown) : null;
  }

  set(key: string, value: unknown): void {
    this.db
      .prepare(
        `INSERT INTO settings (key, value_json) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json`,
      )
      .run(key, JSON.stringify(value));
  }
}

/** JSON settings keyed by name, read through typed getters with their defaults. */
export class SettingsStore {
  private readonly backend: SettingsBackend;

  /**
   * The deployment decides which saved values apply: a fixed call cap, no automatic reshoots, the Recast models it offers.
   * Pass the local database, or any other place settings live.
   */
  /** A person's own Models level and Quality, laid over the shared settings (`withChoices`); null reads them as saved. */
  private choices: PersonChoices | null = null;

  constructor(backend: AppDatabase | SettingsBackend, readonly deployment: Deployment = LOCAL) {
    this.backend = "prepare" in backend ? new SqliteSettingsBackend(backend) : backend;
  }

  /**
   * The same settings as one person sees them, where the service owns the shared settings: each role's model and the checks
   * follow that person's choices (`chosenSetting`). Inside a job queued with choices, every store reads them anyway.
   */
  withChoices(choices: PersonChoices | null): SettingsStore {
    const next = new SettingsStore(this.backend, this.deployment);
    next.choices = choices;
    return next;
  }

  /** The choices this store reads with: its own, else those of the job running here, else none. */
  activeChoices(): PersonChoices | null {
    return this.choices ?? scopedChoices();
  }

  get<T>(key: string): T | null {
    const raw = (this.backend.get(key) as T | null | undefined) ?? null;
    const choices = this.activeChoices();
    // Where the service runs on one active provider, a job reads with the provider it was stamped with, else the one
    // active now, so its models, roster and level picks all come from that provider.
    const provider = this.deployment.providerChoice === "service" ? (choices?.provider ?? activeProviderFor(this.deployment, this.backend.get(ACTIVE_PROVIDER_KEY))) : null;
    return choices || provider ? ((chosenSetting(key, raw, choices, (other) => this.backend.get(other), provider) as T | null) ?? null) : raw;
  }

  /**
   * The provider new work runs on, where the service runs every job on one (`deployment.providerChoice` "service"):
   * inside a job, the one it was stamped with; otherwise the one saved. Null where the person's keys choose, or none is saved.
   */
  getActiveProvider(): ActiveProvider | null {
    return activeProviderFor(this.deployment, this.get<unknown>(ACTIVE_PROVIDER_KEY));
  }

  /** Whether people may pick models of either provider here (`BOTH_PROVIDERS_KEY`), with the main one still running the rest. */
  offersBoth(): boolean {
    return this.deployment.providerChoice === "service" && this.backend.get(BOTH_PROVIDERS_KEY) === true;
  }

  /** Whether a provider is not answering just now, while the other one is. With both quiet it is Riff's own connection. */
  isDown(provider: ActiveProvider, now = Date.now()): boolean {
    if (!this.offersBoth()) return false;
    const trouble = parseProviderTrouble(this.backend.get(PROVIDER_TROUBLE_KEY));
    return (trouble[provider] ?? 0) > now && ACTIVE_PROVIDERS.some((other) => other !== provider && (trouble[other] ?? 0) <= now);
  }

  /** The provider new work nobody picked a model for runs on: the active one, or the other while that one is down. */
  getWorkingProvider(now = Date.now()): ActiveProvider | null {
    const active = this.getActiveProvider();
    return active && this.isDown(active, now) ? ACTIVE_PROVIDERS.find((other) => other !== active)! : active;
  }

  /** These settings for work on `provider`: its models, its roster, and the stamp its jobs carry. */
  onProvider(provider: ActiveProvider): SettingsStore {
    const choices = this.activeChoices();
    return this.withChoices({ ...(choices ?? personChoices({ tier: null, qa: null }, this.getChoiceDefaults())), provider });
  }

  /**
   * The models people may pick from: the main provider's roster and, where both are offered, the other's models that the main
   * one does not have. For lists only: what may run is checked against the roster of the provider the job runs on.
   */
  getOfferedRoster(): ModelRoster | null {
    const main = this.getModelRoster(), now = this.getActiveProvider();
    if (!main || !now || !this.offersBoth()) return main;
    const other = ACTIVE_PROVIDERS.find((provider) => provider !== now)!;
    const theirs = this.onProvider(other).getModelRoster();
    return theirs ? joinRosters(main, theirs, (pick) => modelName(this.deployment, parseRolePick(pick) ?? { id: pick })) : main;
  }

  /** What the service gives people who have not chosen, and whether Careful is offered (`person-choices.ts`). */
  getChoiceDefaults(): ChoiceDefaults {
    return parseChoiceDefaults(this.backend.get(CHOICE_DEFAULTS_KEY));
  }

  /** The moving background behind Home (`home-backdrop.ts`): the default, or the one a service's admin chose for everyone. */
  getHomeBackdrop(): HomeBackdropId {
    return parseHomeBackdrop(this.backend.get(HOME_BACKDROP_KEY));
  }

  set(key: string, value: unknown): void {
    assertJson(value, "The settings value");
    this.assertEditionAllows(key, value);
    this.backend.set(key, value);
  }

  getOnboarded(): boolean {
    return this.get<boolean>("onboarded") === true;
  }

  getRetentionDays(): number {
    const n = this.get<number>("retentionDays");
    return typeof n === "number" && Number.isInteger(n) ? n : DEFAULT_RETENTION_DAYS;
  }

  getStorage(): StorageSettings {
    return this.get<StorageSettings>("storage") ?? DEFAULT_STORAGE;
  }

  /** The service's model roster, where a service chooses the models (`ModelRoster`); null in the free app. */
  getModelRoster(): ModelRoster | null {
    return parseModelRoster(this.get<unknown>("modelRoster"));
  }

  /** Each role's model: the saved pick, or the one model this deployment looks at pictures and clips with (`deployment.checks`). */
  getModelRoles(): ModelRoles {
    const roles = parseRoles(this.get<Partial<ModelRoles>>("modelRoles")), checks = this.deployment.checks;
    if (checks === "by-level") return roles;
    const pick = encodeRolePick(checks.provider, checks.id);
    return { ...roles, qaVision: pick, describe: pick };
  }

  /**
   * The role picks a film's own planning runs with: the level's, with the one planner this deployment plans every film on
   * where it names one (`deployment.filmPlanner`).
   */
  getFilmRoles(): ModelRoles {
    const film = this.deployment.filmPlanner;
    return film === "by-level" ? this.getModelRoles() : { ...this.getModelRoles(), planner: encodeRolePick(film.provider, film.id) };
  }

  getBudget(): BudgetCaps {
    if (this.deployment.budget !== "settings") return { ...this.deployment.budget };
    return parseBudget(this.get<Partial<BudgetCaps>>("budget"));
  }

  /** Values this deployment fixes are refused, so a stale form or an old API call cannot save them. */
  private assertEditionAllows(key: string, value: unknown): void {
    if (key === ACTIVE_PROVIDER_KEY && this.deployment.providerChoice !== "service") {
      throw new RiffError("unsupported", "The provider follows your keys in this version of Riff.", "Nothing to change here.");
    }
    if (key === ACTIVE_PROVIDER_KEY && !isActiveProvider(value)) {
      throw new RiffError("invalid_input", "That provider cannot run this service.", "Choose fal or replicate.");
    }
    if (key === "budget" && this.deployment.budget !== "settings") {
      throw new RiffError("unsupported", "The call caps are fixed in this version of Riff.", "Nothing to change here.");
    }
    if (key === "recast" && value && typeof value === "object") {
      const model = (value as { videoModel?: unknown }).videoModel;
      if (isRecastModelKey(model) && !recastModelsFor(this.deployment).includes(model)) {
        throw new RiffError("unsupported", "That Recast model is not part of this version of Riff.", "Pick one of the models listed.");
      }
    }
  }

  getQa(): QaSettings {
    const raw = this.get<Partial<QaSettings>>("qa");
    const floor = typeof raw?.floor === "number" && Number.isInteger(raw.floor) ? raw.floor : DEFAULT_QA.floor;
    const maxReshoots =
      typeof raw?.maxReshoots === "number" && Number.isInteger(raw.maxReshoots) ? raw.maxReshoots : DEFAULT_QA.maxReshoots;
    return {
      floor: Math.min(100, Math.max(0, floor)),
      maxReshoots: Math.min(8, Math.max(0, maxReshoots)),
      autoReshoot: this.deployment.autoReshoots && raw?.autoReshoot === true,
      gateMotion: raw?.gateMotion === true,
      checkEveryDraft: typeof raw?.checkEveryDraft === "boolean" ? raw.checkEveryDraft : DEFAULT_QA.checkEveryDraft,
      trimDeadTime: typeof raw?.trimDeadTime === "boolean" ? raw.trimDeadTime : DEFAULT_QA.trimDeadTime,
      planInPasses: raw?.planInPasses === true,
      planReview: raw?.planReview !== false,
      pictureCheck: raw?.pictureCheck !== false,
      measureFixes: raw?.measureFixes === true,
      draftTakes: typeof raw?.draftTakes === "number" && Number.isInteger(raw.draftTakes) ? Math.min(DRAFT_TAKES_MAX, Math.max(1, raw.draftTakes)) : DEFAULT_QA.draftTakes,
    };
  }

  getRecast(): RecastSettings {
    const raw = this.get<Partial<RecastSettings>>("recast");
    const guide = raw?.motionGuide;
    return {
      motionGuide: guide === "advanced" || guide === "advanced-face" ? guide : DEFAULT_RECAST.motionGuide,
      autoRetry: raw?.autoRetry === true,
      videoModel: recastModelIn(this.deployment, isRecastModelKey(raw?.videoModel) ? raw.videoModel : DEFAULT_RECAST.videoModel),
    };
  }

  /** "settings" keeps the role picks; "auto" lets the router choose for Generate and Planner. */
  getRoutingMode(): RoutingMode {
    return this.get<string>("routingMode") === "auto" ? "auto" : "settings";
  }

  /** The chosen theme's id, or "system" to follow the device; dark when unset. */
  getTheme(): string {
    const raw = this.get<unknown>("theme");
    return typeof raw === "string" && raw ? raw : DEFAULT_APPEARANCE_CHOICE;
  }

  /** Ids of the provider extensions the person has turned on. */
  getEnabledProviderExtensions(): string[] | null {
    const raw = this.get<unknown>("enabledProviderExtensions");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : null;
  }

  /** Bundled extensions the person removed. They are not put back at start; "Restore defaults" clears this. */
  getRemovedBundledExtensions(): string[] {
    const raw = this.get<unknown>("removedBundledExtensions");
    return Array.isArray(raw) ? raw.filter((id): id is string => typeof id === "string") : [];
  }

  /** Other apps may start paid jobs through the local MCP server only while this is on. */
  getMcpSpend(): boolean {
    return this.get<boolean>("mcpSpend") === true;
  }

  getAutoTagNewItems(): boolean {
    return this.get<boolean>("autoTagNewItems") !== false;
  }
}
