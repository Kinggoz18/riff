export const dynamic = "force-dynamic";

/** Fixed when the app is built (`RIFF_RELEASE`, set by the build that deploys it); "dev" otherwise. */
const VERSION = process.env.RIFF_RELEASE?.trim() || "dev";

/**
 * The release check a deploy reads: no sign-in, no database, no work. It says only that the web process answers, and
 * which release it is.
 */
export function GET() {
  return Response.json({ status: "ok", version: VERSION }, { headers: { "Cache-Control": "no-store" } });
}
