import { httpError, readPlanner, runPlannerAction } from "@/composition";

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
  approved?: boolean;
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
    approved: job.approved === true,
  };
}

export async function GET(req: Request) {
  try {
    const groupId = new URL(req.url).searchParams.get("groupId") ?? undefined;
    const data = await readPlanner(groupId, new URL(req.url).searchParams.get("project") ?? undefined);
    // Everything the read returns reaches the page; only each job is narrowed to what the page shows. A field listed by
    // hand here was dropped twice (spent, routing), so the response is the read itself.
    return Response.json({ ...data, jobs: data.jobs.map(view) });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Parameters<typeof runPlannerAction>[0];
    const result = await runPlannerAction(body);
    if (Array.isArray(result)) return Response.json({ items: result.map(view) });
    if (result && typeof result === "object" && "kind" in result) return Response.json(view(result as Parameters<typeof view>[0]));
    return Response.json(result);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
