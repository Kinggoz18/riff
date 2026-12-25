import { RiffError } from "./errors.js";
import { DEFAULT_BUDGET, type BudgetCaps } from "./paid/budget.js";
import { RECAST_MODELS, recastModelOf, type RecastModelKey } from "./jobs/recast-models.js";
import type { ProviderKind } from "./provider/models.js";
import type { JobKind, MicroUsd } from "./types.js";

/**
 * Which build of Riff this is. The free app and the online service run the same steps in the same order; a deployment is only a record
 * of settings that those steps read (the one-pipeline rule). Never branch on the deployment's name: add a field here instead,
 * so every difference between the two stays in this file.
 */
export const DEPLOYMENT_NAMES = ["local", "online"] as const;
export type DeploymentName = (typeof DEPLOYMENT_NAMES)[number];

/** Tools that one deployment leaves out on purpose. Every other tool is in both. */
export const DEPLOYMENT_TOOLS = ["planner", "recast-guided", "blocking", "extensions"] as const;
export type DeploymentTool = (typeof DEPLOYMENT_TOOLS)[number];

/**
 * `on`: in this build. `hidden`: not in this build. The app never labels a tool as unfinished; the free app's tools that are
 * under development are named only in the repository's docs and on the website.
 */
export type ToolState = "on" | "hidden";

export type BulkDownloadLimits = { maxFiles: number; maxBytes: number };

/** 100 files or 5 GB, whichever comes first. */
const BULK_DOWNLOAD: BulkDownloadLimits = { maxFiles: 100, maxBytes: 5 * 1024 ** 3 };

