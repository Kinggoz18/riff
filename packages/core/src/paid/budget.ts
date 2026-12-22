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

/** What a person can do about a cap: raise it where the caps are theirs to set, else go on without it. */
export function capHint(scope: "job" | "project", budget: BudgetCaps | "settings" = "settings"): string {
  if (budget === "settings") return "Raise the cap in Settings, or stop automatic retries.";
  return scope === "job" ? "Try again, or ask for less in one run." : "Duplicate the project to go on: the copy starts fresh.";
}

/** `budget`: the deployment's (`Deployment.budget`), so a person is never sent to a setting they do not have. */
export function budgetError(scope: "job" | "project", kind: CapKind = "call", budget: BudgetCaps | "settings" = "settings"): RiffError {
  const what = kind === "retry" ? "retry cap" : "call cap";
  return new RiffError(
    "budget",
    scope === "job" ? `This job hit the ${what}.` : `This project hit the ${what}.`,
    capHint(scope, budget),
  );
}
