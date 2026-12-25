import { describe, expect, it } from "vitest";
import { servicePagesRoute, SERVICE_PAGES_ROUTE, keyRouteHidden, ACCOUNT_ROUTES, accountRouteHidden, pagePublic, guestPage, guestApiRead, GUEST_API_READS, BILLING_ROUTES, billingRouteHidden, PAYMENT_EVENT_ROUTE, signInRequired, ONLINE, DEPLOYMENT_TOOLS, LOCAL, PROJECT_ACTIONS, deploymentFor, deploymentRefusal, planJobTool, hiddenRouteTool, linkState, plannerActionRefusal, routeTool, recastModelIn, recastModelsFor, toolShown, MCP_HTTP_ROUTES, mcpRouteHidden, PROVIDER_EVENT_ROUTE, providerEventRouteHidden, TRASH_ROUTES, trashRouteHidden, BUDGET_ROUTES, budgetRouteHidden, OWN_SETTINGS_ROUTES, ownSettingsRouteHidden, SUPPORT_ROUTES, CONTACT_ROUTES, supportRouteHidden } from "./deployment.js";
import type { Deployment } from "./deployment.js";
import { isRiffError } from "./errors.js";
import { RECAST_MODELS } from "./jobs/recast-models.js";
import { providerPresets } from "./provider/presets.js";
import { assertPlanPayload } from "./jobs/plan.js";

describe("deploymentFor", () => {
  it("is the free app when unset or blank", () => {
    expect(deploymentFor(undefined)).toBe(LOCAL);
    expect(deploymentFor("")).toBe(LOCAL);
    expect(deploymentFor("  ")).toBe(LOCAL);
  });
  it("reads online", () => {
    expect(deploymentFor("online")).toBe(ONLINE);
    expect(deploymentFor(" online ")).toBe(ONLINE);
  });
  it("stops on any other value rather than guessing", () => {
    expect(() => deploymentFor("Online")).toThrow(/not a deployment/);
    expect(() => deploymentFor("oss")).toThrow(/not a deployment/);
  });
});

/** A service that leaves the Planner out, for the rules that keep a tool out wherever it is hidden. */
const WITHOUT_PLANNER: Deployment = { ...ONLINE, tools: { ...ONLINE.tools, planner: "hidden" } };

describe("the planner films are made with", () => {
  it("follows the level in the free app, and is one model at every level online", () => {
    expect(LOCAL.filmPlanner).toBe("by-level");
    expect(ONLINE.filmPlanner).toEqual({ provider: "replicate", id: "openai/gpt-5.6-sol" });
  });
});

describe("the model that looks at pictures and clips", () => {
  it("follows the level in the free app, and is one listed model at every level online", () => {
    expect(LOCAL.checks).toBe("by-level");
    expect(ONLINE.checks).toEqual({ provider: "replicate", id: "google/gemini-3-pro" });
    // One Riff has a price and a pin for in both roles, or its call could not be held.
    for (const role of ["qaVision", "describe"]) expect(providerPresets().some((row) => row.role === role && row.provider === "replicate" && row.id === "google/gemini-3-pro"), role).toBe(true);
  });
});

describe("tools left out on purpose", () => {
  it("are all in the free app, as they were, and online only the Planner is", () => {
    expect(ONLINE.tools).toEqual({ planner: "on", "recast-guided": "hidden", blocking: "hidden", extensions: "hidden" });
    expect(LOCAL.tools).toEqual({ planner: "on", "recast-guided": "on", blocking: "on", extensions: "on" });
    for (const tool of DEPLOYMENT_TOOLS) expect(toolShown(LOCAL, tool)).toBe(true);
  });
});

describe("jobLoader", () => {
  it("keeps the free app's plain progress and gives the online service the playful loader", () => {
    expect(LOCAL.jobLoader).toBe("plain");
    expect(ONLINE.jobLoader).toBe("playful");
  });
});

