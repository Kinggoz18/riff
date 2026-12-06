import { httpError, mcpLaunchConfig } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The entry another app uses to launch Riff, with this install's paths. */
export async function GET() {
  try {
    return Response.json(await mcpLaunchConfig());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