export type Deployment = {
  name: DeploymentName;
  tools: Readonly<Record<DeploymentTool, ToolState>>;
  /**
   * The call caps. "settings" lets people change them in Settings; a fixed set is part of what that deployment offers and cannot be
   * changed there. The online service allows one automatic retry after a provider error; failed runs are not billed, so a retry never
   * doubles a charge. Its one-call-per-step limit is enforced with the money holds, which know each step.
   */
  budget: BudgetCaps | "settings";
  /** Whether a failed quality check may start a reshoot on its own. A reshoot is a new paid call, so the online service leaves it to the person. */
  autoReshoots: boolean;
  /**
   * How a job that is still working is shown. `plain`: the status dot and a line of words, as the free app always has.
   * `playful`: the same words beside a small toy to play with while the job runs (the online service). Both say the same things.
   */
  jobLoader: JobLoader;
  /**
   * Who uses the app. `single`: the one person at this computer, with no sign-in. `accounts`: people sign in with their
   * email, and every record and file belongs to the person signed in.
   */
  identity: IdentityMode;
  /**
   * Where provider keys come from. `saved`: the person saves them in Settings, encrypted on this computer. `environment`:
   * the server's environment holds them; the app never saves, shows or changes a key.
   */
  secrets: SecretSource;
  /**
   * Who changes the shared settings (model roles, call caps, storage, retention). `person`: whoever uses the app, in
   * Settings. `service`: the service sets them, and a request to change them is refused.
   */
  settings: SettingsOwner;
  /** Whether the web server runs the job worker itself (`in-process`) or a separate worker process does (`separate`). */
  worker: WorkerPlacement;
  /**
   * How a media file reaches the browser once its owner is checked. `stream`: the app server sends the bytes, with range
   * requests (the free app, whose files are usually on this computer). `redirect`: the app answers with a short-lived signed link
   * from the storage, so the bytes come from the storage and its CDN and never pass through the app server (the online service).
   * A storage that cannot sign a link, such as a local folder, is always streamed. Pages that read a frame into a canvas ask
   * for media with CORS under `redirect`, so the storage must allow the app's origin.
   */
  media: MediaDelivery;
  /**
   * The check that a person, not a script, is asking for an email code or making an account through Google. `none`: no
   * check, and the page never loads one. `turnstile`: Cloudflare Turnstile, on those steps only and remembered for a time.
   */
  botCheck: BotCheckMode;
  /**
   * Who pays the model providers. `own-keys`: the person, with their own provider keys; Riff keeps no balance. `prepaid`:
   * the service, from credits the person loads first. Every paid call is held on the person's balance before it runs and
   * charged what the provider billed; plans, storage room and payments come with it.
   */
  credits: CreditMode;
  /**
   * Which models Create offers. `all`: every model the person has a key for. `by-credit`: while the person has no credit
   * of their own, only the models their free generations may use; the rest are shown locked until they add credit.
   */
  modelAccess: ModelAccess;
  /**
   * Whether screens, errors, emails and agent answers name a model's provider. `shown`: "Qwen Image 3 · Fal", because people
   * bring their own keys and pick between providers. `hidden`: "Qwen Image 3" only; the service chooses where a model runs.
   * Every screen gets a model's name from `modelLabel`, never by formatting a provider itself.
   */
  providerNames: ProviderNames;
  /**
   * How Recast is named. `model`: with the model it runs on ("Recast uses Kling Omni"), where people choose that model.
   * `plain`: just "Recast"; no screen, error, email or agent answer names the model underneath, because the service runs
   * Recast as its own tool. Every screen gets the name from `modelName`, `jobModel` or `recastUsesLine`.
   */
  recastNaming: RecastNaming;
  /**
   * What search engines are told. `default`: nothing; the free app runs on the person's own computer and serves no
   * `robots.txt`. `noindex`: every page carries `noindex, nofollow`, and `robots.txt` keeps crawlers out of the API.
   */
  indexing: Indexing;
  /**
   * How a file the person adds reaches storage. `server`: the browser sends it to the app, which stores it (the free app,
   * whose files are usually on this computer). `direct`: the browser sends it straight to the storage on a short-lived
   * signed link, so a large clip never passes through the app or its proxy, and the app then checks it as if it had
   * received it. A storage that cannot sign an upload link, such as a local folder, always goes through the app.
   */
  uploads: UploadRoute;
  /**
   * How a paid call learns that its provider has finished. `poll`: it asks the provider every few seconds (the free app,
   * which no provider can reach). `webhook`: the provider calls the service's own address when a request finishes, the
   * service checks the provider's signature and wakes the waiting call, which then reads the result as always; a slow
   * safety poll covers an event that never comes. Only a service with a public address can use it.
   */
  providerEvents: ProviderEventMode;
  /**
   * How long a deleted file waits in Trash, in days. 0: deleting removes the file at once (the free app, whose files are
   * on the person's own computer). Above 0: a deleted file, from Assets or a deleted project, leaves every list and stops
   * counting toward storage, can be restored until then, and is removed for good when the days pass, or at once with
   * Delete now or Empty trash.
   */
  trashDays: number;
  /**
   * The most one "Download selected" zip holds: files and bytes. Over either, the person is asked to pick fewer. The zip is
   * streamed from storage as it is made, so these keep one download's time and the server's outbound traffic in reason.
   */
  bulkDownload: BulkDownloadLimits;
  /**
   * Pages anyone may open without signing in or setting Riff up, by path prefix: Explore and its tool and feature pages, so
   * the works can be seen and shared. Every other page keeps its usual gate. API routes are never public.
   */
  publicPages: readonly string[];
  /**
   * What someone who is not signed in may do. `none`: nothing beyond the public pages (the free app has no sign-in at all).
   * `browse`: they also see Home, Create, the Planner, the Editor and Recast as they are, with empty states where a person's work would
   * be, and any action asks them to sign in, in place. Every write and every personal read still needs a session.
   */
  guests: GuestMode;
  /**
   * The getting-started list, short tips in place, short questions, usage records and email choices. `off`: none of it,
   * the app records nothing and the routes answer 404. `on`: the build supplies them (`EngagementService`); each one can
   * be turned off, and how often it appears changed, without a new build.
   */
  engagement: EngagementMode;
  /**
   * Where people get help. `public`: in the open; the Guide points to the public repository's issues and the website's
   * contact page, and a failed job's report is copied or opened as a filled-in issue (the free app sends nothing by itself).
   * `inbox`: the service's one support inbox (`SupportDesk`). The contact page, "Send this to Riff" under a failed take
   * and the Report button on a work all become tickets there, and the admin answers them by email.
   */
  support: SupportMode;
  /**
   * Pages the services module serves itself, on a host of their own, such as the service's own operator screens.
   * `none`: there are none, and their route answers 404 on every host. `own-host`: every request to the host named at run
   * time (`RIFF_SERVICE_PAGES_HOST`) goes to the services module's pages and nothing of the app is served there; their
   * route answers 404 on every other host. Their screens, sign-in and permissions are the services module's own.
   */
  servicePages: ServicePages;
  /**
   * How much of a take History shows. `full`: everything recorded, including what was sent to the model, each call and how
   * close the listed estimate came. `charges`: what the person asked for, the model's name, the result and what it cost
   * them, with filters by kind and status, and their balance and storage beside it; no request bodies, call records or
   * estimate checks.
   */
  history: HistoryDetail;
  /**
   * Whether the web process serves Riff's tools to AI apps over MCP's HTTP transport (`/mcp`), with the OAuth endpoints that
   * let an app sign in for a person and the person's API keys. `off`: the free app, whose AI apps start the stdio server
   * themselves; those routes answer 404. `on`: the online service, where each request acts for the person its token names.
   */
  mcpHttp: McpHttp;
  /**
   * Above this "up to" price, a clip an AI app asks for does not start at once: the answer carries a confirmation that the
   * app sends back after the person has seen the price. Null: anything within the app's own limit starts at once.
   */
  mcpConfirmAboveMicroUsd: MicroUsd | null;
  /**
   * How the price of work reads. `dollars`: what the provider charges the person's own key ("$0.04"). `credits`: what comes
   * off the person's balance, 100 credits to the dollar ("4 credits"). Money people pay (loads, fees, plans) is always in
   * their own currency. Every screen formats a job's price with `formatPrice`, never by itself.
   */
  prices: PriceUnit;
  /**
   * Where Explore's example clips come from. `bundled`: the free app ships them in its own `public/explore/`, beside the
   * posters, so Explore plays them offline and never reaches the media host. `host`: the online service streams them from
   * the media host (`WORK_MEDIA_BASE`).
   */
  workMedia: WorkMedia;
  /**
   * How the provider of each call is chosen. `keys`: each role's model runs on the provider it belongs to, as the person's
   * own keys allow (the free app). `service`: the service runs every new job on one active provider, Fal or Replicate,
   * named by the shared setting `activeProvider` (`ACTIVE_PROVIDER_KEY`) that only its admin changes
   * (`setActiveProvider`). Each job is stamped with it when it is queued and runs there to the end, so a switch drains:
   * jobs already queued or running finish on the provider they started on. Unset, the saved picks stand as they are.
   */
  providerChoice: ProviderChoice;
  /**
   * Which model a film is planned on: every plan and story, and Improve on a storyboard's shot (`planJobTool` "planner").
   * `by-level`: the Models level's own planner (the free app, where it follows the person's keys). A model: that one, at
   * every level and whichever provider the service runs on, because every picture and clip of a film is made from its plan.
   * Improve in Create keeps the level's own.
   */
  filmPlanner: FilmPlanner;
  /**
   * Which model looks at pictures and clips: the checks on a finished picture or take, and describing one (the roles qaVision
   * and describe). `by-level`: the Models level's own (the free app, where it follows the person's keys). A model: that one, at
   * every level and whichever provider the service runs on, so a fault is judged the same way everywhere.
   */
  checks: FixedModel;
};