describe("media", () => {
  it("ships Explore's clips in the free app and streams them from the media host online", () => {
    expect(LOCAL.workMedia).toBe("bundled");
    expect(ONLINE.workMedia).toBe("host");
  });

  it("streams the free app's files and sends the online service's from the storage's own signed links", () => {
    expect(LOCAL.media).toBe("stream");
    expect(ONLINE.media).toBe("redirect");
  });
});

describe("hiddenRouteTool", () => {
  it("answers for a hidden tool's pages and API routes, and their sub-routes", () => {
    expect(hiddenRouteTool(WITHOUT_PLANNER, "/planner")).toBe("planner");
    expect(hiddenRouteTool(ONLINE, "/planner")).toBeNull();
    // Projects and voices are shared, so the Planner's API is gated action by action instead.
    expect(hiddenRouteTool(ONLINE, "/api/planner")).toBeNull();
    expect(hiddenRouteTool(ONLINE, "/api/planner/voices")).toBeNull();
    expect(hiddenRouteTool(ONLINE, "/api/blocking/scene")).toBe("blocking");
    expect(hiddenRouteTool(ONLINE, "/settings/extensions")).toBe("extensions");
    expect(hiddenRouteTool(ONLINE, "/api/extensions/tools")).toBe("extensions");
  });
  it("does not catch routes that only share a prefix, or shared tools", () => {
    expect(hiddenRouteTool(ONLINE, "/plannerx")).toBeNull();
    expect(hiddenRouteTool(ONLINE, "/api/plannerx")).toBeNull();
    expect(hiddenRouteTool(ONLINE, "/editor")).toBeNull();
    expect(hiddenRouteTool(ONLINE, "/recast")).toBeNull();
    expect(hiddenRouteTool(ONLINE, "/api/editor")).toBeNull();
  });
  it("serves every route in the free app", () => {
    for (const path of ["/planner", "/api/blocking/scene", "/settings/extensions", "/api/extensions"]) {
      expect(hiddenRouteTool(LOCAL, path)).toBeNull();
    }
  });
});

