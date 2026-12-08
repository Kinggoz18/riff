import { httpError, savePersonChoices } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Saves the signed-in person's own Models level or Quality (`person-choices.ts`). */
export async function PUT(req: Request) {
  try {
    const body = (await req.json()) as { tier?: unknown; qa?: unknown };
    return Response.json(await savePersonChoices({ tier: body?.tier, qa: body?.qa }));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
