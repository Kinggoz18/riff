import { readFaceRecovery, readRecastSent, enqueueRecast, httpError, listRecastJobs } from "@/composition";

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
  };
}

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const groupId = url.searchParams.get("groupId") ?? "";
    const limitRaw = Number(url.searchParams.get("limit") ?? "20");
    const limit = Number.isFinite(limitRaw) ? limitRaw : 20;
    if (!groupId) return Response.json({ items: [], nextCursor: null });
    const page = await listRecastJobs(groupId, limit);
    const items = await Promise.all(page.items.map(async job => ({ ...view(job), ...await readFaceRecovery(job), ...await readRecastSent(job) })));
    return Response.json({ items, nextCursor: page.nextCursor, spent: page.spent });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Parameters<typeof enqueueRecast>[0];
    const job = await enqueueRecast(body);
    return Response.json(view(job));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
