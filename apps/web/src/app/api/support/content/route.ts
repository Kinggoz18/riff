import { httpError, reportContent } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Reports an Explore work: a reason and an optional note (the Terms' report button). It becomes a ticket. */
export async function POST(req: Request) {
  try {
    const text = await req.text();
    if (text.length > 4096) return Response.json({ message: "That report is too long.", hint: "Shorten the note." }, { status: 413 });
    let body: unknown = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      return Response.json({ message: "That report could not be read.", hint: "Reload the page and try again." }, { status: 400 });
    }
    return Response.json(await reportContent(body));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
