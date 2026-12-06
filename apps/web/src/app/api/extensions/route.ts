import { httpError, listExtensions, runExtension } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The tools listed in the data folder's extensions.json, with their inputs and listed cost. */
export async function GET() {
  try {
    return Response.json(await listExtensions());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** Queue one call. A tool with no listed price needs `confirmUnpriced: true`; `maxUsd` caps a priced one. */
export async function POST(req: Request) {
  try {
    const job = await runExtension((await req.json()) as Parameters<typeof runExtension>[0]);
    return Response.json({ id: job.id, status: job.status });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
