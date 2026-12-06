/**
 * In the free app there is no sign-in: anything that can send a request to the local server can spend. A web page the person happens to have
 * open must not be able to do that. A request that changes something is refused when the browser says it came from another
 * site, or names an Origin that is not this host. Requests with neither (scripts, tests, the MCP launcher) pass.
 */
/** A request that may change something. */
export function unsafeMethod(method: string): boolean {
  return method !== "GET" && method !== "HEAD" && method !== "OPTIONS";
}

export function crossSiteWrite(method: string, headers: { get(name: string): string | null }): boolean {
  if (!unsafeMethod(method)) return false;
  const site = headers.get("sec-fetch-site");
  if (site === "cross-site") return true;
  const origin = headers.get("origin");
  if (!origin || origin === "null") return origin === "null";
  const host = headers.get("host");
  try {
    return !host || new URL(origin).host !== host;
  } catch {
    return true;
  }
}
