import { httpError, readEditorView, runEditorAction } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function view(job: {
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

export async function GET(req: Request) {
  try {
    const data = await readEditorView(new URL(req.url).searchParams.get("project") ?? undefined);
    return Response.json({
      canvas: data.canvas, overlays: data.overlays, music: data.music,
      sequenceRevision: data.sequenceRevision, canUndo: data.canUndo, canRedo: data.canRedo,
      project: data.project,
      projects: data.projects,
      shots: data.shots,
      media: data.media,
      sounds: data.sounds,
      jobs: data.jobs.map(view),
      canGenerate: data.canGenerate,
      budget: data.budget,
      stitchAssetId: data.stitchAssetId,
      finishAvailable: data.finishAvailable,
    });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Parameters<typeof runEditorAction>[0];
    const result = await runEditorAction(body);
    return Response.json(result);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
