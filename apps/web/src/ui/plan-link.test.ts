import { describe, expect, it } from "vitest";
import type { CurrentPlan, PlanOffer } from "@riff/core";
import { opensPlans, planLink } from "./plan-link";

const offer = (id: string, prices: PlanOffer["prices"]) => ({ id, name: id, prices } as PlanOffer);
const PLANS = [offer("free", null), offer("starter", { month: 500, year: 5100 }), offer("pro", { month: 1999, year: 20390 })];
const on = (id: string, interval: CurrentPlan["interval"], paidAhead = false) => ({ id, interval, paidAhead } as CurrentPlan);
const q = (s: string) => new URLSearchParams(s);

describe("plan links", () => {
  it("open the plans on the chosen plan and billing", () => {
    expect(planLink(q("view=plans&plan=pro&billing=year"), PLANS, on("free", null))).toEqual({ open: true, plan: "pro", cadence: "year" });
    expect(planLink(q("view=plans&plan=starter&billing=month"), PLANS, on("free", null))).toEqual({ open: true, plan: "starter", cadence: "month" });
    expect(planLink(q("plan=pro"), PLANS, on("free", null))).toEqual({ open: true, plan: "pro", cadence: "year" });
  });

  it("fall back quietly to the plans with none chosen", () => {
    for (const s of ["view=plans&plan=gold&billing=year", "view=plans&plan=free&billing=year", "view=plans&plan=pro&billing=weekly", "view=plans&plan=&billing=month"]) {
      const got = planLink(q(s), PLANS, on("free", null));
      expect(got.open, s).toBe(true);
      expect(got.plan, s).toBe(s.includes("plan=pro") ? "pro" : null);
    }
    expect(planLink(q("view=plans&plan=pro&billing=weekly"), PLANS, on("free", null)).cadence).toBe("year");
  });

  it("choose nothing for the plan the person already has on that billing", () => {
    expect(planLink(q("view=plans&plan=pro&billing=year"), PLANS, on("pro", "year")).plan).toBeNull();
    expect(planLink(q("view=plans&plan=pro&billing=month"), PLANS, on("pro", "year")).plan).toBe("pro");
    expect(planLink(q("view=plans&plan=pro&billing=year"), PLANS, on("pro", "month", true)).plan).toBe("pro");
  });

  it("leave other pages alone", () => {
    expect(opensPlans(q("payment=done"))).toBe(false);
    expect(opensPlans(null)).toBe(false);
    expect(planLink(q(""), PLANS, on("free", null))).toEqual({ open: false, plan: null, cadence: "year" });
  });
});