describe("deploymentRefusal", () => {
  it("refuses the jobs of a tool it leaves out, with a plain message", () => {
    const plan = deploymentRefusal(WITHOUT_PLANNER, "plan", {});
    expect(isRiffError(plan, "unsupported")).toBe(true);
    expect(plan?.message).toBe("Planner is not part of this version of Riff.");
    expect(isRiffError(deploymentRefusal(ONLINE, "extension", {}), "unsupported")).toBe(true);
  });
  it("refuses a plan job by what it is for: the Planner's own work where it is left out, never Create's Improve", () => {
    // Payloads as the queue receives them, from assertPlanPayload.
    const base = { projectId: "prj_1", short: "A fox runs.", storyHelp: false, format: null, replace: false, variant: null, references: [] };
    const createImprove = assertPlanPayload({ ...base, mode: "improve", improve: { modelId: "kwaivgi/kling-v4.0", imageToVideo: false, castNames: [], maxChars: 2200 } });
    const pictureImprove = assertPlanPayload({ ...base, mode: "improve", improve: { modelId: null, imageToVideo: false, castNames: [], media: "image" } });
    const shotImprove = assertPlanPayload({ ...base, mode: "improve", improve: { modelId: null, imageToVideo: false, castNames: [], planner: true } });
    const plan = assertPlanPayload(base);
    const revise = assertPlanPayload({ ...base, replace: true, replanIndices: [1] });
    const scene = assertPlanPayload({ ...base, mode: "scene" });
    const tailor = assertPlanPayload({ ...base, mode: "tailor", tailor: { riffWords: "Replace only mapped subjects.", maxChars: 120, castNames: [] } });
    expect(planJobTool(createImprove)).toBeNull();
    expect(planJobTool(pictureImprove)).toBeNull();
    expect(planJobTool(shotImprove)).toBe("planner");
    expect(planJobTool(plan)).toBe("planner");
    expect(planJobTool(revise)).toBe("planner");
    expect(planJobTool(scene)).toBe("blocking");
    expect(planJobTool(tailor)).toBe("recast-guided");
    // Without the Planner, blocking and guided Recast, only Create's Improve runs.
    for (const payload of [createImprove, pictureImprove]) expect(deploymentRefusal(WITHOUT_PLANNER, "plan", payload)).toBeNull();
    for (const payload of [plan, revise, shotImprove]) expect(deploymentRefusal(WITHOUT_PLANNER, "plan", payload)?.message).toBe("Planner is not part of this version of Riff.");
    // Online the Planner is here, with blocking and guided Recast still left out.
    for (const payload of [createImprove, pictureImprove, plan, revise, shotImprove]) expect(deploymentRefusal(ONLINE, "plan", payload)).toBeNull();
    expect(deploymentRefusal(ONLINE, "plan", scene)?.message).toBe("Scene blocking is not part of this version of Riff.");
    expect(deploymentRefusal(ONLINE, "plan", tailor)?.message).toBe("This Recast route is not part of this version of Riff.");
    // A mode the worker does not know is a plan to it, so it is a plan here too.
    expect(deploymentRefusal(WITHOUT_PLANNER, "plan", { ...base, mode: "Improve" })?.code).toBe("unsupported");
    expect(deploymentRefusal(WITHOUT_PLANNER, "plan", null)?.code).toBe("unsupported");
    // The free app, with every tool shown, runs them all.
    for (const payload of [createImprove, pictureImprove, shotImprove, plan, revise, scene, tailor]) expect(deploymentRefusal(LOCAL, "plan", payload)).toBeNull();
  });
  it("lets Create's Improve route through online, where people sign in", () => {
    expect(hiddenRouteTool(ONLINE, "/api/improve")).toBeNull();
    expect(hiddenRouteTool(ONLINE, "/api/improve-take")).toBeNull();
    expect(signInRequired(ONLINE, "/api/improve")).toBe(true);
    expect(hiddenRouteTool(LOCAL, "/api/improve")).toBeNull();
  });
  // Every control the online service shows, walked to the request it sends and the job it queues. A gate meant for a
  // hidden tool (the Planner, Scene blocking, guided Recast, Extensions) must refuse none of them. Add a row when a shown
  // control starts something new.
  it("refuses nothing a shown control starts online", () => {
    const h3 = { provider: "fal", id: "minimax/h3-max/recast", version: null };
    const plan = { projectId: "prj_1", short: "A fox runs.", storyHelp: false, format: null, replace: false, variant: null, references: [] };
    const routes: Array<[feature: string, path: string]> = [
      ["Create: make a take", "/api/generate"], ["Create: model caps", "/api/generate/caps"], ["Create: Improve prompt", "/api/improve"],
      ["Create, Editor, Assets: Improve a take", "/api/improve-take"], ["Editor", "/api/editor"], ["Editor: edit choices", "/api/editor/edit-choices"],
      ["Editor: improve options", "/api/editor/improve-options"], ["Editor, project pane: voices", "/api/planner/voices"], ["Project pane: cast voices", "/api/planner/cast-voices"],
      ["Projects menu, Home: read projects", "/api/planner"], ["Recast", "/api/recast"], ["Recast: pairing", "/api/recast/pairing"], ["Recast: source", "/api/recast/source"],
      ["Assets", "/api/library/generated"], ["History", "/api/history"], ["Jobs", "/api/jobs"], ["Prices", "/api/usage/estimate"], ["Settings", "/api/settings"],
      ["Projects", "/api/projects"], ["Uploads", "/api/uploads/direct"], ["Media", "/api/media/asset"],
    ];
    for (const [feature, path] of routes) expect(hiddenRouteTool(ONLINE, path), feature).toBeNull();
    for (const action of ["select-project", "create-project", "duplicate-project", "rename-project", "delete-project"]) expect(plannerActionRefusal(ONLINE, action), action).toBeNull();
    const jobs: Array<[feature: string, kind: Parameters<typeof deploymentRefusal>[1], payload: unknown]> = [
      ["Create: video take", "video", { prompt: "A fox runs.", layout: null }], ["Create: still", "image", { prompt: "A fox." }],
      ["Create: Improve a clip prompt", "plan", assertPlanPayload({ ...plan, mode: "improve", improve: { modelId: null, imageToVideo: true, castNames: ["Maya"] } })],
      ["Create: Improve a picture prompt", "plan", assertPlanPayload({ ...plan, mode: "improve", improve: { modelId: null, imageToVideo: false, castNames: [], media: "image" } })],
      ["Improve a picture", "image", { prompt: "Change this.", useAs: "edit" }], ["Improve a clip", "edit", { op: "fix", prompt: "warmer" }],
      ["Editor: voice and lip sync", "edit", { op: "speech" }], ["Editor: lip sync", "edit", { op: "lipsync" }], ["Editor: stitch", "stitch", {}], ["Editor: export", "export", {}], ["Editor: trim", "trim", {}],
      ["Assets: remove background", "cutout", {}], ["Recast: one-step take", "recast", { quality: "draft", faceModel: h3 }], ["Recast: one-step HD", "recast", { quality: "final", faceModel: h3 }],
      ["Recast: export", "recast", { quality: "export" }], ["Checks", "qa", {}], ["Tags", "tag", {}],
    ];
    for (const [feature, kind, payload] of jobs) expect(deploymentRefusal(ONLINE, kind, payload), feature).toBeNull();
  });
  it("refuses a blocked video take online, but not a plain one", () => {
    expect(deploymentRefusal(ONLINE, "video", { layout: { sceneId: "x" } })?.message).toBe("Scene blocking is not part of this version of Riff.");
    expect(deploymentRefusal(ONLINE, "video", { prompt: "a dog" })).toBeNull();
    expect(deploymentRefusal(ONLINE, "video", { layout: null })).toBeNull();
  });
  it("takes a Recast take online only on a one-step model", () => {
    const h3 = { provider: "fal", id: "minimax/h3-max/recast", version: null };
    const omni = { provider: "replicate", id: RECAST_MODELS[0]!.draft, version: null };
    expect(deploymentRefusal(ONLINE, "recast", { quality: "draft", faceModel: h3 })).toBeNull();
    expect(deploymentRefusal(ONLINE, "recast", { quality: "final", faceModel: omni })?.message).toBe("This Recast route is not part of this version of Riff.");
    expect(deploymentRefusal(ONLINE, "recast", { quality: "draft" })?.code).toBe("unsupported");
    expect(deploymentRefusal(ONLINE, "recast", { quality: "draft", routingError: { message: "No model.", hint: "" } })).toBeNull();
    expect(deploymentRefusal(ONLINE, "recast", { quality: "export" })).toBeNull();
    expect(deploymentRefusal(LOCAL, "recast", { quality: "draft", faceModel: omni })).toBeNull();
  });
  it("lets the shared kinds run online", () => {
    for (const kind of ["image", "video", "edit", "stitch", "export", "trim", "cutout", "qa", "tag"] as const) {
      expect(deploymentRefusal(ONLINE, kind, {})).toBeNull();
    }
  });
  it("refuses nothing in the free app", () => {
    for (const kind of ["plan", "extension", "video"] as const) expect(deploymentRefusal(LOCAL, kind, { layout: { sceneId: "x" } })).toBeNull();
  });
});

