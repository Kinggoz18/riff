import { invalidInput } from "./errors.js";
import type { BudgetCaps, CapKind } from "./paid/budget.js";
import type { SavedVoice } from "./voice/saved-voice.js";
import type { Json } from "./json.js";
import type { Id, MicroUsd, ProjectWorld } from "./types.js";

/**
 * The smaller stores the runtime keeps beside the Repository: call holds, the agent log, approvals, quality scores, tags,
 * saved voices, recipes and extension data. Each one is an interface so the same steps run on any database; the contract
 * suites in `contracts/stores.contract.ts` say what every implementation must do.
 */

export type ReservationState = "held" | "settled" | "released";

/** One held, settled or released model call, counted against the job's and the project's call caps. */
export type Reservation = {
  id: Id;
  jobId: Id;
  projectId: Id | null;
  units: number;
  kind: CapKind;
  provider: string | null;
  settledMicroUsd: MicroUsd | null;
  predictionId: string | null;
  state: ReservationState;
  createdAt: number;
  settledAt: number | null;
};

/**
 * Holds a call before it is made, so the call caps are never passed.
 *
 * Contract:
 * - reserve counts the held and settled units of its kind for the job and for the project (a variant project counts
 *   against the project it was made from, `world.variantOf`), and rejects with RiffError "budget" when one more would pass
 *   a cap; otherwise it stores a held reservation of 1 unit and returns it. Two reserves at once never both pass a cap that
 *   only one fits under.
 * - settle and release change only a held reservation; anything else is left as it is.
 * - releaseHeldForJob releases every held reservation of the job and returns how many.
 * - clearProject releases the project's held and settled reservations, so its caps start again.
 * - openCount counts held and settled units of a kind, for a job, a project, or both.
 * - A call (kind "call") says what it can cost at most, by its model's listed price, in `upToMicroUsd` (null when the model
 *   lists no price). A ledger where people pay from a balance (`deployment.credits` is "prepaid") holds that sum on the
 *   job owner's balance in the same step as the reservation, refuses a call it cannot price or the balance cannot cover,
 *   and gives the sum back when the call is released. The free app's ledger keeps the figure with the reservation.
 * - `model` is the model's id at `provider`, for a ledger that treats some models apart (the online service's free
 *   images); a ledger that does not ignores it.
 * - `atDefaultSize` says whether a picture call is at its model's default size or smaller (`atDefaultImageSize`), for a
 *   ledger that covers only default-size pictures as free; absent for any other call, and ignored by a ledger that does not.
 */
export interface CallLedger {
  openCount(scope: { jobId?: Id; projectId?: Id | null; kind: CapKind }): Promise<number>;
  reserve(opts: { jobId: Id; projectId: Id | null; kind?: CapKind; caps: BudgetCaps; provider?: string | null; model?: string | null; upToMicroUsd?: MicroUsd | null; atDefaultSize?: boolean }): Promise<Reservation>;
  settle(id: Id, costMicroUsd: MicroUsd, predictionId: string): Promise<void>;
  release(id: Id): Promise<void>;
  releaseHeldForJob(jobId: Id): Promise<number>;
  /** Held reservations of every owner, oldest first, at most `limit` (default 500). */
  listHeld(limit?: number): Promise<Reservation[]>;
  get(id: Id): Promise<Reservation | null>;
  clearProject(projectId: Id): Promise<void>;
}

export type AgentActor = "planner" | "runner" | "qa" | "chain" | "user";

export type AgentLogRow = {
  id: number;
  jobId: Id | null;
  projectId: Id | null;
  actor: AgentActor;
  action: string;
  stage: string | null;
  detail: Json;
  createdAt: number;
};

export type AgentLogEntry = { jobId?: Id | null; projectId?: Id | null; actor: AgentActor; action: string; stage?: string | null; detail?: Json };

