import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { servicePage, type ServicePageRequest } from "@riff/web/service-pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// The proxy sends a request here only from the service pages' own host (`servicePagesRoute`); on any other host, and in
// a build without service pages, the route answers 404 before this runs. A page sets its own title.
export default async function ServicePageRoute({ params, searchParams }: { params: Promise<{ path?: string[] }>; searchParams: Promise<ServicePageRequest["query"]> }) {
  const [{ path = [] }, query, head] = await Promise.all([params, searchParams, headers()]);
  const page = await servicePage({ path, query, headers: head });
  if (page === null) notFound();
  return page;
}