describe("links", () => {
  it("names a route's tool in any deployment", () => {
    expect(routeTool("/planner")).toBe("planner");
    expect(routeTool("/settings/extensions")).toBe("extensions");
    expect(routeTool("/editor")).toBeNull();
  });
  it("reads a link's state from its path, ignoring the query", () => {
    expect(linkState(WITHOUT_PLANNER, "/planner?view=board&shot=1")).toBe("hidden");
    expect(linkState(ONLINE, "/planner?view=board&shot=1")).toBe("on");
    expect(linkState(LOCAL, "/planner?view=board")).toBe("on");
    expect(linkState(LOCAL, "/settings/extensions#tools")).toBe("on");
    expect(linkState(ONLINE, "/generate?step=look")).toBe("on");
  });
});

describe("plannerActionRefusal", () => {
  it("keeps the shared project actions online", () => {
    for (const action of PROJECT_ACTIONS) expect(plannerActionRefusal(ONLINE, action)).toBeNull();
  });
  it("refuses the Planner's own actions where it is left out, and a missing action", () => {
    for (const action of ["plan", "render", "reshoot", "add-shot", "music", "stitch", undefined, 3]) {
      expect(plannerActionRefusal(WITHOUT_PLANNER, action)?.code).toBe("unsupported");
    }
  });
  it("refuses nothing in the free app", () => {
    for (const action of ["plan", "render", "create-project", undefined]) expect(plannerActionRefusal(LOCAL, action)).toBeNull();
  });
});

