import { httpError, runEditorAction } from "@/composition";
import { readEditorPayload } from "@/editor-payload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    return Response.json(await readEditorPayload(new URL(req.url).searchParams.get("project") ?? undefined));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as Parameters<typeof runEditorAction>[0];
    const result = await runEditorAction(body);
    return Response.json(result);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