/** The Models level's own model, or one model whatever the level and the provider. */
export type FixedModel = "by-level" | { provider: ProviderKind; id: string };
export type FilmPlanner = FixedModel;

export type ProviderChoice = "keys" | "service";

/** The providers a service can run every call on, one at a time. */
export const ACTIVE_PROVIDERS = ["fal", "replicate"] as const;
export type ActiveProvider = (typeof ACTIVE_PROVIDERS)[number];

/** The shared setting that names the active provider, where `providerChoice` is "service". */
export const ACTIVE_PROVIDER_KEY = "activeProvider";

/**
 * The shared setting that lets people pick models of either provider, where `providerChoice` is "service". Work nobody picks a
 * model for still runs on the active provider; a picked model runs, and is priced, on its own.
 */
export const BOTH_PROVIDERS_KEY = "bothProviders";

/** The shared setting that says which provider is not answering, and until when it is left alone (`ProviderTrouble`). */
export const PROVIDER_TROUBLE_KEY = "providerTrouble";
/** Per provider, the time (ms) new work goes to the other one until. */
export type ProviderTrouble = Partial<Record<ActiveProvider, number>>;

export function parseProviderTrouble(raw: unknown): ProviderTrouble {
  const row = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  return Object.fromEntries(ACTIVE_PROVIDERS.flatMap((provider) => (typeof row[provider] === "number" ? [[provider, row[provider]]] : [])));
}

export function isActiveProvider(value: unknown): value is ActiveProvider {
  return typeof value === "string" && (ACTIVE_PROVIDERS as readonly string[]).includes(value);
}

/** The provider every new job runs on: the saved one where the service chooses, else none (the person's keys choose). */
export function activeProviderFor(deployment: Pick<Deployment, "providerChoice">, saved: unknown): ActiveProvider | null {
  return deployment.providerChoice === "service" && isActiveProvider(saved) ? saved : null;
}