describe("Recast models per deployment", () => {
  it("offers every model in the free app, in the order Settings lists them", () => {
    expect(recastModelsFor(LOCAL)).toEqual(RECAST_MODELS.map((row) => row.key));
  });
  it("offers only the one-step models online", () => {
    const online = recastModelsFor(ONLINE);
    expect(online).toEqual(["fal-one-step"]);
    for (const key of online) expect(RECAST_MODELS.find((row) => row.key === key)?.direct).toBe(true);
  });
  it("keeps an allowed saved choice and replaces one the deployment does not offer", () => {
    expect(recastModelIn(LOCAL, "fal-o3-edit")).toBe("fal-o3-edit");
    expect(recastModelIn(LOCAL, null)).toBe(RECAST_MODELS[0]!.key);
    expect(recastModelIn(ONLINE, "replicate-omni")).toBe("fal-one-step");
    expect(recastModelIn(ONLINE, null)).toBe("fal-one-step");
  });
});

describe("who uses the app, and where keys and settings come from", () => {
  it("the free app has one person, saved keys and its own settings; the online service has accounts and the server's keys", () => {
    expect([LOCAL.identity, LOCAL.secrets, LOCAL.settings, LOCAL.worker]).toEqual(["single", "saved", "person", "in-process"]);
    expect([ONLINE.identity, ONLINE.secrets, ONLINE.settings, ONLINE.worker]).toEqual(["accounts", "environment", "service", "separate"]);
  });

  it("serves the sign-in page and account API only where people sign in", () => {
    for (const path of ACCOUNT_ROUTES) {
      expect(accountRouteHidden(LOCAL, path), path).toBe(true);
      expect(accountRouteHidden(LOCAL, `${path}/deeper`), path).toBe(true);
      expect(accountRouteHidden(ONLINE, path), path).toBe(false);
    }
    expect(accountRouteHidden(LOCAL, "/sign-inside")).toBe(false);
  });

  it("asks for sign-in on every page and API route online, except sign-in, Next's files, static files and what guests may see", () => {
    for (const path of ["/library", "/usage", "/api/jobs", "/api/media/ast_1", "/api/media/ast_1.mp4"]) expect(signInRequired(ONLINE, path), path).toBe(true);
    for (const path of ["/sign-in", "/api/account/code", "/_next/static/x.js", "/art/logo-riff.webp", "/favicon.ico"]) expect(signInRequired(ONLINE, path), path).toBe(false);
    for (const path of ["/", "/api/jobs"]) expect(signInRequired(LOCAL, path), path).toBe(false);
  });

  it("serves MCP over HTTP only online, where an AI app reaches the endpoint and OAuth with a token and a person signs in to consent", () => {
    for (const path of [...MCP_HTTP_ROUTES, "/oauth/authorize", "/.well-known/oauth-protected-resource/mcp"]) {
      expect(mcpRouteHidden(LOCAL, path), path).toBe(true);
      expect(mcpRouteHidden(ONLINE, path), path).toBe(false);
    }
    for (const path of ["/mcpx", "/oauthing", "/api/mcps"]) expect(mcpRouteHidden(LOCAL, path), path).toBe(false);
    for (const path of ["/mcp", "/oauth/token", "/oauth/register", "/oauth/revoke", "/.well-known/oauth-protected-resource/mcp", "/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"]) {
      expect(signInRequired(ONLINE, path), path).toBe(false);
    }
    for (const path of ["/oauth/authorize", "/api/mcp/list", "/api/mcp/create-key"]) expect(signInRequired(ONLINE, path), path).toBe(true);
    expect(ONLINE.mcpHttp).toBe("on");
    expect(LOCAL.mcpHttp).toBe("off");
    expect(LOCAL.mcpConfirmAboveMicroUsd).toBeNull();
  });

  it("lets anyone open Explore and its pages online, and nothing else; the free app keeps them behind setup", () => {
    for (const path of ["/explore", "/tools/video", "/features/cameras", "/explore/hero.webp"]) {
      expect(pagePublic(ONLINE, path), path).toBe(true);
      expect(signInRequired(ONLINE, path), path).toBe(false);
      expect(pagePublic(LOCAL, path), path).toBe(false);
    }
    for (const path of ["/explorer", "/toolsy", "/library", "/api/explore", "/api/tools/video"]) {
      expect(pagePublic(ONLINE, path), path).toBe(false);
      expect(signInRequired(ONLINE, path), path).toBe(true);
    }
  });
});

