import { deployment } from "@/brand";

export const dynamic = "force-static";

/**
 * Where the deployment keeps the app out of search engines (`deployment.indexing`), crawlers are kept out of the API;
 * every page also says `noindex`. The free app serves none.
 */
export function GET() {
  if (deployment.indexing !== "noindex") return new Response("Not found", { status: 404 });
  return new Response("User-agent: *\nDisallow: /api/\n", { headers: { "Content-Type": "text/plain; charset=utf-8" } });
}
