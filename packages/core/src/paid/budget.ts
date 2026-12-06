import { RiffError } from "../errors.js";

/**
 * The defaults, in one place. Editable in Settings. Counts, not money. A job has room for its extra takes, checks and
 * retries (20 calls), and a project for a dozen such jobs (250); a value saved in Settings is kept.
 */
export const DEFAULT_BUDGET = {
  perJobCalls: 20,
  perProjectCalls: 250,
  perJobRetries: 3,
  perProjectRetries: 12,
} as const;

export type BudgetCaps = {
  perJobCalls: number;
  perProjectCalls: number;
  perJobRetries: number;
  perProjectRetries: number;
};

export type CapKind = "call" | "retry";

export function assertBudgetCaps(caps: BudgetCaps): void {
  for (const [key, n] of Object.entries(caps)) {
    if (!Number.isInteger(n) || n < 0) {
      throw new RiffError("invalid_input", "A call cap is not valid.", "Use a whole number of 0 or more.");
    }
    void key;
  }
}

export function wouldExceed(opts: {
  add: number;
  jobUsed: number;
  projectUsed: number;
  jobCap: number;
  projectCap: number;
}): "job" | "project" | null {
  if (opts.jobUsed + opts.add > opts.jobCap) return "job";
  if (opts.projectUsed + opts.add > opts.projectCap) return "project";
  return null;
}

export function budgetError(scope: "job" | "project", kind: CapKind = "call"): RiffError {
  const what = kind === "retry" ? "retry cap" : "call cap";
  return new RiffError(
    "budget",
    scope === "job" ? `This job hit the ${what}.` : `This project hit the ${what}.`,
    "Raise the cap in Settings, or stop automatic retries.",
  );
}
