import type { Deployment, FrozenCompile, Job, ReferenceUse } from "@riff/core";
import { toolShown } from "@riff/core";
import { deployment as thisDeployment } from "@/brand";

export type HistoryRange = "7" | "30" | "all";
export const historyRange = (raw: string | null | undefined): HistoryRange => raw === "30" || raw === "all" ? raw : "7";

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
