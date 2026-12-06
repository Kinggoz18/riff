import { httpError, saveLocalModelsExtension } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** POST { id?, name, address, key?, models }: add or change a local-models provider and turn it on. */
export async function POST(req: Request) {
  try {
    return Response.json(await saveLocalModelsExtension((await req.json()) as Parameters<typeof saveLocalModelsExtension>[0]));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
