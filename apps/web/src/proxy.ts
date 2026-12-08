import { NextResponse, type NextRequest } from "next/server";
import { accountRouteHidden, billingRouteHidden, engagementRouteHidden, hiddenRouteTool, keyRouteHidden, mcpRouteHidden, providerEventRouteHidden, SERVICE_PAGES_ROUTE, servicePagesRoute, SESSION_COOKIE, signInRequired, trashRouteHidden, budgetRouteHidden, ownSettingsRouteHidden, supportRouteHidden } from "@riff/core";
import { deployment } from "@/brand";
import { crossSiteWrite, unsafeMethod } from "@/security/same-origin";

// Next reads the matcher without running this file, so it is written out here. Every page and API route passes through,
// apart from Next's own built files: a hidden tool, the sign-in rule and the cross-site check all apply to every route.
// `proxy.test.ts` checks that it covers every route in `DEPLOYMENT_TOOL_ROUTES` and `ACCOUNT_ROUTES`.
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };

const NOT_HERE = { message: "This is not part of this version of Riff.", hint: "Use the tools shown in the menu." };

/**
 * A rewrite that Next serves itself. Next compares a rewrite's origin with the address the server was started on
 * (`__NEXT_PRIVATE_ORIGIN`, set by `next start` and the standalone server) and fetches any other origin as an outside
 * site, but the URL it hands the proxy always says `localhost` for a server on 127.0.0.1. So the rewrite takes the
 * server's own host and port, and `skipProxyUrlNormalize` (next.config.ts) keeps Next from turning it back into
 * `localhost`. The protocol is the request's: behind a proxy that sends `X-Forwarded-Proto: https`, Next counts its own
 * address as https, and a rewrite to the http one would be fetched as an outside request, on a host the proxy does not
 * know, which sends it round again.
 */
function internalUrl(req: NextRequest, pathname: string): URL {
  const url = req.nextUrl.clone();
  url.pathname = pathname;
  const own = process.env.__NEXT_PRIVATE_ORIGIN;
  if (!own) return url;
  try {
    const origin = new URL(own);
    origin.protocol = req.nextUrl.protocol;
    return new URL(`${url.pathname}${url.search}`, origin.origin);
  } catch {
    return url;
  }
}

/**
 * The page or route a request is for. The proxy sees the request's own URL (`skipProxyUrlNormalize`), so a client
 * navigation may name a page with Next's RSC suffixes; every rule below reads the page without them.
 */
export function routePath(pathname: string): string {
  const bare = pathname.replace(/\.segments\/.*$/, "").replace(/\.(?:prefetch\.)?rsc$/, "");
  return bare === "/index" ? "/" : bare || "/";
}

export function proxy(req: NextRequest) {
  const path = routePath(req.nextUrl.pathname);
  // The services module's own pages (`servicePages`) have a host of their own, named when the server starts. Every request
  // there goes to them, after the same cross-site check; they do their own sign-in. Elsewhere their route does not exist.
  const service = servicePagesRoute(deployment, req.headers.get("host"), process.env.RIFF_SERVICE_PAGES_HOST?.trim() || null, path);
  if (service === "pass") return NextResponse.next();
  if (service === "serve") {
    if (crossSiteWrite(req.method, req.headers)) return NextResponse.json({ message: "This request came from another site." }, { status: 403 });
    const asked = req.nextUrl.pathname;
    return NextResponse.rewrite(internalUrl(req, `${SERVICE_PAGES_ROUTE}${asked === "/" ? "" : asked}`));
  }
  // A tool this build leaves out answers as if it never existed, whatever link or saved page led here. So do the
  // sign-in page in a build where nobody signs in, plans and payments in a build where nobody pays Riff, the
  // getting-started list, tips, questions and email links in a build without them, the service pages off their host, and
  // the AI-app endpoints where AI apps reach Riff on the person's own computer instead, and providers' reports where calls poll.
  if (service === "hide" || hiddenRouteTool(deployment, path) || accountRouteHidden(deployment, path) || billingRouteHidden(deployment, path) || keyRouteHidden(deployment, path) || engagementRouteHidden(deployment, path) || mcpRouteHidden(deployment, path) || providerEventRouteHidden(deployment, path) || budgetRouteHidden(deployment, path) || ownSettingsRouteHidden(deployment, path) || supportRouteHidden(deployment, path, req.method) || trashRouteHidden(deployment, path)) {
    if (path.startsWith("/api/") || path === "/mcp" || path.startsWith("/oauth/") || path.startsWith("/.well-known/")) return NextResponse.json(NOT_HERE, { status: 404 });
    const hidden = internalUrl(req, "/not-in-this-version");
    hidden.search = "";
    return NextResponse.rewrite(hidden, { status: 404 });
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
