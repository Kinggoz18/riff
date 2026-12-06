import { httpError, readProviderCatalog } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The providers the app knows (Replicate, Fal and any a provider extension added) with the models each offers per role. */
export async function GET() {
  try {
    return Response.json(await readProviderCatalog());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
