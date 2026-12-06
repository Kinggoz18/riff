import { RiffError } from "./errors.js";
import { DEFAULT_BUDGET, type BudgetCaps } from "./paid/budget.js";
import { RECAST_MODELS, recastModelOf, type RecastModelKey } from "./jobs/recast-models.js";
import type { JobKind } from "./types.js";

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
 * `on`: in this build. `hidden`: not in this build. The app never labels a tool as unfinished; the free app's Work in progress
 * tools are named only in the public repository's own docs (its README).
 */
export type ToolState = "on" | "hidden";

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
};

export type JobLoader = "plain" | "playful";

export const LOCAL: Deployment = {
  name: "local",
  tools: { planner: "on", "recast-guided": "on", blocking: "on", extensions: "on" },
  budget: "settings",
  autoReshoots: true,
  jobLoader: "plain",
};

export const ONLINE: Deployment = {
  name: "online",
  tools: { planner: "hidden", "recast-guided": "hidden", blocking: "hidden", extensions: "hidden" },
  budget: { ...DEFAULT_BUDGET, perJobRetries: 1 },
  autoReshoots: false,
  jobLoader: "playful",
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

/** Job kinds that only a tool's own screens start. Stitch and export are shared with the Editor, so they are not here. */
const TOOL_JOB_KINDS: Readonly<Record<DeploymentTool, readonly JobKind[]>> = {
  planner: ["plan"],
  "recast-guided": [],
  blocking: [],
  extensions: ["extension"],
};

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
