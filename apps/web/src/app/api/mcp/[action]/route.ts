import { NextResponse, type NextRequest } from "next/server";
import { httpError, oauthDecide, runMcpAction } from "@/composition";
import { clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 16 * 1024;
const NO_STORE = { "Cache-Control": "no-store" };

function failed(e: unknown) {
  const err = httpError(e);
  return NextResponse.json({ message: err.message, hint: err.hint }, { status: err.status, headers: NO_STORE });
}

/** `/api/mcp/list`: the person's keys and the apps they let use Riff. */
export async function GET(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  if (action !== "list") return NextResponse.json({ message: "That action does not exist.", hint: "Reload the page." }, { status: 404, headers: NO_STORE });
  try {
    return NextResponse.json(await runMcpAction("list", {}, { ip: clientIp(req.headers) }), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}

/** Make or revoke a key, disconnect an app, change a daily limit, or answer an app's sign-in request (`decide`). */
export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await ctx.params;
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return NextResponse.json({ message: "The form is too large.", hint: "Reload the page." }, { status: 413, headers: NO_STORE });
    let body: unknown = {};
    try {
      body = text ? (JSON.parse(text) as unknown) : {};
    } catch {
      return NextResponse.json({ message: "The form could not be read.", hint: "Reload the page." }, { status: 400, headers: NO_STORE });
    }
    return NextResponse.json(action === "decide" ? await oauthDecide(body, { ip: clientIp(req.headers) }) : await runMcpAction(action, body, { ip: clientIp(req.headers) }), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}
