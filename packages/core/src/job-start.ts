import { EDIT_LABELS, isEditOp } from "./jobs/edit.js";
import { planJobTool } from "./deployment.js";
import type { JobKind } from "./types.js";

/**
 * Where a job was started: the screen the person was on, or their AI app. It is read from the request that asked for the
 * job, never from what kind of job it is: one kind of job is started from several screens (a clip is improved in Create, the
 * Planner and the Editor), and a report that guessed from the kind sent whoever read it to the wrong one.
 */
export const START_SCREENS = {
  home: "Home", explore: "Explore", create: "Create", recast: "Recast", planner: "Planner", editor: "Editor", assets: "Assets", history: "History", settings: "Settings",
  "ai-app": "An AI app",
} as const;
export type StartScreen = keyof typeof START_SCREENS;
export const isStartScreen = (value: unknown): value is StartScreen => typeof value === "string" && Object.hasOwn(START_SCREENS, value);

const SCREEN_PATHS: ReadonlyArray<readonly [string, StartScreen]> = [
  ["/explore", "explore"], ["/generate", "create"], ["/recast", "recast"], ["/planner", "planner"], ["/editor", "editor"], ["/library", "assets"], ["/usage", "history"], ["/settings", "settings"],
];

/** The screen at a page's address (a whole address or its path), or null for one that starts no work. Only these names are ever kept. */
export function startScreenAt(address: string | null | undefined): StartScreen | null {
  if (!address) return null;
  const path = (/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)/i.exec(address)?.[1] ?? address.split(/[?#]/)[0]!) || "/";
  if (path === "/") return "home";
  return SCREEN_PATHS.find(([at]) => path === at || path.startsWith(`${at}/`))?.[1] ?? null;
}

/** The key on a job's payload that says where it was started. */
export const JOB_START_KEY = "startedFrom";

export function jobStartOf(payload: unknown): StartScreen | null {
  const value = payload && typeof payload === "object" ? (payload as Record<string, unknown>)[JOB_START_KEY] : null;
  return isStartScreen(value) ? value : null;
}

/** The payload saying where it was started. A payload made from an earlier job's says where this one was. */
export function withJobStart<P>(payload: P, start: StartScreen | null): P {
  if (!start || !payload || typeof payload !== "object" || Array.isArray(payload)) return payload;
  return { ...payload, [JOB_START_KEY]: start };
}

/** What a job does, in the words the screens use for it. */
export function jobWork(job: { kind: JobKind; payload: unknown }): string {
  const row = job.payload && typeof job.payload === "object" ? (job.payload as Record<string, unknown>) : {};
  switch (job.kind) {
    case "edit": return row.take ? "Improve clip" : isEditOp(row.op) ? EDIT_LABELS[row.op] : "Edit";
    case "image": return row.castSheet ? "Cast picture" : row.editSource ? "Improve picture" : row.shotPicture === "end" ? "End picture" : row.shotPicture ? "Shot picture" : "Picture";
    case "video": return row.quality === "final" ? "HD clip" : "Clip";
    case "plan": return row.mode === "improve" ? "Improve prompt" : row.mode === "scene" ? "Layout draft" : row.mode === "tailor" ? "Tailored direction" : "Plan";
    case "recast": return "Recast";
    case "stitch": return "Join the cut";
    case "export": return "Export";
    case "trim": return "Trim";
    case "cutout": return "Remove background";
    case "extension": return "Extension";
    case "qa": return "Check a take";
    case "tag": return "Tags";
    case "storage-migrate": return "Move files";
  }
}

/** The screen a job queued without its start can only have come from, by what it says it is for; null when it could be several. */
function onlyScreen(job: { kind: JobKind; payload: unknown }): string | null {
  const row = job.payload && typeof job.payload === "object" ? (job.payload as Record<string, unknown>) : {};
  if (job.kind === "plan") return { planner: "Planner", blocking: "Scene blocking", "recast-guided": "Recast", extensions: "Extensions", create: "Create" }[planJobTool(row) ?? "create"];
  if (job.kind === "recast") return "Recast";
  if (job.kind === "image" && row.castSheet) return "Planner";
  return null;
}

/** Where a job was started and what it does: "Planner, Improve clip". Only what it does, when nothing says where. */
export function jobSource(job: { kind: JobKind; payload: unknown }): string {
  const start = jobStartOf(job.payload);
  const screen = start ? START_SCREENS[start] : onlyScreen(job), work = jobWork(job);
  return screen && screen !== work ? `${screen}, ${work}` : work;
}