/**
 * The shared setting a service keeps for one provider: its own model roster (`modelRoster:replicate`) and its own role
 * picks (`modelRoles:fal`). Where they are saved, a job on that provider reads them in place of the plain ones, so a job
 * queued before a switch still finds its provider's models while it drains.
 */
export function providerSettingKey(key: "modelRoster" | "modelRoles", provider: ActiveProvider): string {
  return `${key}:${provider}`;
}

export type JobLoader = "plain" | "playful";
export type IdentityMode = "single" | "accounts";
export type SecretSource = "saved" | "environment";
export type SettingsOwner = "person" | "service";
export type WorkerPlacement = "in-process" | "separate";
export type MediaDelivery = "stream" | "redirect";
export type BotCheckMode = "none" | "turnstile";
export type CreditMode = "own-keys" | "prepaid";
export type ModelAccess = "all" | "by-credit";
export type ProviderNames = "shown" | "hidden";
export type EngagementMode = "off" | "on";
export type SupportMode = "public" | "inbox";
export type RecastNaming = "model" | "plain";
export type Indexing = "default" | "noindex";
export type UploadRoute = "server" | "direct";
export type ServicePages = "none" | "own-host";
export type HistoryDetail = "full" | "charges";
export type McpHttp = "off" | "on";
export type ProviderEventMode = "poll" | "webhook";
export type GuestMode = "none" | "browse";
export type PriceUnit = "dollars" | "credits";
export type WorkMedia = "bundled" | "host";

export const LOCAL: Deployment = {
  name: "local",
  tools: { planner: "on", "recast-guided": "on", blocking: "on", extensions: "on" },
  budget: "settings",
  autoReshoots: true,
  jobLoader: "plain",
  identity: "single",
  secrets: "saved",
  settings: "person",
  worker: "in-process",
  media: "stream",
  botCheck: "none",
  credits: "own-keys",
  modelAccess: "all",
  providerNames: "shown",
  recastNaming: "model",
  indexing: "default",
  uploads: "server",
  providerEvents: "poll",
  trashDays: 0,
  bulkDownload: BULK_DOWNLOAD,
  publicPages: [],
  guests: "none",
  engagement: "off",
  support: "public",
  servicePages: "none",
  history: "full",
  mcpHttp: "off",
  mcpConfirmAboveMicroUsd: null,
  prices: "dollars",
  workMedia: "bundled",
  providerChoice: "keys",
  filmPlanner: "by-level",
  checks: "by-level",
};

export const ONLINE: Deployment = {
  name: "online",
  tools: { planner: "on", "recast-guided": "hidden", blocking: "hidden", extensions: "hidden" },
  // A project may hold a whole film, made and remade; the balance and the daily caps are what limit its spending.
  budget: { ...DEFAULT_BUDGET, perJobRetries: 1, perProjectCalls: 2_000, perProjectRetries: 200 },
  autoReshoots: false,
  jobLoader: "playful",
  identity: "accounts",
  secrets: "environment",
  settings: "service",
  worker: "separate",
  media: "redirect",
  botCheck: "turnstile",
  credits: "prepaid",
  modelAccess: "by-credit",
  providerNames: "hidden",
  recastNaming: "plain",
  indexing: "noindex",
  uploads: "direct",
  providerEvents: "webhook",
  trashDays: 7,
  bulkDownload: BULK_DOWNLOAD,
  publicPages: ["/explore", "/tools", "/features"],
  guests: "browse",
  engagement: "on",
  support: "inbox",
  servicePages: "own-host",
  history: "charges",
  mcpHttp: "on",
  mcpConfirmAboveMicroUsd: 2_000_000,
  prices: "credits",
  workMedia: "host",
  providerChoice: "service",
  filmPlanner: { provider: "replicate", id: "openai/gpt-5.6-sol" },
  checks: { provider: "replicate", id: "google/gemini-3-pro" },
};

const DEPLOYMENTS: Record<DeploymentName, Deployment> = { local: LOCAL, online: ONLINE };

/**
 * The deployment a build runs as, from `RIFF_DEPLOYMENT`. Unset means the free app. Any other value stops the app at start, so a
 * misspelt setting can never quietly turn an online build into the free app or the reverse.
 */
export function deploymentFor(value: string | undefined | null): Deployment {
  const name = value?.trim() || "local";
  if (!(DEPLOYMENT_NAMES as readonly string[]).includes(name)) {
    throw new RiffError("invalid_input", `RIFF_DEPLOYMENT is "${name}", which is not a deployment.`, `Use one of: ${DEPLOYMENT_NAMES.join(", ")}.`);
  }
  return DEPLOYMENTS[name as DeploymentName];
}

