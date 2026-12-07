import { httpError, oauthMetadata } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The MCP endpoint's protected-resource metadata (RFC 9728), at the well-known path and under the endpoint's own path. */
export async function GET() {
  try {
    return Response.json(await oauthMetadata("protected-resource"), { headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
