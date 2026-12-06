import { NextResponse, type NextRequest } from "next/server";
import { BOT_PASS_COOKIE, SESSION_COOKIE, isRiffError, type BotPass } from "@riff/core";
import { finishGoogleSignIn, httpError, runAccountAction, startGoogleSignIn } from "@/composition";
import { clientCountry, clientIp } from "@/security/client-ip";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Account forms are small; anything larger is refused before it is parsed. */
const MAX_BODY_BYTES = 8 * 1024;

const COOKIE = { httpOnly: true, secure: true, sameSite: "lax", path: "/" } as const;

/** The remembered bot-check pass, set when a step passed a fresh check. */
function rememberPass(res: NextResponse, pass: BotPass | null | undefined): void {
  if (pass) res.cookies.set(BOT_PASS_COOKIE, pass.value, { ...COOKIE, expires: new Date(pass.expiresAt) });
}

/** Who is asking, for the account steps: address, browser, session and remembered pass, and the host they asked. */
function requestMeta(req: NextRequest) {
  return {
    ip: clientIp(req.headers),
    userAgent: req.headers.get("user-agent") ?? "",
    token: req.cookies.get(SESSION_COOKIE)?.value ?? null,
    pass: req.cookies.get(BOT_PASS_COOKIE)?.value ?? null,
    host: req.headers.get("host") ?? "",
    country: clientCountry(req.headers),
  };
}

// A path, not a full address: the browser stays on the host it came from (Next may see itself as localhost behind a
// proxy), so the cookies set here go with it.
const back = (path: string) => new NextResponse(null, { status: 303, headers: { Location: path, "Cache-Control": "no-store" } });

/**
 * Continue with Google starts here: the sign-in page posts its form (with the bot check's token, when it ran), and the
 * browser goes on to Google. A refused check, or Google not answering, goes back to sign-in, which says so in its words.
 */
async function startGoogle(req: NextRequest, next: string, token: string | null): Promise<NextResponse> {
  const meta = requestMeta(req);
  try {
    const out = await startGoogleSignIn(next, { token, pass: meta.pass, ip: meta.ip, host: meta.host });
    const res = NextResponse.redirect(out.url, { status: 303, headers: { "Cache-Control": "no-store" } });
    rememberPass(res, out.pass);
    return res;
  } catch (e) {
    return back(`/sign-in?problem=${isRiffError(e, "unauthorized") ? "check" : "google-failed"}&next=${encodeURIComponent(next)}`);
  }
}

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
    if (action === "google") {
      const text = await req.text();
      const form = new URLSearchParams(text.length <= MAX_BODY_BYTES ? text : "");
      const token = form.get("check");
      return startGoogle(req, form.get("next") ?? "/", token && token.length <= 2048 ? token : null);
    }
    const reply = await runAccountAction(action, await readBody(req), requestMeta(req));
    const res = NextResponse.json(reply.body, { headers: { "Cache-Control": "no-store" } });
    if (reply.session) res.cookies.set(SESSION_COOKIE, reply.session.token, { ...COOKIE, expires: new Date(reply.session.expiresAt) });
    else if (reply.session === null) res.cookies.set(SESSION_COOKIE, "", { ...COOKIE, maxAge: 0 });
    rememberPass(res, reply.pass);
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
  // A plain link still works where no check is needed (none set up, or a remembered pass).
  if (action === "google") return startGoogle(req, req.nextUrl.searchParams.get("next") ?? "/", null);
  if (action === "google-callback") {
    const out = await finishGoogleSignIn(req.nextUrl.searchParams, requestMeta(req));
    const res = back(out.location);
    if (out.session) res.cookies.set(SESSION_COOKIE, out.session.token, { ...COOKIE, expires: new Date(out.session.expiresAt) });
    return res;
  }
  return NextResponse.json({ message: "That account action does not exist.", hint: "Reload the page." }, { status: 404 });
}