describe("the bot check", () => {
  it("is Turnstile online and nothing in the free app, which never loads it", () => {
    expect(ONLINE.botCheck).toBe("turnstile");
    expect(LOCAL.botCheck).toBe("none");
  });
});

describe("search engines and the release check", () => {
  it("keeps the online app out of search engines and leaves the free app alone", () => {
    expect(ONLINE.indexing).toBe("noindex");
    expect(LOCAL.indexing).toBe("default");
  });

  it("answers the release check and robots.txt without a sign-in, and nothing else under /api/health", () => {
    expect(signInRequired(ONLINE, "/api/health")).toBe(false);
    expect(signInRequired(ONLINE, "/robots.txt")).toBe(false);
    expect(signInRequired(ONLINE, "/api/health/more")).toBe(true);
    expect(signInRequired(ONLINE, "/api/healthz")).toBe(true);
  });
});

describe("Recast's name", () => {
  it("names the model underneath in the free app, and is just Recast online", () => {
    expect(LOCAL.recastNaming).toBe("model");
    expect(ONLINE.recastNaming).toBe("plain");
  });
});

describe("provider names", () => {
  it("are shown in the free app and hidden online, where the service also holds the keys and serves no Keys page", () => {
    expect(LOCAL.providerNames).toBe("shown");
    expect(ONLINE.providerNames).toBe("hidden");
    expect(keyRouteHidden(LOCAL, "/settings/keys")).toBe(false);
    expect(keyRouteHidden(ONLINE, "/settings/keys")).toBe(true);
    expect(keyRouteHidden(ONLINE, "/settings/storage")).toBe(false);
  });
});