/**
 * What the runner and its helpers did, step by step, for diagnosis. Holds job ids and short details, never prompts or keys.
 *
 * Contract:
 * - append checks the detail is plain JSON (RiffError "invalid_input" otherwise, thrown at once) and records the entry. It
 *   returns at once and never rejects later: a write that fails is reported on the console, because a lost log line must
 *   never stop a job. `flush` resolves once every earlier append is written.
 * - list returns a job's entries in the order they were appended.
 */
export interface AgentLog {
  append(entry: AgentLogEntry): void;
  flush(): Promise<void>;
  list(jobId: Id): Promise<AgentLogRow[]>;
}

/**
 * Approvals a person gave to one exact artifact (by its sha256) at a named gate of a job.
 *
 * Contract: approve replaces the job's approval at that gate; approvedSha returns it or null; valid is true only for the
 * approved sha.
 */
export interface Gates {
  approve(jobId: Id, gate: string, artifactSha256: string): Promise<void>;
  approvedSha(jobId: Id, gate: string): Promise<string | null>;
  valid(jobId: Id, gate: string, artifactSha256: string): Promise<boolean>;
}

export type QaScoreStatus = "pass" | "fail" | "held" | "approved" | "unreadable" | "capped";

export type QaScoreRow = {
  id: string;
  generationId: string;
  shotId: string | null;
  take: number;
  identity: number;
  style: number;
  motion: number;
  status: QaScoreStatus;
  jobId: string | null;
  createdAt: string;
};

/**
 * Quality scores of takes, and the person's approval of a take.
 *
 * Contract:
 * - save upserts by id (scores, status and job change; the generation, shot, take and time stay) and returns the row.
 * - latestForGeneration is the highest take (then id); latestForShot the newest (createdAt, then id); null when none.
 * - approveTake and takeApproved are the "use-take" gate of `Gates` for that job.
 */
export interface QaScores {
  approveTake(jobId: string, sha: string): Promise<void>;
  takeApproved(jobId: string, sha: string): Promise<boolean>;
  save(row: QaScoreRow): Promise<QaScoreRow>;
  get(id: string): Promise<QaScoreRow | null>;
  latestForGeneration(generationId: string): Promise<QaScoreRow | null>;
  latestForShot(shotId: string): Promise<QaScoreRow | null>;
  /** The store's clock, as an ISO time, for rows the caller is about to save. */
  now(): string;
}

/**
 * Lowercase search tags on assets.
 *
 * Contract: replace sets an asset's tags exactly (in one step) and returns them; lists are in tag order; listForAssets has
 * an entry, possibly empty, for every id asked; searchAssetIds finds the owner's assets with a tag containing the query
 * (case-insensitive), in asset id order, and never another owner's.
 */
export interface AssetTags {
  replace(assetId: string, tags: string[]): Promise<string[]>;
  listForAsset(assetId: string): Promise<string[]>;
  listForAssets(assetIds: string[]): Promise<Map<string, string[]>>;
  searchAssetIds(ownerId: string, query: string): Promise<string[]>;
}

/**
 * The saved voices of cast members, by Library person. See `SavedVoice`.
 *
 * Contract: get and delete only ever see the owner's own voice; save stamps updatedAt from the store's clock and returns
 * the voice; remember adds one provider voice id to a saved voice (null when there is none).
 */
export interface SavedVoices {
  get(ownerId: string, key: string): Promise<SavedVoice | null>;
  save(voice: Omit<SavedVoice, "updatedAt">): Promise<SavedVoice>;
  remember(ownerId: string, key: string, endpoint: string, voiceId: string): Promise<SavedVoice | null>;
  delete(ownerId: string, key: string): Promise<void>;
}

export type RecipeRow = {
  id: string;
  ownerId: string;
  name: string;
  format: string;
  parentId: string | null;
  world: ProjectWorld;
  createdAt: string;
  updatedAt: string;
};

