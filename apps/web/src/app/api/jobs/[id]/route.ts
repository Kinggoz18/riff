import { readFaceRecovery, readRecastSent, cancelGenerateJob, getGenerateJob, httpError, keepGenerateTake, retryGenerateQa, useGenerateTake } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function view(job: {
  id: string;
  displayName?: string;
  kind: string;
  status: string;
  payload: unknown;
  progress: unknown;
  result: unknown;
  error: unknown;
  cancelRequested: boolean;
  createdAt: string;
}) {
  return {
    id: job.id,
    displayName: job.displayName,
    kind: job.kind,
    status: job.status,
    payload: job.payload,
    progress: job.progress,
    result: job.result,
    error: job.error,
    cancelRequested: job.cancelRequested,
    createdAt: job.createdAt,
  };
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    const job = await getGenerateJob(id);
    if (!job) return Response.json({ message: "The job was not found.", hint: "Reload the page." }, { status: 404 });
    return Response.json({ ...view(job), ...await readFaceRecovery(job), ...await readRecastSent(job) });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await ctx.params;
    let action = "cancel";
    try {
      const body = (await req.json()) as { action?: string };
      if (typeof body?.action === "string" && body.action) action = body.action;
    } catch {
      action = "cancel";
    }
    if (action === "keep-take") {
      const kept = await keepGenerateTake(id);
      return Response.json(kept);
    }
    if (action === "use-take") {
      const used = await useGenerateTake(id);
      return Response.json(used);
    }
    if (action === "score-again") {
      const scored = await retryGenerateQa(id);
      return Response.json(view(scored));
    }
    const job = await cancelGenerateJob(id);
    if (!job) return Response.json({ message: "The job was not found.", hint: "Reload the page." }, { status: 404 });
    return Response.json({ ...view(job), ...await readFaceRecovery(job) });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
