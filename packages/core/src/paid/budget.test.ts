import { describe, expect, it } from "vitest";
import { DEFAULT_BUDGET, wouldExceed } from "./budget.js";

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
