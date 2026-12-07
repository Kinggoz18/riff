import { NextResponse, type NextRequest } from "next/server";
import { unsubscribeEmail } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * One-click unsubscribe (RFC 8058): the mail client posts `List-Unsubscribe=One-Click` here, and the unsubscribe page's
 * button posts here too. A GET changes nothing, so a link checker that opens every link never unsubscribes anyone.
 */
export async function POST(_req: NextRequest, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  const done = /^[A-Za-z0-9_-]{20,80}$/.test(token) ? await unsubscribeEmail(token).catch(() => null) : null;
  if (!done) return NextResponse.json({ message: "This unsubscribe link is not valid.", hint: "Change your email choices in Settings." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json(done, { headers: { "Cache-Control": "no-store" } });
}
