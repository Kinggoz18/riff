import { httpError, loadRoleLists } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const result = await loadRoleLists();
    if (!result.ok) return Response.json(result, { status: 400 });
    return Response.json(result);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