/**
 * Saved Planner recipes.
 *
 * Contract: save trims the name (1 to 80 characters, RiffError "invalid_input" otherwise), keeps createdAt on update and
 * returns the stored row; list is the owner's, newest updatedAt first (then id); delete is idempotent.
 */
export interface Recipes {
  list(ownerId: string): Promise<RecipeRow[]>;
  get(id: string): Promise<RecipeRow | null>;
  save(row: RecipeRow): Promise<RecipeRow>;
  delete(id: string): Promise<void>;
}

/** Per extension: 5 MB in total, 10,000 rows, 64 KB a value. A runaway extension cannot fill the database. */
export const EXTENSION_LIMITS = { totalBytes: 5 * 1024 * 1024, rows: 10_000, valueBytes: 64 * 1024, keyChars: 200 } as const;

/**
 * What a provider extension keeps between calls. Every call is bound to the extension's own id, so an extension reaches
 * nothing but its own rows.
 *
 * Contract: collection names are 1 to 40 of a-z 0-9 _ - starting with a letter or digit, keys 1 to 200 characters
 * (RiffError "invalid_input" otherwise). set refuses a value over `valueBytes`, a new row past `rows`, and a write that
 * would pass `totalBytes`. list is in key order after `after`, filtered by `prefix`, at most 200 (default 50), with `next`
 * set when more remain. purge removes every row of the extension and returns how many.
 */
export interface ExtensionData {
  get(extensionId: string, collection: unknown, key: unknown): Promise<unknown>;
  set(extensionId: string, collection: unknown, key: unknown, value: unknown): Promise<{ ok: true }>;
  delete(extensionId: string, collection: unknown, key: unknown): Promise<{ deleted: boolean }>;
  list(extensionId: string, collection: unknown, opts?: { prefix?: unknown; after?: unknown; limit?: unknown }): Promise<{ items: Array<{ key: string; value: unknown }>; next: string | null }>;
  purge(extensionId: string): Promise<number>;
  /** How many rows and bytes the extension keeps. */
  usage(extensionId: string): Promise<{ rows: number; bytes: number }>;
}

/**
 * Provider keys and other secrets, by name. Reads are synchronous: a key is read many times while a job runs.
 *
 * Contract: get and getText return null for a missing name; set and delete change one name. A store that cannot be
 * written (the server's environment) rejects set and delete with RiffError "unsupported".
 */
export interface Secrets {
  set(label: string, plain: Uint8Array): void;
  get(label: string): Uint8Array | null;
  getText(name: string): string | null;
  last4(name: string): string | null;
  delete(label: string): void;
}

/**
 * A person's own choices, never shared with anyone else: the project they have open, the theme they picked, and, where the
 * service owns the shared settings, their Models level and Quality (`person-choices.ts`).
 */
export const PREFERENCE_KEYS = ["activeProjectId", "theme", "modelTier", "qaMode"] as const;
export type PreferenceKey = (typeof PREFERENCE_KEYS)[number];

/**
 * A person's own choices, kept apart from the shared settings so one person's choice never changes another's.
 *
 * Contract: get returns the owner's last set value for the key, or null; set with null clears it; one owner's values are
 * never seen by another. Values are 1 to 200 characters (RiffError "invalid_input" otherwise).
 */
export interface Preferences {
  get(ownerId: Id, key: PreferenceKey): Promise<string | null>;
  set(ownerId: Id, key: PreferenceKey, value: string | null): Promise<void>;
}

/** Shared check so every Preferences store refuses the same values. */
export function assertPreferenceValue(value: string | null): void {
  if (value !== null && (typeof value !== "string" || value.length < 1 || value.length > 200)) {
    throw invalidInput("That choice could not be saved.", "Reload the page and try again.");
  }
}

/**
 * Where saved settings live: JSON values by key. Reads are synchronous because settings are read on almost every step.
 *
 * Contract: get returns what the last set stored for the key (deep-equal), or null; set replaces it.
 */
export interface SettingsBackend {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
}
