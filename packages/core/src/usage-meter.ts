import { invalidInput } from "./errors.js";
import type { Id, IsoTime, MicroUsd, Page, PageRequest, UsageEntry } from "./types.js";
import type { SettleOutcome } from "./usage/settle.js";

/** A new charge. The provider's bill (`billing`) is never known at record time: it arrives when the cost settles. */
export type NewUsageEntry = Omit<UsageEntry, "id" | "at" | "billing">;

/**
 * Records what each model call cost. Display only: it never blocks or limits spending.
 *
 * Contract:
 * - record stores the entry with a new id, the current time and no bill, and returns it. Recording an entryKey that already
 *   exists for the user returns the stored entry unchanged (retries and restarts never double-count).
 *   The same entryKey for a different user is a different entry.
 * - costMicroUsd is a non-negative integer, units is a non-negative finite number, and entryKey is 1..200 characters;
 *   otherwise "invalid_input". Implementations call `assertUsage` before writing.
 * - list is newest first (at desc, id desc), scoped to the user, paginated, optionally filtered by time
 *   (since inclusive, until exclusive) and job.
 * - total sums `paidAmount` over the same filter: the reported cost, or the estimate where none is reported, less what a
 *   free generation paid (`freeMicroUsd`, set only where free generations exist). It always equals that sum over every
 *   page of list.
 * - An entry recorded as "settling" is due for its first look-up at `nextSettleCheck(at, at)`. dueToSettle returns the
 *   settling entries of every user whose look-up is due at `now`, soonest first, at most `limit`.
 * - settle applies one look-up's outcome to a settling entry and returns it: "reported" stores the cost and its bill,
 *   "settling" moves the next look-up to `nextAt`, "not_reported" ends the look-ups. An entry that is no longer settling is
 *   returned unchanged, so a late or repeated look-up never rewrites a cost. An unknown id returns null. Implementations
 *   call `assertSettle` before writing.
 */
export interface UsageMeter {
  record(entry: NewUsageEntry): Promise<UsageEntry>;
  list(userId: Id, filter?: { since?: IsoTime; until?: IsoTime; jobId?: Id }, page?: PageRequest): Promise<Page<UsageEntry>>;
  total(userId: Id, filter?: { since?: IsoTime; until?: IsoTime; jobId?: Id }): Promise<MicroUsd>;
  dueToSettle(now: IsoTime, limit: number): Promise<UsageEntry[]>;
  settle(id: Id, outcome: SettleOutcome): Promise<UsageEntry | null>;
}

/** Shared checks so every UsageMeter rejects the same entries. */
export function assertUsage(entry: NewUsageEntry): void {
  if (entry.entryKey.length < 1 || entry.entryKey.length > 200) throw invalidInput("The usage key is not valid.", "Use a key of 1 to 200 characters.");
  if (!Number.isInteger(entry.costMicroUsd) || entry.costMicroUsd < 0) throw invalidInput("The cost must be a whole number of micro-dollars.", "Round the cost before recording it.");
  if (!(entry.units >= 0) || !Number.isFinite(entry.units)) throw invalidInput("Units cannot be negative.", "Record the units used.");
  if (entry.estimateMicroUsd !== null && (!Number.isInteger(entry.estimateMicroUsd) || entry.estimateMicroUsd < 0)) {
    throw invalidInput("The estimate must be a whole number of micro-dollars.", "Round the estimate before recording it.");
  }
  if (!["reported", "settling", "not_reported"].includes(entry.costSource)) throw invalidInput("The cost state is not valid.", "Record it as reported, settling or not reported.");
}
