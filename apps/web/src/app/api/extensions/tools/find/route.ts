import { httpError, findToolsOnServer } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { entry }: start the pasted server and list its tools. */
export async function POST(req: Request) {
  try {
    return Response.json(await findToolsOnServer((await req.json()) as Parameters<typeof findToolsOnServer>[0]));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
