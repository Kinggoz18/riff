import type { Deployment, FrozenCompile, Job, ReferenceUse } from "@riff/core";
import { toolShown } from "@riff/core";
import { deployment as thisDeployment } from "@/brand";

export type HistoryRange = "7" | "30" | "all";
export const historyRange = (raw: string | null | undefined): HistoryRange => raw === "30" || raw === "all" ? raw : "7";

/**
 * The kinds History filters by where it shows only what was paid for (`deployment.history` "charges"), and the job kinds
 * each covers. A job of any other kind is under none of them.
 */
export const HISTORY_KIND_FILTERS = [
  { id: "image", label: "Image", kinds: ["image"] },
  { id: "video", label: "Video", kinds: ["video"] },
  { id: "edit", label: "Edit", kinds: ["edit", "cutout"] },
  { id: "recast", label: "Recast", kinds: ["recast"] },
  { id: "export", label: "Export", kinds: ["export", "stitch", "trim"] },
] as const satisfies ReadonlyArray<{ id: string; label: string; kinds: readonly Job["kind"][] }>;
export type HistoryKind = (typeof HISTORY_KIND_FILTERS)[number]["id"];

/** Done, failed or cancelled; null for every take. */
export type HistoryStatus = "done" | "failed" | "cancelled";

export const historyKind = (raw: string | null | undefined): HistoryKind | null => HISTORY_KIND_FILTERS.find((k) => k.id === raw)?.id ?? null;
export const historyStatus = (raw: string | null | undefined): HistoryStatus | null => (raw === "done" || raw === "failed" || raw === "cancelled" ? raw : null);

/** The History word for a job's kind ("Image", "Export"), or null for a kind History does not name. */
export function historyKindLabel(kind: Job["kind"]): string | null {
  return HISTORY_KIND_FILTERS.find((k) => (k.kinds as readonly string[]).includes(kind))?.label ?? null;
}

/** History's tabs where people pay from a balance: their takes, their statement and their storage. */
export type HistoryTab = "takes" | "balance" | "storage";
export const historyTab = (raw: string | null | undefined): HistoryTab => (raw === "balance" || raw === "storage" ? raw : "takes");

type TakePayload = {
  projectId?: string;
  memoryProjectId?: string;
  shotId?: string | null;
  sequenceClip?: { id?: string };
  sequenceRevision?: number;
  mode?: string;
  sceneShotId?: string;
  userText?: string;
  prompt?: string;
  short?: string;
  model?: string;
  quality?: string;
  references?: ReferenceUse[];
  compile?: FrozenCompile;
};

export function takePayload(job: Pick<Job, "payload">) {
  return (job.payload ?? {}) as TakePayload;
}

/** What a layout-drafting job produced: the drafted scene, or the plain line saying it could not be read. Null for any other job. */
export function sceneDraftOf(job: Pick<Job, "kind" | "payload" | "result">): { spec: unknown; line: string | null } | null {
  if (job.kind !== "plan" || takePayload(job).mode !== "scene") return null;
  const scene = (job.result as { scene?: { spec?: unknown; line?: string | null } } | null)?.scene;
  return { spec: scene?.spec ?? null, line: scene?.line ?? null };
}

/** Where a job's Open link goes. An deployment without the Planner opens a planned take where it can still be seen. */
export function takeDestination(job: Pick<Job, "id" | "kind" | "payload">, deployment: Deployment = thisDeployment) {
  const payload = takePayload(job);
  const canPlan = toolShown(deployment, "planner");
  const project = payload.projectId || payload.memoryProjectId;
  const params = new URLSearchParams();
  if (project) params.set("project", project);
  params.set("job", job.id);
  if (payload.sequenceClip?.id || ["stitch", "export", "trim", "edit"].includes(job.kind)) {
    if (payload.sequenceClip?.id) params.set("clip", payload.sequenceClip.id);
    else if (payload.shotId) params.set("shot", payload.shotId);
    return { label: "Open in Editor", href: `/editor?${params}` };
  }
  // A layout being drafted for Create has no shot to show; it belongs on Create, where the draft resumes.
  // A saved shot's layout draft opens that shot in Planner, where the drafted layout was saved.
  if (canPlan && job.kind === "plan" && payload.mode === "scene" && payload.sceneShotId) {
    params.delete("job");
    params.set("view", "board");
    params.set("shot", payload.sceneShotId);
    return { label: "Open the shot in Planner", href: `/planner?${params}` };
  }
  if (job.kind === "plan" && payload.mode === "scene" && !payload.shotId) {
    params.set("output", "video");
    params.set("scene", job.id);
    params.delete("job");
    return { label: "Open the layout in Create", href: `/generate?${params}` };
  }
  if (canPlan && (job.kind === "plan" || (payload.shotId && project))) {
    params.set("view", job.kind === "plan" ? "script" : "board");
    if (payload.shotId) params.set("shot", payload.shotId);
    params.set("tab", "review");
    return { label: "Open in Planner", href: `/planner?${params}` };
  }
  if (job.kind === "video" || job.kind === "image") {
    params.set("output", job.kind === "image" ? "still" : "video");
    params.set("section", "review");
    return { label: "Open in Create", href: `/generate?${params}` };
  }
  if (job.kind === "recast") return { label: "Open in Recast", href: "/recast" };
  return null;
}
