import { NextResponse, type NextRequest } from "next/server";
import { hiddenRouteTool } from "@riff/core";
import { deployment } from "@/brand";
import { crossSiteWrite } from "@/security/same-origin";

// Next reads the matcher without running this file, so it is written out here. `proxy.test.ts` checks that it covers every
// route in `DEPLOYMENT_TOOL_ROUTES`.
export const config = { matcher: ["/api/:path*", "/planner/:path*", "/settings/extensions/:path*"] };

export function proxy(req: NextRequest) {
  // A tool this build leaves out answers as if it never existed, whatever link or saved page led here.
  if (hiddenRouteTool(deployment, req.nextUrl.pathname)) {
    if (req.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ message: "This is not part of this version of Riff.", hint: "Use the tools shown in the menu." }, { status: 404 });
    }
    return NextResponse.rewrite(new URL("/not-in-this-version", req.url), { status: 404 });
  }
  if (crossSiteWrite(req.method, req.headers)) {
    return NextResponse.json({ message: "This request came from another site.", hint: "Use Riff from its own window." }, { status: 403 });
  }
  return NextResponse.next();
}