export function toolState(deployment: Deployment, tool: DeploymentTool): ToolState {
  return deployment.tools[tool];
}

export function toolShown(deployment: Deployment, tool: DeploymentTool): boolean {
  return deployment.tools[tool] !== "hidden";
}

/**
 * The pages and API routes that belong to each tool. A hidden tool's routes answer 404 before any of their code runs, so
 * hiding a link is only presentation and the route itself is the gate. `/api/planner` is not listed: it also serves the
 * projects every tool shares, so its Planner actions are refused one by one (`plannerActionRefusal`).
 */
export const DEPLOYMENT_TOOL_ROUTES: Readonly<Record<DeploymentTool, readonly string[]>> = {
  planner: ["/planner"],
  "recast-guided": [],
  blocking: ["/api/blocking"],
  extensions: ["/settings/extensions", "/api/extensions"],
};

function under(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

/** The tool a page or API route belongs to, in any deployment; null for a route every deployment serves. */
export function routeTool(pathname: string): DeploymentTool | null {
  return DEPLOYMENT_TOOLS.find((tool) => DEPLOYMENT_TOOL_ROUTES[tool].some((prefix) => under(pathname, prefix))) ?? null;
}

/** The tool whose route this is, when that tool is hidden in this deployment; null when the route may be served. */
export function hiddenRouteTool(deployment: Deployment, pathname: string): DeploymentTool | null {
  const tool = routeTool(pathname);
  return tool && deployment.tools[tool] === "hidden" ? tool : null;
}

/** A link's state in this deployment, from its path alone: hidden or on. Query and hash are ignored. */
export function linkState(deployment: Deployment, href: string): ToolState {
  const tool = routeTool(href.split(/[?#]/)[0] ?? "");
  return tool ? deployment.tools[tool] : "on";
}

/** Whether a page may be opened without signing in or setting Riff up in this deployment (`publicPages`). Never an API route. */
/** The tools a guest may look around (`deployment.guests` is "browse"): Home exactly, and each tool with its own pages. */
export const GUEST_TOOL_PAGES = ["/generate", "/editor", "/recast", "/planner"] as const;

/** True for a page a guest may open without signing in. */
export function guestPage(deployment: Deployment, pathname: string): boolean {
  if (deployment.guests !== "browse" || pathname.startsWith("/api/")) return false;
  return pathname === "/" || GUEST_TOOL_PAGES.some((prefix) => under(pathname, prefix));
}

/**
 * The only API reads a guest's page makes without a session, each with nothing of anyone's in it: what the models take,
 * the service's model list, and a price (whose route answers a guest only for a question naming no one's own work).
 * Every other API route, every write among them, still needs a session.
 */
export const GUEST_API_READS = ["/api/generate/caps", "/api/settings/roster", "/api/usage/estimate"] as const;

/** True for an API read a guest may make (`GUEST_API_READS`), exactly that path. */
export function guestApiRead(deployment: Deployment, pathname: string): boolean {
  return deployment.guests === "browse" && (GUEST_API_READS as readonly string[]).includes(pathname);
}

export function pagePublic(deployment: Deployment, pathname: string): boolean {
  return !pathname.startsWith("/api/") && deployment.publicPages.some((prefix) => under(pathname, prefix));
}

/** The sign-in page and the account API. Only a deployment where people sign in serves them; the free app answers 404. */
export const ACCOUNT_ROUTES = ["/sign-in", "/api/account"] as const;

/** The release check a deploy reads (`GET /api/health`): no sign-in, no database, only "ok" and the version. */
export const HEALTH_ROUTE = "/api/health";

/** True for the sign-in page or the account API in a deployment without sign-in, which answer as if they never existed. */
export function accountRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.identity !== "accounts" && ACCOUNT_ROUTES.some((prefix) => under(pathname, prefix));
}

/** The keys page. Only a deployment where people bring their own keys serves it; where the service holds them, it answers 404. */
export const KEY_ROUTES = ["/settings/keys", "/api/settings/test-key"] as const;

/** True for the keys page in a deployment whose keys come from the server's environment. */
/**
 * The pages and routes of settings that one person owns: Storage, its connection test, moving files to a new bucket,
 * the first-run setup (keys and storage), and Advanced (file retention, auto-tagging, letting apps start paid jobs,
 * choosing models for every shot). Only a deployment where the person sets the shared settings has them. Where the
 * service owns them (`settings` is "service") they are not built at all (`page.own-settings.tsx`, `next.config.ts`),
 * and these paths answer 404 and are never linked.
 */
export const OWN_SETTINGS_ROUTES = ["/settings/storage", "/api/settings/test-storage", "/api/settings/migrate", "/onboarding", "/settings/advanced"] as const;

/** True for a page or route of the person's own settings where the service owns the settings. */
export function ownSettingsRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.settings === "service" && OWN_SETTINGS_ROUTES.some((prefix) => under(pathname, prefix));
}

/** Settings → Budget. Only a deployment where the person sets their own caps serves it; elsewhere the caps are fixed. */
export const BUDGET_ROUTES = ["/settings/budget"] as const;

/** True for the Budget page where caps are fixed (`deployment.budget` is not "settings"), which answers 404. */
export function budgetRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.budget !== "settings" && BUDGET_ROUTES.some((prefix) => under(pathname, prefix));
}

/** The contact page and the support API. Only a deployment with a support inbox serves them; the free app answers 404. */
export const SUPPORT_ROUTES = ["/contact", "/api/support"] as const;
/** Where a failed job's report is read to copy: the one support route the free app keeps, and only to read. */
export const FAILURE_REPORT_ROUTE = "/api/support/failure";
/** The contact page and its form, open to visitors as well as people signed in. */
export const CONTACT_ROUTES = ["/contact", "/api/support/contact"] as const;

/** True for a support route without a support inbox (`deployment.support` is "public"), except reading a report to copy. */
export function supportRouteHidden(deployment: Deployment, pathname: string, method: string): boolean {
  if (deployment.support === "inbox") return false;
  if (method === "GET" && under(pathname, FAILURE_REPORT_ROUTE)) return false;
  return SUPPORT_ROUTES.some((prefix) => under(pathname, prefix));
}

export function keyRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.secrets !== "saved" && KEY_ROUTES.some((prefix) => under(pathname, prefix));
}

