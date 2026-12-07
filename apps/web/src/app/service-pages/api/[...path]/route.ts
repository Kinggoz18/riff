import { serviceApi } from "@riff/web/service-pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ path: string[] }> };

// API requests on the service pages' own host (`/api/...` there). The proxy keeps every other host out.
async function answer(request: Request, context: Context): Promise<Response> {
  const { path } = await context.params;
  return (await serviceApi(request, path)) ?? Response.json({ message: "Not found." }, { status: 404 });
}

export const GET = answer;
export const POST = answer;
export const PUT = answer;
export const PATCH = answer;
export const DELETE = answer;
