import { beforeEach, describe, expect, it, vi } from "vitest";
import { ACCOUNT_ROUTES, ONLINE, DEPLOYMENT_TOOLS, DEPLOYMENT_TOOL_ROUTES, LOCAL, SESSION_COOKIE, type Deployment } from "@riff/core";

const state = vi.hoisted(() => ({ deployment: null as Deployment | null }));
vi.mock("@/brand", () => ({
  get deployment() {
    return state.deployment;
  },
}));

import { NextRequest } from "next/server";
import { config, proxy, routePath } from "./proxy";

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
    for (const path of ["/settings/extensions"]) {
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
    // Home is a page guests may look around, so it opens as it is.
    expect(proxy(new NextRequest("http://localhost/")).status).toBe(200);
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

  it("keeps the rest behind sign-in, a public page's neighbours included; Try this's destination is Create, which guests may open", () => {
    expect(proxy(new NextRequest("http://localhost/generate?try=test-video")).status).toBe(200);
    for (const path of ["/explorer", "/toolsy", "/library?try=test-video"]) {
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

describe("the services module's own pages", () => {
  const host = (path: string, name: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    new NextRequest(`http://${name}${path}`, { ...init, headers: { host: name, ...init.headers } });

  beforeEach(() => {
    vi.stubEnv("RIFF_SERVICE_PAGES_HOST", "admin.example.com");
  });

  it("send every request on their host to them online, signed in or not, and nothing of the app", () => {
    state.deployment = ONLINE;
    for (const path of ["/", "/users", "/users/acc_1", "/api/sign-in", "/generate", "/settings/plan"]) {
      const res = proxy(host(path, "admin.example.com"));
      expect(res.status, path).toBe(200);
      expect(res.headers.get("x-middleware-rewrite"), path).toBe(`http://admin.example.com/service-pages${path === "/" ? "" : path}`);
    }
    // The port does not matter, and Next's own files and the app's static files are served as they are.
    expect(proxy(host("/ledger", "admin.example.com:3100")).headers.get("x-middleware-rewrite")).toContain("/service-pages/ledger");
    for (const path of ["/_next/static/x.js", "/fonts/saira.woff2", "/art/logo-riff.webp"]) expect(proxy(host(path, "admin.example.com")).headers.get("x-middleware-rewrite"), path).toBeNull();
  });

  it("refuse a write from another site on their host", () => {
    state.deployment = ONLINE;
    expect(proxy(host("/api/sign-in", "admin.example.com", { method: "POST", headers: { origin: "https://evil.example" } })).status).toBe(403);
  });

  it("do not exist on any other host, or in the free app", () => {
    state.deployment = ONLINE;
    for (const path of ["/service-pages", "/service-pages/users", "/service-pages/api/sign-in"]) {
      const res = proxy(host(path, "app.example.com"));
      expect(res.status, path).toBe(404);
    }
    state.deployment = LOCAL;
    const res = proxy(host("/users", "admin.example.com"));
    expect(res.headers.get("x-middleware-rewrite")).toBeNull();
    expect(proxy(host("/service-pages", "admin.example.com")).status).toBe(404);
  });

  it("are off everywhere while no host is named", () => {
    vi.stubEnv("RIFF_SERVICE_PAGES_HOST", "");
    state.deployment = ONLINE;
    expect(proxy(host("/service-pages/users", "admin.example.com")).status).toBe(404);
  });
});

describe("rewrites stay inside the server", () => {
  it("name the address the server was started on, with the request's path and query", () => {
    vi.stubEnv("__NEXT_PRIVATE_ORIGIN", "http://127.0.0.1:3100");
    vi.stubEnv("RIFF_SERVICE_PAGES_HOST", "admin.example.com");
    state.deployment = ONLINE;
    expect(proxy(new NextRequest("http://localhost:3100/settings/extensions?view=board")).headers.get("x-middleware-rewrite")).toBe("http://127.0.0.1:3100/not-in-this-version");
    expect(proxy(new NextRequest("http://localhost:3100/users?q=ada", { headers: { host: "admin.example.com" } })).headers.get("x-middleware-rewrite")).toBe("http://127.0.0.1:3100/service-pages/users?q=ada");
  });

  it("keep the request's protocol, so behind a proxy that says https they are still the server's own address", () => {
    vi.stubEnv("__NEXT_PRIVATE_ORIGIN", "http://127.0.0.1:3200");
    vi.stubEnv("RIFF_SERVICE_PAGES_HOST", "admin.example.com");
    state.deployment = ONLINE;
    // Next builds the URL it hands the proxy with https when the request carries X-Forwarded-Proto: https.
    expect(proxy(new NextRequest("https://localhost:3200/", { headers: { host: "admin.example.com", "x-forwarded-proto": "https" } })).headers.get("x-middleware-rewrite")).toBe("https://127.0.0.1:3200/service-pages");
    expect(proxy(new NextRequest("https://localhost:3200/settings/extensions", { headers: { "x-forwarded-proto": "https" } })).headers.get("x-middleware-rewrite")).toBe("https://127.0.0.1:3200/not-in-this-version");
  });

  it("read a page named with Next's RSC suffixes as the page itself", () => {
    state.deployment = ONLINE;
    for (const path of ["/settings/extensions.rsc", "/settings/extensions.prefetch.rsc", "/settings/extensions.segments/_tree.segment.rsc"]) {
      expect(proxy(signedIn(path)).status, path).toBe(404);
    }
    expect(routePath("/index.rsc")).toBe("/");
    expect(routePath("/generate")).toBe("/generate");
  });
});

describe("Trash", () => {
  it("answers as if it never existed in the free app", () => {
    state.deployment = LOCAL;
    expect(proxy(new NextRequest("http://localhost/api/library/trash")).status).toBe(404);
    expect(proxy(new NextRequest("http://localhost/api/library/trash/restore", { method: "POST" })).status).toBe(404);
  });

  it("needs a session online", () => {
    state.deployment = ONLINE;
    expect(proxy(new NextRequest("http://localhost/api/library/trash")).status).toBe(401);
  });
});

describe("providers' reports", () => {
  it("answer as if they never existed where calls poll", () => {
    state.deployment = LOCAL;
    expect(proxy(new NextRequest("http://localhost/api/provider-events/fal", { method: "POST" })).status).toBe(404);
  });

  it("are taken online without a session; the route checks the provider's signature", () => {
    state.deployment = ONLINE;
    expect(proxy(new NextRequest("http://localhost/api/provider-events/fal", { method: "POST" })).status).toBe(200);
  });
});

describe("guests", () => {
  it("open Home, Create, the Editor and Recast online without a session, and are sent to sign-in for anything of a person's", () => {
    state.deployment = ONLINE;
    for (const path of ["/", "/generate", "/editor", "/recast"]) expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
    for (const path of ["/library", "/usage", "/settings/account"]) expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(307);
  });

  it("read only prices, model limits and the model list without a session; every other read and every write is refused", () => {
    state.deployment = ONLINE;
    for (const path of ["/api/usage/estimate", "/api/generate/caps", "/api/settings/roster"]) expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
    for (const path of ["/api/jobs", "/api/projects", "/api/editor", "/api/recast", "/api/billing/summary", "/api/library/clips"]) expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(401);
    for (const path of ["/api/jobs", "/api/uploads", "/api/editor", "/api/recast"]) expect(proxy(new NextRequest(`http://localhost${path}`, { method: "POST" })).status, path).toBe(401);
  });

  it("change nothing in the free app", () => {
    state.deployment = LOCAL;
    for (const path of ["/", "/generate", "/api/jobs"]) expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
  });
});

describe("Settings, Budget", () => {
  it("is there in the free app, where the budget is a setting", () => {
    state.deployment = LOCAL;
    expect(proxy(new NextRequest("http://localhost/settings/budget")).status).toBe(200);
  });

  it("answers 404 online, where the plan sets what a person spends", () => {
    state.deployment = ONLINE;
    expect(proxy(signedIn("/settings/budget")).status).toBe(404);
    expect(proxy(signedIn("/settings/models")).status).toBe(200);
  });
});

describe("Settings, Storage", () => {
  it("is there in the free app, where the person picks where files go", () => {
    state.deployment = LOCAL;
    for (const path of ["/settings/storage", "/settings/keys"]) expect(proxy(new NextRequest(`http://localhost${path}`)).status, path).toBe(200);
  });

  it("answers 404 online, with its test, its file move and the key test: the bucket and keys are the service's own", () => {
    state.deployment = ONLINE;
    for (const path of ["/settings/storage", "/api/settings/test-storage", "/api/settings/migrate", "/api/settings/test-key", "/onboarding"]) expect(proxy(signedIn(path)).status, path).toBe(404);
    expect(proxy(signedIn("/settings/appearance")).status).toBe(200);
  });
});

describe("reports", () => {
  it("are never sent by the free app, which may still read a report to copy", () => {
    state.deployment = LOCAL;
    expect(proxy(new NextRequest("http://localhost/api/support/failure/job_1", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(404);
    expect(proxy(new NextRequest("http://localhost/api/support/content", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(404);
    expect(proxy(new NextRequest("http://localhost/api/support/failure/job_1")).status).toBe(200);
  });

  it("are sent online with a session, and need one", () => {
    state.deployment = ONLINE;
    expect(proxy(new NextRequest("http://localhost/api/support/content", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(401);
    expect(proxy(signedIn("/api/support/content", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
    expect(proxy(signedIn("/api/support/failure/job_1", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
  });
});

describe("the contact page", () => {
  it("is open to visitors where there is a support inbox", () => {
    state.deployment = ONLINE;
    expect(proxy(new NextRequest("http://localhost/contact")).status).toBe(200);
    expect(proxy(new NextRequest("http://localhost/api/support/contact", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
  });

  it("answers as if it never existed in the free app", () => {
    state.deployment = LOCAL;
    expect(proxy(new NextRequest("http://localhost/contact")).status).toBe(404);
    expect(proxy(new NextRequest("http://localhost/api/support/contact", { method: "POST", headers: { "sec-fetch-site": "same-origin" } })).status).toBe(404);
  });
});
