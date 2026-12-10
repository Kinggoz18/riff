import { describe, expect, it } from "vitest";
import type { SessionGrant, User } from "@riff/core";
import { googleLanding } from "./google-landing";

const NEXT = "/settings/plan?view=plans&plan=pro&billing=year";
const session = { token: "t", expiresAt: "2027-01-01T00:00:00.000Z" } as SessionGrant;
const user = { id: "u1" } as User;

describe("after Continue with Google", () => {
  it("goes on to the page the person was going to, query and all", () => {
    expect(googleLanding({ status: "done", next: NEXT, result: { status: "signed-in", session, user } })).toEqual({ location: NEXT, session });
  });

  it("keeps where they were going on every way back to sign-in", () => {
    const back = (location: string) => new URL(location, "http://x").searchParams.get("next");
    expect(back(googleLanding({ status: "refused", reason: "unverified", next: NEXT }).location)).toBe(NEXT);
    expect(back(googleLanding({ status: "done", next: NEXT, result: { status: "deleted", restoreUntil: "2027-01-01" } }).location)).toBe(NEXT);
    expect(back(googleLanding({ status: "done", next: NEXT, result: { status: "two-step", ticket: "x" } }).location)).toBe(NEXT);
    expect(googleLanding({ status: "refused", reason: "expired" }).location).toBe("/sign-in?problem=google-expired");
    expect(googleLanding({ status: "refused", reason: "failed", next: "/" }).location).toBe("/sign-in?problem=google-failed");
  });

  it("sends a Google account with no Riff account to Create an account, still knowing where it was going", () => {
    const location = googleLanding({ status: "refused", reason: "no-account", next: NEXT }).location;
    const query = new URL(location, "http://x").searchParams;
    expect(query.get("problem")).toBe("google-no-account");
    expect(query.get("next")).toBe(NEXT);
  });
});
