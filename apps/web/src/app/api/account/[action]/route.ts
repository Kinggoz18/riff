import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE } from "@riff/core";
import { finishGoogleSignIn, httpError, runAccountAction, startGoogleSignIn } from "@/composition";
import { clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Account forms are small; anything larger is refused before it is parsed. */
const MAX_BODY_BYTES = 8 * 1024;

const COOKIE = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

async function readBody(req: NextRequest): Promise<unknown> {
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) return null;
  try {
    return text ? (JSON.parse(text) as unknown) : {};
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  try {
    const { action } = await ctx.params;
    const reply = await runAccountAction(action, await readBody(req), {
      ip: clientIp(req.headers),
      userAgent: req.headers.get("user-agent") ?? "",
      token: req.cookies.get(SESSION_COOKIE)?.value ?? null,
    });
    const res = NextResponse.json(reply.body, { headers: { "Cache-Control": "no-store" } });
    if (reply.session) res.cookies.set(SESSION_COOKIE, reply.session.token, { ...COOKIE, expires: new Date(reply.session.expiresAt) });
    else if (reply.session === null) res.cookies.set(SESSION_COOKIE, "", { ...COOKIE, maxAge: 0 });
    return res;
  } catch (e) {
    const err = httpError(e);
    return NextResponse.json({ message: err.message, hint: err.hint }, { status: err.status, headers: { "Cache-Control": "no-store" } });
  }
}

/**
 * Continue with Google: `/api/account/google?next=…` sends the browser to Google, and Google sends it back to
 * `/api/account/google-callback`, which sets the session and goes on. Both are top-level navigations, so the session
 * cookie (SameSite=Lax) is set on a page the person asked for.
 */
export async function GET(req: NextRequest, ctx: { params: Promise<{ action: string }> }) {
  const { action } = await ctx.params;
  // A path, not a full address: the browser stays on the host it came from (Next may see itself as localhost behind a
  // proxy), so the session cookie set here goes with it.
  const back = (path: string) => new NextResponse(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });
  if (action === "google") {
    try {
      return NextResponse.redirect(await startGoogleSignIn(req.nextUrl.searchParams.get("next") ?? "/"), { status: 303, headers: { "Cache-Control": "no-store" } });
    } catch {
      return back("/sign-in?problem=google");
    }
  }
  if (action === "google-callback") {
    const out = await finishGoogleSignIn(req.nextUrl.searchParams, {
      ip: clientIp(req.headers),
      userAgent: req.headers.get("user-agent") ?? "",
      token: req.cookies.get(SESSION_COOKIE)?.value ?? null,
    });
    const res = back(out.location);
    if (out.session) res.cookies.set(SESSION_COOKIE, out.session.token, { ...COOKIE, expires: new Date(out.session.expiresAt) });
    return res;
  }
  return NextResponse.json({ message: "That account action does not exist.", hint: "Reload the page." }, { status: 404 });
}
