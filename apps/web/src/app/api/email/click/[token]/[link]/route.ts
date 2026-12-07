import { NextResponse, type NextRequest } from "next/server";
import { emailClicked } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * A link in an email was followed: counted, then sent on to the link's own address, which comes from the email that was
 * sent, never from the request. An unknown token or link goes to the app's home page.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ token: string; link: string }> }) {
  const { token, link } = await ctx.params;
  const n = Number(link);
  let to: string | null = null;
  if (/^[A-Za-z0-9_-]{20,80}$/.test(token) && Number.isInteger(n) && n >= 0 && n < 50) {
    to = (await emailClicked(token, n).catch(() => null))?.url ?? null;
  }
  return NextResponse.redirect(to ?? new URL("/", req.url), { status: 303, headers: { "Cache-Control": "no-store" } });
}
