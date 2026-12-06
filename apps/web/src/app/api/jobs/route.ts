import { readFaceRecovery, httpError, enqueueGenerate, enqueueStylePackPreviews, listGenerateJobs } from "@/composition";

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
  qa?: unknown;
  approved?: boolean;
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
    qa: job.qa ?? null,
    approved: job.approved ?? false,
  };
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const groupId = url.searchParams.get("groupId") ?? "";
    const projectId = url.searchParams.get("projectId") ?? "";
    const limitRaw = Number(url.searchParams.get("limit") ?? "20");
    const limit = Number.isFinite(limitRaw) ? limitRaw : 20;
    if (!groupId && !projectId) return Response.json({ items: [], nextCursor: null });
    const page = await listGenerateJobs({ groupId, ...(projectId ? { projectId } : {}) }, limit, url.searchParams.get("take") ?? undefined);
    const items = await Promise.all(page.items.map(async job => ({ ...view(job), ...await readFaceRecovery(job) })));
    return Response.json({ items, nextCursor: page.nextCursor, spent: page.spent });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Parameters<typeof enqueueGenerate>[0] & {
      stylePackId?: string;
      retry?: boolean;
    };
    if (typeof body.stylePackId === "string" && body.stylePackId && body.output !== "still" && !body.retry) {
      const job = await enqueueStylePackPreviews({ stylePackId: body.stylePackId, groupId: body.groupId });
      if (!job) return Response.json({ skipped: true, stylePackId: body.stylePackId });
      return Response.json(view(job));
    }
    const job = await enqueueGenerate(body);
    if ("sameInputs" in job && job.sameInputs) return Response.json({ sameInputs: view(job.sameInputs) });
    return Response.json("reviewRequired" in job ? job : view(job));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
