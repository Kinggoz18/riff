import type { ReactNode } from "react";

/**
 * The services module's own pages (`deployment.servicePages`), served on a host of their own. The free app has none: every
 * request for them answers 404. A build that has them names its module in `RIFF_SERVICE_PAGES_MODULE` (`next.config.ts`),
 * which takes this module's place and exports the same two functions.
 */
export type ServicePageRequest = {
  /** The path on the service pages' host, split into segments; empty for `/`. */
  path: string[];
  query: Record<string, string | string[] | undefined>;
  headers: Headers;
};

/** The page for a path, with its own `<title>`, or null for none (404). It may call Next's `redirect` and `notFound`. */
export async function servicePage(_request: ServicePageRequest): Promise<ReactNode | null> {
  return null;
}

/** The answer to an API request (`/api/...` on that host, with `path` after `/api/`), or null for none (404). */
export async function serviceApi(_request: Request, _path: string[]): Promise<Response | null> {
  return null;
}
