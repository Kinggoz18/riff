import { httpError, oauthMetadata } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The authorization server's metadata (RFC 8414), also served for OpenID discovery, which AI apps try in turn. */
export async function GET() {
  try {
    return Response.json(await oauthMetadata("authorization-server"), { headers: { "cache-control": "public, max-age=3600", "access-control-allow-origin": "*" } });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