describe("who pays the model providers", () => {
  it("the free app runs on the person's own keys; the online service holds and charges a prepaid balance", () => {
    expect(LOCAL.credits).toBe("own-keys");
    expect(ONLINE.credits).toBe("prepaid");
    expect(LOCAL.modelAccess).toBe("all");
    expect(ONLINE.modelAccess).toBe("by-credit");
  });

  it("serves plans and payments only where people pay from a balance", () => {
    for (const path of [...BILLING_ROUTES, "/api/billing/summary", `${PAYMENT_EVENT_ROUTE}/stripe`]) {
      expect(billingRouteHidden(LOCAL, path), path).toBe(true);
      expect(billingRouteHidden(ONLINE, path), path).toBe(false);
    }
    expect(billingRouteHidden(LOCAL, "/settings/planner")).toBe(false);
  });

  it("lets a payment processor report without a session, and nothing else of billing", () => {
    expect(signInRequired(ONLINE, `${PAYMENT_EVENT_ROUTE}/stripe`)).toBe(false);
    expect(signInRequired(ONLINE, `${PAYMENT_EVENT_ROUTE}/paystack`)).toBe(false);
    for (const path of ["/api/billing/summary", "/api/billing/load", "/settings/plan", "/api/billing/eventsx"]) expect(signInRequired(ONLINE, path), path).toBe(true);
  });

  it("keeps deleted files in Trash only online, where its routes exist", () => {
    expect(LOCAL.trashDays).toBe(0);
    expect(ONLINE.trashDays).toBe(7);
    for (const path of [...TRASH_ROUTES, "/api/library/trash/restore"]) {
      expect(trashRouteHidden(LOCAL, path), path).toBe(true);
      expect(trashRouteHidden(ONLINE, path), path).toBe(false);
    }
    expect(trashRouteHidden(LOCAL, "/api/library/trashy")).toBe(false);
    expect(signInRequired(ONLINE, "/api/library/trash")).toBe(true);
  });

  it("keeps Settings, Budget only where the budget is a setting", () => {
    expect(LOCAL.budget).toBe("settings");
    expect(ONLINE.budget).not.toBe("settings");
    for (const path of [...BUDGET_ROUTES, "/settings/budget/anything"]) {
      expect(budgetRouteHidden(LOCAL, path), path).toBe(false);
      expect(budgetRouteHidden(ONLINE, path), path).toBe(true);
    }
    expect(budgetRouteHidden(ONLINE, "/settings/budgets")).toBe(false);
    expect(budgetRouteHidden(ONLINE, "/settings")).toBe(false);
  });

  it("serves the support inbox only where there is one; the free app may still read a failed job's report to copy", () => {
    expect(LOCAL.support).toBe("public");
    expect(ONLINE.support).toBe("inbox");
    for (const path of [...SUPPORT_ROUTES, "/api/support/failure/job_1", "/api/support/content"]) {
      expect(supportRouteHidden(ONLINE, path, "POST"), path).toBe(false);
      expect(supportRouteHidden(LOCAL, path, "POST"), path).toBe(true);
    }
    expect(supportRouteHidden(LOCAL, "/api/support/failure/job_1", "GET")).toBe(false);
    expect(supportRouteHidden(LOCAL, "/contact", "GET")).toBe(true);
    expect(supportRouteHidden(LOCAL, "/contacts", "GET")).toBe(false);
    expect(supportRouteHidden(LOCAL, "/api/supportx", "POST")).toBe(false);
  });

  it("opens the contact page to visitors, and keeps the rest of support behind sign-in", () => {
    for (const path of CONTACT_ROUTES) {
      expect(signInRequired(ONLINE, path), path).toBe(false);
      expect(pagePublic(ONLINE, path) || !signInRequired(ONLINE, path), path).toBe(true);
    }
    expect(signInRequired(ONLINE, "/api/support/content")).toBe(true);
    expect(signInRequired(ONLINE, "/api/support/failure/job_1")).toBe(true);
  });

  it("takes providers' reports only where calls wait for them, without a session", () => {
    expect(LOCAL.providerEvents).toBe("poll");
    expect(ONLINE.providerEvents).toBe("webhook");
    expect(providerEventRouteHidden(LOCAL, `${PROVIDER_EVENT_ROUTE}/fal`)).toBe(true);
    expect(providerEventRouteHidden(ONLINE, `${PROVIDER_EVENT_ROUTE}/fal`)).toBe(false);
    expect(signInRequired(ONLINE, `${PROVIDER_EVENT_ROUTE}/fal`)).toBe(false);
    expect(signInRequired(ONLINE, "/api/provider-eventsx")).toBe(true);
    // A service that polls and has accounts still asks for a session there, as the route does not exist.
    expect(signInRequired({ ...ONLINE, providerEvents: "poll" }, `${PROVIDER_EVENT_ROUTE}/fal`)).toBe(true);
  });
});

