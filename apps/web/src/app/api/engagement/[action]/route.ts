import { NextResponse, type NextRequest } from "next/server";
import { httpError, readEmailChoices, readEngagement, recordUsage, runEngagementAction } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A batch of usage records or one answer is small; anything larger is refused before it is parsed. */
const MAX_BODY_BYTES = 16 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

function failed(e: unknown) {
  const err = httpError(e);
  return NextResponse.json({ message: err.message, hint: err.hint }, { status: err.status, headers: NO_STORE });
}

/** `/api/engagement/state`: what the screens show the signed-in person now. `/api/engagement/email`: their email choices. */
export async function GET(_req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action !== "state" && action !== "email") return NextResponse.json({ message: "That action does not exist.", hint: "Reload the page." }, { status: 404, headers: NO_STORE });
  try {
    return NextResponse.json(action === "state" ? await readEngagement() : await readEmailChoices(), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}

/**
 * `/api/engagement/events`: the browser's usage records, sent with `sendBeacon` when the page is idle or hidden. It
 * answers 204 whatever happens, since nothing waits for it and a lost batch must never trouble the page.
 */
export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  const text = await req.text();
  if (action === "events") {
    if (text.length <= MAX_BODY_BYTES) {
      try {
        await recordUsage(JSON.parse(text) as unknown);
      } catch {
        // Not signed in, or not a batch: nothing is kept.
      }
    }
    return new NextResponse(null, { status: 204, headers: NO_STORE });
  }
  try {
    if (text.length > MAX_BODY_BYTES) return NextResponse.json({ message: "The form is too large.", hint: "Shorten it and try again." }, { status: 413, headers: NO_STORE });
    let body: unknown = {};
    try {
      body = text ? (JSON.parse(text) as unknown) : {};
    } catch {
      return NextResponse.json({ message: "The form could not be read.", hint: "Reload the page." }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(await runEngagementAction(action, body), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}
