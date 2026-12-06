import { httpError, parseProviderKind, runKeyTest } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { key?: string; provider?: string };
    const result = await runKeyTest(typeof body.key === "string" ? body.key : "", parseProviderKind(body.provider));
    if (!result.ok) return Response.json(result, { status: 400 });
    return Response.json(result);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