describe("servicePages", () => {
  it("are none in the free app and on a host of their own online", () => {
    expect(LOCAL.servicePages).toBe("none");
    expect(ONLINE.servicePages).toBe("own-host");
  });
  it("serve every path of their host, pass Next's and static files, and hide their route elsewhere", () => {
    expect(servicePagesRoute(ONLINE, "Admin.Example.com:443", "admin.example.com", "/users")).toBe("serve");
    expect(servicePagesRoute(ONLINE, "admin.example.com", "admin.example.com", "/api/sign-in")).toBe("serve");
    expect(servicePagesRoute(ONLINE, "admin.example.com", "admin.example.com", "/_next/static/a.js")).toBe("pass");
    expect(servicePagesRoute(ONLINE, "admin.example.com", "admin.example.com", "/art/logo.webp")).toBe("pass");
    expect(servicePagesRoute(ONLINE, "app.example.com", "admin.example.com", "/users")).toBeNull();
    expect(servicePagesRoute(ONLINE, "app.example.com", "admin.example.com", SERVICE_PAGES_ROUTE)).toBe("hide");
    expect(servicePagesRoute(ONLINE, "app.example.com", "admin.example.com", `${SERVICE_PAGES_ROUTE}/users`)).toBe("hide");
    expect(servicePagesRoute(ONLINE, "admin.example.com", null, "/users")).toBeNull();
    expect(servicePagesRoute(LOCAL, "admin.example.com", "admin.example.com", "/users")).toBeNull();
    expect(servicePagesRoute(LOCAL, "admin.example.com", "admin.example.com", `${SERVICE_PAGES_ROUTE}/users`)).toBe("hide");
  });
});

describe("history", () => {
  it("shows everything in the free app and only what was paid for online", () => {
    expect(LOCAL.history).toBe("full");
    expect(ONLINE.history).toBe("charges");
  });
});

describe("guests", () => {
  it("look around Home, Create, the Editor and Recast online, and nothing more of a person's", () => {
    expect(LOCAL.guests).toBe("none");
    expect(ONLINE.guests).toBe("browse");
    for (const path of ["/", "/generate", "/generate?output=still", "/editor", "/editor/anything", "/recast"]) {
      const pathname = path.split("?")[0]!;
      expect(guestPage(ONLINE, pathname), path).toBe(true);
      expect(signInRequired(ONLINE, pathname), path).toBe(false);
      expect(guestPage(LOCAL, pathname), path).toBe(false);
    }
    for (const path of ["/library", "/usage", "/settings/account", "/settings/plan", "/generated", "/editorial", "/api/editor", "/api/jobs"]) {
      expect(guestPage(ONLINE, path), path).toBe(false);
      expect(signInRequired(ONLINE, path), path).toBe(true);
    }
  });

  it("make only the three public API reads without a session", () => {
    expect(GUEST_API_READS).toEqual(["/api/generate/caps", "/api/settings/roster", "/api/usage/estimate"]);
    for (const path of GUEST_API_READS) {
      expect(guestApiRead(ONLINE, path)).toBe(true);
      expect(signInRequired(ONLINE, path)).toBe(false);
      expect(guestApiRead(LOCAL, path)).toBe(false);
    }
    for (const path of ["/api/usage/estimate/more", "/api/usage", "/api/generate", "/api/jobs", "/api/projects", "/api/billing/summary", "/api/uploads"]) {
      expect(guestApiRead(ONLINE, path), path).toBe(false);
      expect(signInRequired(ONLINE, path), path).toBe(true);
    }
  });

  it("serves Storage, setup and Advanced only where the person sets the shared settings: Riff Online's are the service's own", () => {
    for (const path of [...OWN_SETTINGS_ROUTES, "/settings/storage/anything"]) {
      expect(ownSettingsRouteHidden(LOCAL, path), path).toBe(false);
      expect(ownSettingsRouteHidden(ONLINE, path), path).toBe(true);
    }
    expect(ownSettingsRouteHidden(ONLINE, "/settings")).toBe(false);
    expect(ownSettingsRouteHidden(ONLINE, "/settings/storages")).toBe(false);
    expect(ownSettingsRouteHidden(ONLINE, "/settings/advanced")).toBe(true);
    expect(ownSettingsRouteHidden(ONLINE, "/settings/account")).toBe(false);
  });
});
