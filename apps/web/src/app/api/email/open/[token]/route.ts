import { NextResponse } from "next/server";
import { emailOpened } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A transparent 1×1 GIF. */
const PIXEL = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");

/** An email's picture was loaded: the email counts as opened. Always answers the picture, whatever the token. */
export async function GET(_req: Request, ctx: { params: Promise<{ token: string }> }) {
  const { token } = await ctx.params;
  if (/^[A-Za-z0-9_-]{20,80}$/.test(token)) await emailOpened(token).catch(() => undefined);
  return new NextResponse(new Uint8Array(PIXEL), { headers: { "Content-Type": "image/gif", "Cache-Control": "no-store, private", "Content-Length": String(PIXEL.length) } });
}
