import { NextResponse, type NextRequest } from "next/server";
import { BOT_PASS_COOKIE } from "@riff/core";
import { httpError, sendContact } from "@/composition";
import { clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** A message is at most 5,000 characters; anything much larger is refused before it is parsed. */
const MAX_BODY_BYTES = 16 * 1024;

/**
 * The contact page's form, open to visitors and people signed in. A visitor's message carries the bot check's token; a
 * pass it earns is remembered as on the sign-in page. The answer is the ticket's number.
 */
export async function POST(req: NextRequest) {
  try {
    const text = await req.text();
    if (text.length > MAX_BODY_BYTES) return NextResponse.json({ message: "That message is too long.", hint: "Shorten it and try again." }, { status: 413 });
    let body: Record<string, unknown> = {};
    try {
      const parsed = text ? (JSON.parse(text) as unknown) : {};
      if (parsed && typeof parsed === "object") body = parsed as Record<string, unknown>;
    } catch {
      return NextResponse.json({ message: "That message could not be read.", hint: "Reload the page and try again." }, { status: 400 });
    }
    const token = typeof body.check === "string" && body.check.length > 0 && body.check.length <= 2048 ? body.check : null;
    const out = await sendContact(body, { token, pass: req.cookies.get(BOT_PASS_COOKIE)?.value ?? null, ip: clientIp(req.headers), host: req.headers.get("host") ?? "" });
    const res = NextResponse.json({ ref: out.ref }, { headers: { "Cache-Control": "no-store" } });
    if (out.pass) res.cookies.set(BOT_PASS_COOKIE, out.pass.value, { httpOnly: true, secure: true, sameSite: "lax", path: "/", expires: new Date(out.pass.expiresAt) });
    return res;
  } catch (e) {
    const err = httpError(e);
    return NextResponse.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
