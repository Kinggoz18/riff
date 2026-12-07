import { readEditorView } from "@/composition";

function jobView(job: {
  id: string;
  kind: string;
  status: string;
  payload: unknown;
  progress: unknown;
  result: unknown;
  error: unknown;
  cancelRequested: boolean;
  createdAt: string;
  qa?: unknown;
}) {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    payload: job.payload,
    progress: job.progress,
    result: job.result,
    error: job.error,
    cancelRequested: job.cancelRequested,
    createdAt: job.createdAt,
    qa: job.qa ?? null,
  };
}

/**
 * What the Editor reads: `/api/editor` answers with it, and the Editor's page renders its first view from it on the server, so the
 * first clip starts loading with the page instead of after the Editor's own first read.
 */
export async function readEditorPayload(projectId?: string) {
  const data = await readEditorView(projectId);
  return {
    canvas: data.canvas, overlays: data.overlays, music: data.music,
    sequenceRevision: data.sequenceRevision, canUndo: data.canUndo, canRedo: data.canRedo,
    project: data.project,
    projects: data.projects,
    shots: data.shots,
    media: data.media,
    sounds: data.sounds,
    jobs: data.jobs.map(jobView),
    canGenerate: data.canGenerate,
    budget: data.budget,
    stitchAssetId: data.stitchAssetId,
    finishAvailable: data.finishAvailable,
  };
}
