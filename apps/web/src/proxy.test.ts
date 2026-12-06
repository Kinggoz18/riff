import { beforeEach, describe, expect, it, vi } from "vitest";
import { ONLINE, DEPLOYMENT_TOOLS, DEPLOYMENT_TOOL_ROUTES, LOCAL, type Deployment } from "@riff/core";

const state = vi.hoisted(() => ({ deployment: null as Deployment | null }));
vi.mock("@/brand", () => ({
  get deployment() {
    return state.deployment;
  },
}));

import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";

/** `/x/:path*` covers `/x` and everything under it, as Next reads it. */
function covered(pathname: string): boolean {
  return config.matcher.some((pattern) => {
    const base = pattern.replace(/\/:path\*$/, "");
    return pathname === base || pathname.startsWith(`${base}/`);
  });
}

describe("the proxy's matcher", () => {
  it("covers every route a tool can be hidden by, in either deployment", () => {
    for (const tool of DEPLOYMENT_TOOLS) {
      for (const route of DEPLOYMENT_TOOL_ROUTES[tool]) {
        expect(covered(route), route).toBe(true);
        expect(covered(`${route}/deeper`), route).toBe(true);
      }
    }
  });
});

describe("hidden tools", () => {
  beforeEach(() => {
    state.deployment = ONLINE;
  });

  it("answers 404 for a hidden tool's API online, before any of its code runs", async () => {
    for (const path of ["/api/blocking/scene", "/api/extensions", "/api/extensions/tools"]) {
      const res = proxy(new NextRequest(`http://localhost${path}`, { method: "POST" }));
      expect(res.status, path).toBe(404);
      expect(await res.json()).toEqual({ message: "This is not part of this version of Riff.", hint: "Use the tools shown in the menu." });
    }
  });

  it("shows the not-found page for a hidden tool's page online", () => {
    for (const path of ["/planner", "/settings/extensions"]) {
      const res = proxy(new NextRequest(`http://localhost${path}?view=board`));
      expect(res.status, path).toBe(404);
      expect(res.headers.get("x-middleware-rewrite"), path).toContain("/not-in-this-version");
    }
  });

  it("serves the shared routes online", () => {
    for (const path of ["/api/planner", "/api/planner/voices", "/api/editor", "/api/recast"]) {
      expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
    }
  });

  it("serves every route in the free app", () => {
    state.deployment = LOCAL;
    for (const path of ["/planner", "/settings/extensions", "/api/blocking/scene", "/api/extensions"]) {
      expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
    }
  });

  it("still refuses a write from another site", () => {
    const res = proxy(new NextRequest("http://localhost/api/jobs", { method: "POST", headers: { "sec-fetch-site": "cross-site" } }));
    expect(res.status).toBe(403);
  });
});
