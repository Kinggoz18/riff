import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_ROUTES, ONLINE, DEPLOYMENT_TOOLS, DEPLOYMENT_TOOL_ROUTES, LOCAL, SESSION_COOKIE, type Deployment } from "@riff/core";

const state = vi.hoisted(() => ({ deployment: null as Deployment | null }));
vi.mock("@/brand", () => ({
  get deployment() {
    return state.deployment;
  },
}));

import { NextRequest } from "next/server";
import { config, proxy } from "./proxy";

/** The matcher is one path pattern with a regular expression group, as Next reads it: `/(<regex>)`. */
function covered(pathname: string): boolean {
  return config.matcher.some((pattern) => new RegExp(`^${pattern}$`).test(pathname));
}

describe("the proxy's matcher", () => {
  it("covers every route a tool can be hidden by, and the account routes, in either deployment", () => {
    for (const route of [...DEPLOYMENT_TOOLS.flatMap((tool) => DEPLOYMENT_TOOL_ROUTES[tool]), ...ACCOUNT_ROUTES]) {
      expect(covered(route), route).toBe(true);
      expect(covered(`${route}/deeper`), route).toBe(true);
    }
    for (const page of ["/", "/generate", "/library", "/api/jobs", "/api/media/ast_1"]) expect(covered(page), page).toBe(true);
  });

  it("leaves Next's own built files alone", () => {
    for (const path of ["/_next/static/chunks/app.js", "/_next/image", "/favicon.ico"]) expect(covered(path), path).toBe(false);
  });
});

const signedIn = (path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
  new NextRequest(`http://localhost${path}`, { ...init, headers: { cookie: `${SESSION_COOKIE}=tok`, ...init.headers } });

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

  it("serves the shared routes online to someone signed in", () => {
    for (const path of ["/api/planner", "/api/planner/voices", "/api/editor", "/api/recast"]) {
      expect(proxy(signedIn(path)).status, path).toBe(200);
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

describe("sign-in, where people sign in", () => {
  beforeEach(() => {
    state.deployment = ONLINE;
  });

  it("sends a signed-out page to sign-in, keeping where they were going", () => {
    const res = proxy(new NextRequest("http://localhost/library?tab=clips"));
    expect(res.status).toBe(307);
    const to = new URL(res.headers.get("location")!);
    expect(to.pathname).toBe("/sign-in");
    expect(to.searchParams.get("next")).toBe("/library?tab=clips");
    expect(new URL(proxy(new NextRequest("http://localhost/")).headers.get("location")!).search).toBe("");
  });

  it("answers 401 to a signed-out API call", async () => {
    const res = proxy(new NextRequest("http://localhost/api/jobs"));
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ message: "Sign in to continue.", hint: "Sign in with your email, then try again." });
  });

  it("serves the sign-in page, the account API and static files without a session", () => {
    for (const path of ["/sign-in", "/api/account/code", "/api/health", "/robots.txt", "/art/logo-riff.webp", "/styles/cel.webp"]) {
      expect(proxy(new NextRequest(`http://localhost${path}`, { method: path.startsWith("/api/") ? "POST" : "GET" })).status, path).toBe(200);
    }
  });

  it("serves the public pages without a session: Explore, its tool and feature pages, and their posters", () => {
    for (const path of ["/explore", "/tools/video", "/features/cameras", "/explore/hero.webp"]) {
      expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
    }
  });

  it("keeps the rest behind sign-in, a public page's neighbours and Try this's destination included", () => {
    for (const path of ["/explorer", "/toolsy", "/generate?try=test-video"]) {
      const res = proxy(new NextRequest(`http://localhost${path}`));
      expect(res.status, path).toBe(307);
      expect(new URL(res.headers.get("location")!).searchParams.get("next"), path).toBe(path);
    }
    expect(proxy(new NextRequest("http://localhost/api/explore")).status).toBe(401);
  });

  it("refuses a change sent with a session cookie that does not say where it came from", () => {
    expect(proxy(signedIn("/api/jobs", { method: "POST" })).status).toBe(403);
    expect(proxy(signedIn("/api/jobs", { method: "POST", headers: { origin: "http://localhost", host: "localhost" } })).status).toBe(200);
    expect(proxy(signedIn("/api/jobs", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
    expect(proxy(signedIn("/api/jobs")).status).toBe(200);
  });
});

describe("the free app", () => {
  beforeEach(() => {
    state.deployment = LOCAL;
  });

  it("has no sign-in: the account routes answer as if they never existed, and nothing asks anyone to sign in", async () => {
    const page = proxy(new NextRequest("http://localhost/sign-in"));
    expect(page.status).toBe(404);
    expect(page.headers.get("x-middleware-rewrite")).toContain("/not-in-this-version");
    const api = proxy(new NextRequest("http://localhost/api/account/code", { method: "POST" }));
    expect(api.status).toBe(404);
    for (const path of ["/", "/library", "/api/jobs"]) expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
    // Scripts and the MCP launcher send no Origin and no cookie; they still pass.
    expect(proxy(new NextRequest("http://localhost/api/jobs", { method: "POST" })).status).toBe(200);
  });
});

describe("plans and payments", () => {
  it("answer as if they never existed in the free app", async () => {
    state.deployment = LOCAL;
    const page = proxy(new NextRequest("http://localhost/settings/plan"));
    expect(page.status).toBe(404);
    expect(page.headers.get("x-middleware-rewrite")).toContain("/not-in-this-version");
    for (const path of ["/api/billing/summary", "/api/billing/events/stripe"]) {
      const res = proxy(new NextRequest(`http://localhost${path}`, { method: "POST" }));
      expect(res.status, path).toBe(404);
    }
  });

  it("take a processor's report online without a session, and ask for sign-in everywhere else", () => {
    state.deployment = ONLINE;
    expect(proxy(new NextRequest("http://localhost/api/billing/events/stripe", { method: "POST" })).status).toBe(200);
    expect(proxy(new NextRequest("http://localhost/api/billing/summary")).status).toBe(401);
    expect(proxy(new NextRequest("http://localhost/settings/plan")).status).toBe(307);
    expect(proxy(signedIn("/api/billing/load", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
  });
});
