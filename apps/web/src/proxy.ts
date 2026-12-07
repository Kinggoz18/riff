import { NextResponse, type NextRequest } from "next/server";
import { accountRouteHidden, billingRouteHidden, engagementRouteHidden, hiddenRouteTool, keyRouteHidden, SESSION_COOKIE, signInRequired } from "@riff/core";
import { deployment } from "@/brand";
import { crossSiteWrite, unsafeMethod } from "@/security/same-origin";

// Next reads the matcher without running this file, so it is written out here. Every page and API route passes through,
// apart from Next's own built files: a hidden tool, the sign-in rule and the cross-site check all apply to every route.
// `proxy.test.ts` checks that it covers every route in `DEPLOYMENT_TOOL_ROUTES` and `ACCOUNT_ROUTES`.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

const NOT_HERE = { message: "This is not part of this version of Riff.", hint: "Use the tools shown in the menu." };

export function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  // A tool this build leaves out answers as if it never existed, whatever link or saved page led here. So do the
  // sign-in page in a build where nobody signs in, plans and payments in a build where nobody pays Riff, and the
  // getting-started list, tips, questions and email links in a build without them.
  if (hiddenRouteTool(deployment, path) || accountRouteHidden(deployment, path) || billingRouteHidden(deployment, path) || keyRouteHidden(deployment, path) || engagementRouteHidden(deployment, path)) {
    if (path.startsWith("/api/")) return NextResponse.json(NOT_HERE, { status: 404 });
    return NextResponse.rewrite(new URL("/not-in-this-version", req.url), { status: 404 });
  }
  if (crossSiteWrite(req.method, req.headers)) {
    return NextResponse.json({ message: "This request came from another site.", hint: "Use Riff from its own window." }, { status: 403 });
  }
  const session = req.cookies.get(SESSION_COOKIE)?.value;
  // Where people sign in, a request that changes something with a session cookie must say where it came from, so a
  // request another site makes can never act with someone's session, even in a browser that sends no SameSite.
  if (session && unsafeMethod(req.method) && !req.headers.get("origin") && req.headers.get("sec-fetch-site") !== "same-origin") {
    return NextResponse.json({ message: "This request did not say where it came from.", hint: "Use Riff from its own window." }, { status: 403 });
  }
  // Without a session, pages go to sign-in and API routes answer 401. The session itself is checked by the route that
  // reads who is acting; this only spares a round trip for someone who is plainly signed out.
  if (!session && signInRequired(deployment, path)) {
    if (path.startsWith("/api/")) return NextResponse.json({ message: "Sign in to continue.", hint: "Sign in with your email, then try again." }, { status: 401 });
    const to = new URL("/sign-in", req.url);
    if (path !== "/") to.searchParams.set("next", `${path}${req.nextUrl.search}`);
    return NextResponse.redirect(to);
  }
  return NextResponse.next();
}