/** Plans, credits and payments. Only a deployment where people pay from a balance serves them; the free app answers 404. */
export const BILLING_ROUTES = ["/settings/plan", "/api/billing"] as const;

/**
 * Where a payment processor reports a payment. It sends no session: the route checks the processor's signature instead,
 * and only a verified report moves money.
 */
export const PAYMENT_EVENT_ROUTE = "/api/billing/events";

/**
 * Where a provider reports that a request has finished (`/api/provider-events/<provider>`). It sends no session: the route
 * checks the provider's signature, and a verified report only wakes the call waiting on that request.
 */
export const PROVIDER_EVENT_ROUTE = "/api/provider-events";

/** True for the provider report route in a deployment that polls, which answers as if it never existed. */
export function providerEventRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.providerEvents !== "webhook" && under(pathname, PROVIDER_EVENT_ROUTE);
}

/** Trash's routes. Only a deployment that keeps deleted files a while serves them; the free app answers 404. */
export const TRASH_ROUTES = ["/api/library/trash"] as const;

/** True for a Trash route in a deployment that removes deleted files at once. */
export function trashRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.trashDays <= 0 && TRASH_ROUTES.some((prefix) => under(pathname, prefix));
}

/** True for a plans or payments route in a deployment without credits, which answers as if it never existed. */
export function billingRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.credits !== "prepaid" && BILLING_ROUTES.some((prefix) => under(pathname, prefix));
}

/** The engagement API, email choices in Settings, and where email links land (unsubscribe, opens, clicks, reports). */
export const ENGAGEMENT_ROUTES = ["/api/engagement", "/api/email", "/email", "/settings/email"] as const;

/**
 * Where an email's links and the email service's reports arrive. They carry no session: an unguessable token in the
 * link, or the email service's signature, says what they are about.
 */
export const EMAIL_LINK_ROUTES = ["/api/email", "/email"] as const;

/** True for an engagement route in a deployment without engagement, which answers as if it never existed. */
export function engagementRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.engagement !== "on" && ENGAGEMENT_ROUTES.some((prefix) => under(pathname, prefix));
}

/**
 * Where the services module's own pages are served inside the app (`servicePages`). Nobody links here: on the service
 * pages' host every request is sent here, and on any other host the route answers as if it never existed.
 */
export const SERVICE_PAGES_ROUTE = "/service-pages";

