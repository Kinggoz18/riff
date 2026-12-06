import { httpError, listUsageRows } from "@/composition";
import { pageFromUrl } from "@/settings/page-params";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const url = new URL(req.url);
    const from = url.searchParams.get("from") ?? undefined;
    const to = url.searchParams.get("to") ?? undefined;
    return Response.json(await listUsageRows(from, to, pageFromUrl(url)));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: "Usage could not be loaded.", hint: "Reload the page." }, { status: err.status });
  }
}
