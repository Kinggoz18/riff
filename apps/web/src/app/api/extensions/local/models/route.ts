import { httpError, findLocalModels } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { address, key?, id? }: the models that model server lists. */
export async function POST(req: Request) {
  try {
    return Response.json(await findLocalModels((await req.json()) as Parameters<typeof findLocalModels>[0]));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