/**
 * What the app does with a request because of the services module's pages. `serve`: it is for the service pages' host,
 * so it goes to their route (`SERVICE_PAGES_ROUTE`), whatever its path; `pass`: Next's own files and the app's static
 * files, which every host serves; `hide`: the service pages' route asked for on another host, or in a deployment without
 * them; null: an ordinary request for the app. `host` is the request's host name; `pagesHost` the one named at run time.
 */
export function servicePagesRoute(deployment: Deployment, host: string | null, pagesHost: string | null, pathname: string): "serve" | "pass" | "hide" | null {
  const own = deployment.servicePages === "own-host" && !!pagesHost && !!host && hostName(host) === hostName(pagesHost);
  if (own) {
    if (pathname.startsWith("/_next/") || pathname === "/favicon.ico") return "pass";
    if (!pathname.startsWith("/api/") && /\.[a-z0-9]{2,5}$/i.test(pathname.split("/").pop() ?? "")) return "pass";
    return "serve";
  }
  return under(pathname, SERVICE_PAGES_ROUTE) ? "hide" : null;
}

/** A host header or name without its port, in lower case. */
function hostName(host: string): string {
  return host.trim().toLowerCase().replace(/:\d+$/, "");
}

/**
 * Riff's tools for AI apps over HTTP: the MCP endpoint, the OAuth endpoints and metadata an app signs in through, the
 * consent page, and the API behind the person's keys and connected apps. Only `mcpHttp` "on" serves them.
 */
export const MCP_HTTP_ROUTES = ["/mcp", "/oauth", "/api/mcp", "/settings/connect", "/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"] as const;

/**
 * The MCP routes an AI app calls without a session: the endpoint checks the app's bearer token, and the OAuth endpoints
 * check the request itself. The consent page (`/oauth/authorize`) and `/api/mcp` are not among them: a person signs in.
 */
export const MCP_TOKEN_ROUTES = ["/mcp", "/oauth/token", "/oauth/register", "/oauth/revoke", "/.well-known/oauth-protected-resource", "/.well-known/oauth-authorization-server", "/.well-known/openid-configuration"] as const;

/** True for an MCP-over-HTTP route in a deployment that does not serve one, which answers as if it never existed. */
export function mcpRouteHidden(deployment: Deployment, pathname: string): boolean {
  return deployment.mcpHttp !== "on" && MCP_HTTP_ROUTES.some((prefix) => under(pathname, prefix));
}

/**
 * Whether a page or API route needs a signed-in person. Only where people sign in, and never for the sign-in page, the
 * account API, a payment processor's reports, a provider's reports, the release check, the deployment's public pages, Next's own files or the
 * app's static files (a last segment with a file extension: art, fonts, icons, `robots.txt`).
 */
export function signInRequired(deployment: Deployment, pathname: string): boolean {
  if (deployment.identity !== "accounts") return false;
  if (ACCOUNT_ROUTES.some((prefix) => under(pathname, prefix))) return false;
  if (deployment.credits === "prepaid" && under(pathname, PAYMENT_EVENT_ROUTE)) return false;
  if (deployment.engagement === "on" && EMAIL_LINK_ROUTES.some((prefix) => under(pathname, prefix))) return false;
  if (deployment.providerEvents === "webhook" && under(pathname, PROVIDER_EVENT_ROUTE)) return false;
  if (pathname === HEALTH_ROUTE) return false;
  if (deployment.support === "inbox" && CONTACT_ROUTES.some((prefix) => under(pathname, prefix))) return false;
  if (deployment.mcpHttp === "on" && MCP_TOKEN_ROUTES.some((prefix) => under(pathname, prefix))) return false;
  if (pagePublic(deployment, pathname)) return false;
  if (guestPage(deployment, pathname) || guestApiRead(deployment, pathname)) return false;
  if (pathname.startsWith("/_next/")) return false;
  if (!pathname.startsWith("/api/") && /\.[a-z0-9]{2,5}$/i.test(pathname.split("/").pop() ?? "")) return false;
  return true;
}

/**
 * Projects are shared by every tool, and `/api/planner` serves them: it opens, makes, copies, renames and deletes them, and
 * its read makes the first one. These actions stay in every deployment; the route's other actions are the Planner's own.
 */
export const PROJECT_ACTIONS = ["select-project", "create-project", "duplicate-project", "rename-project", "delete-project"] as const;

/** Why an `/api/planner` action may not run in this deployment, or null when it may. */
export function plannerActionRefusal(deployment: Deployment, action: unknown): RiffError | null {
  if (deployment.tools.planner !== "hidden") return null;
  return typeof action === "string" && (PROJECT_ACTIONS as readonly string[]).includes(action) ? null : refused("planner");
}

