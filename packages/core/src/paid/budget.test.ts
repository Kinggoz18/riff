import { describe, expect, it } from "vitest";
import { ONLINE } from "../deployment.js";
import { budgetError, capHint, DEFAULT_BUDGET, wouldExceed } from "./budget.js";

describe("budget", () => {
  it("stops a job over the job call cap", () => {
    expect(
      wouldExceed({
        add: 1,
        jobUsed: DEFAULT_BUDGET.perJobCalls,
        projectUsed: 0,
        jobCap: DEFAULT_BUDGET.perJobCalls,
        projectCap: DEFAULT_BUDGET.perProjectCalls,
      }),
    ).toBe("job");
  });

  it("stops a job over the project call cap", () => {
    expect(
      wouldExceed({
        add: 1,
        jobUsed: 0,
        projectUsed: DEFAULT_BUDGET.perProjectCalls,
        jobCap: DEFAULT_BUDGET.perJobCalls,
        projectCap: DEFAULT_BUDGET.perProjectCalls,
      }),
    ).toBe("project");
  });

  it("says what to do about a cap: raise it where it is a setting, else go on without it", () => {
    expect(budgetError("job").hint).toBe("Raise the cap in Settings, or stop automatic retries.");
    expect(budgetError("project", "retry").message).toBe("This project hit the retry cap.");
    for (const scope of ["job", "project"] as const) {
      expect(capHint(scope, ONLINE.budget), scope).not.toMatch(/Settings|Raise/);
      expect(budgetError(scope, "call", ONLINE.budget).hint).toBe(capHint(scope, ONLINE.budget));
    }
    expect(capHint("project", ONLINE.budget)).toContain("Duplicate the project");
  });

  it("allows a job under both caps", () => {
    expect(
      wouldExceed({
        add: 1,
        jobUsed: 0,
        projectUsed: 0,
        jobCap: DEFAULT_BUDGET.perJobCalls,
        projectCap: DEFAULT_BUDGET.perProjectCalls,
      }),
    ).toBeNull();
  });
});
