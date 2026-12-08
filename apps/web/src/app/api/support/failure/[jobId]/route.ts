import { httpError, readFailureReport, sendFailureReport } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A failed job's report, for the free app to copy or open as an issue (`?prompt=1` includes the prompt and pictures). */
export async function GET(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  try {
    const { jobId } = await ctx.params;
    return Response.json(await readFailureReport(jobId, new URL(req.url).searchParams.get("prompt") === "1"), { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** Sends a failed job to the support inbox as a ticket with the job attached, where there is one; once per job. */
export async function POST(req: Request, ctx: { params: Promise<{ jobId: string }> }) {
  try {
    const { jobId } = await ctx.params;
    const text = await req.text();
    if (text.length > 8 * 1024) return Response.json({ message: "That note is too long.", hint: "Shorten it and try again." }, { status: 413 });
    let body: { includePrompt?: unknown; note?: unknown } = {};
    try {
      body = text ? (JSON.parse(text) as typeof body) : {};
    } catch {
      return Response.json({ message: "That report could not be read.", hint: "Reload the page and try again." }, { status: 400 });
    }
    return Response.json(await sendFailureReport(jobId, body.includePrompt === true, body.note));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