/**
 * Job kinds that only a tool's own screens start. Stitch and export are shared with the Editor, so they are not here. A
 * plan job is not here either: its kind runs every text call that writes for a screen, and what it is for is in its
 * payload (`planJobTool`).
 */
const TOOL_JOB_KINDS: Readonly<Record<DeploymentTool, readonly JobKind[]>> = {
  planner: [],
  "recast-guided": [],
  blocking: [],
  extensions: ["extension"],
};

/**
 * The tool whose own work a plan job is, from its payload's `mode`, read the way the worker reads it (`assertPlanPayload`):
 * - no mode: a plan, a revision or a pasted script, the Planner's own work;
 * - `scene`: a layout draft for a blocked shot, Scene blocking's;
 * - `tailor`: a Recast direction cut to the room Riff's guided lines leave, the guided Recast route's (a one-step model
 *   writes its own request and has no room to tailor);
 * - `improve`: one prompt rewritten. Improving a Planner shot (`improve.planner`) is the Planner's; improving a prompt in
 *   Create belongs to no tool that a deployment hides, so it is null and runs wherever Create does.
 */
export function planJobTool(payload: unknown): DeploymentTool | null {
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  if (body.mode === "scene") return "blocking";
  if (body.mode === "tailor") return "recast-guided";
  if (body.mode === "improve") {
    const improve = body.improve && typeof body.improve === "object" ? (body.improve as Record<string, unknown>) : {};
    return improve.planner === true ? "planner" : null;
  }
  return "planner";
}

/**
 * Recast's own route (motion guide, masks, scene description, piece by piece) runs on the models without `direct`; the
 * one-step model does the replacement itself. An deployment that hides the guided route offers only the one-step models.
 */
export function recastModelsFor(deployment: Deployment): readonly RecastModelKey[] {
  const guided = deployment.tools["recast-guided"] !== "hidden";
  return RECAST_MODELS.filter((row) => guided || row.direct === true).map((row) => row.key);
}

/** The Recast model a take uses in this deployment: the saved choice when this deployment offers it, otherwise its first. */
export function recastModelIn(deployment: Deployment, saved: RecastModelKey | null | undefined): RecastModelKey {
  const allowed = recastModelsFor(deployment);
  if (saved && allowed.includes(saved)) return saved;
  const first = allowed[0];
  if (!first) throw new RiffError("unsupported", "Recast has no model in this deployment.", "Check the deployment's Recast models.");
  return first;
}

function refused(tool: DeploymentTool): RiffError {
  const what: Record<DeploymentTool, string> = {
    planner: "Planner",
    "recast-guided": "This Recast route",
    blocking: "Scene blocking",
    extensions: "Extensions",
  };
  return new RiffError("unsupported", `${what[tool]} is not part of this version of Riff.`, "Use the tools shown in the menu.");
}

/**
 * Why a job may not start in this deployment, or null when it may. The queue asks this before it writes a job, so a hidden
 * tool cannot be reached through an old link, a saved form or the MCP server either.
 */
export function deploymentRefusal(deployment: Deployment, kind: JobKind, payload: unknown): RiffError | null {
  for (const tool of DEPLOYMENT_TOOLS) {
    if (deployment.tools[tool] === "hidden" && TOOL_JOB_KINDS[tool].includes(kind)) return refused(tool);
  }
  const body = payload && typeof payload === "object" ? (payload as Record<string, unknown>) : {};
  // A plan job is refused by what it is for, not by its kind: a hidden Planner keeps its plans out, and Create's Improve still runs.
  if (kind === "plan") {
    const tool = planJobTool(body);
    if (tool && deployment.tools[tool] === "hidden") return refused(tool);
  }
  if (deployment.tools.blocking === "hidden" && kind === "video" && body.layout !== undefined && body.layout !== null) return refused("blocking");
  // A Recast take runs on the model in its payload, and the worker falls back to Riff's guided default when there is none.
  // An deployment without the guided route takes only a one-step model. An export runs no model, and a take that already
  // carries a routing error stops with that error, which says more than this one.
  if (deployment.tools["recast-guided"] === "hidden" && kind === "recast" && body.quality !== "export" && !body.routingError) {
    const pick = body.faceModel && typeof body.faceModel === "object" ? (body.faceModel as { provider: string; id: string }) : null;
    if (recastModelOf(pick as Parameters<typeof recastModelOf>[0])?.direct !== true) return refused("recast-guided");
  }
  return null;
}
