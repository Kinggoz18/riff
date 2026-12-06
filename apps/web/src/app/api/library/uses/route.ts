import { httpError, readAssetUses } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const ids = new URL(req.url).searchParams.getAll("id").filter(id => /^[A-Za-z0-9_]{1,64}$/.test(id)).slice(0, 12);
  if (!ids.length) return Response.json({ items: [] });
  try {
    return Response.json({ items: await readAssetUses(ids) });
  } catch (error) {
    const err = httpError(error);
    return Response.json({ message: "Project links could not be loaded.", hint: err.hint }, { status: err.status });
  }
}
