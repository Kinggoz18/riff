import { describe, expect, it } from "vitest";
import { LOCAL, ONLINE, engagementRouteHidden, signInRequired } from "./deployment.js";
import { BROWSER_EVENT_KINDS, MAX_EVENT_BATCH, eventTime, parseBrowserEvent } from "./engagement.js";

describe("engagement in a deployment", () => {
  it("is off in the free app, whose engagement routes answer as if they never existed", () => {
    expect(LOCAL.engagement).toBe("off");
    for (const path of ["/api/engagement/state", "/api/email/open/abc", "/email/unsubscribe/abc", "/settings/email"]) {
      expect(engagementRouteHidden(LOCAL, path)).toBe(true);
      expect(engagementRouteHidden(ONLINE, path)).toBe(false);
    }
    expect(engagementRouteHidden(LOCAL, "/settings/plan")).toBe(false);
    expect(engagementRouteHidden(LOCAL, "/emails")).toBe(false);
  });

  it("lets email links through without a session where people sign in, and nothing else of engagement", () => {
    expect(ONLINE.engagement).toBe("on");
    expect(signInRequired(ONLINE, "/api/email/unsubscribe/abc")).toBe(false);
    expect(signInRequired(ONLINE, "/api/email/events")).toBe(false);
    expect(signInRequired(ONLINE, "/email/unsubscribe/abc")).toBe(false);
    expect(signInRequired(ONLINE, "/api/engagement/state")).toBe(true);
    expect(signInRequired(ONLINE, "/settings/email")).toBe(true);
  });
});

describe("browser usage records", () => {
  it("keeps only the browser's kinds and the known tools, and only kind, tool and time", () => {
    expect(BROWSER_EVENT_KINDS).toEqual(["tool_opened", "downloaded"]);
    expect(parseBrowserEvent({ kind: "tool_opened", tool: "editor", at: 5.4, prompt: "a secret" })).toEqual({ kind: "tool_opened", tool: "editor", at: 5 });
    expect(parseBrowserEvent({ kind: "job_succeeded", tool: "editor", at: 1 })).toBeNull();
    expect(parseBrowserEvent({ kind: "tool_opened", tool: "planner", at: 1 })).toEqual({ kind: "tool_opened", tool: "planner", at: 1 });
    expect(parseBrowserEvent({ kind: "downloaded", tool: "blocking", at: 1 })).toBeNull();
    expect(parseBrowserEvent({ kind: "downloaded", tool: "library", at: "now" })).toBeNull();
    expect(parseBrowserEvent(null)).toBeNull();
    expect(MAX_EVENT_BATCH).toBeLessThanOrEqual(50);
  });

  it("uses the browser's time only when it is within the last hour and not ahead", () => {
    const now = Date.parse("2027-01-01T12:00:00Z");
    expect(eventTime(now - 60_000, now)).toBe("2027-01-01T11:59:00.000Z");
    expect(eventTime(now + 60_000, now)).toBe("2027-01-01T12:00:00.000Z");
    expect(eventTime(now - 2 * 3_600_000, now)).toBe("2027-01-01T12:00:00.000Z");
  });
});
