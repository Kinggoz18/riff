import { answerExtensionQuestion, httpError, readExtensionQuestion } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET ?job=<id>: what a running extension is asking, or { question: null }. */
export async function GET(req: Request) {
  try {
    const job = new URL(req.url).searchParams.get("job") ?? "";
    return Response.json({ question: await readExtensionQuestion(job) });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** POST { job, action: "accept" | "decline" | "cancel", content? } */
export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { job?: unknown; action?: unknown; content?: unknown };
    const ok = await answerExtensionQuestion(typeof body.job === "string" ? body.job : "", body);
    return Response.json({ ok });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
