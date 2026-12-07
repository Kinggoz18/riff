import { httpError, readAppearance, setAppearance } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

function failed(e: unknown) {
  const err = httpError(e);
  return Response.json({ message: err.message, hint: err.hint }, { status: err.status, headers: NO_STORE });
}

/** How Riff looks for this person: System, Light or Dark. */
export async function GET() {
  try {
    return Response.json(await readAppearance(), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}

/** PUT { appearance }: save it; the answer carries the CSS to apply without a reload. */
export async function PUT(req: Request) {
  try {
    const body = (await req.json().catch(() => ({}))) as { appearance?: unknown };
    return Response.json(await setAppearance(body.appearance), { headers: NO_STORE });
  } catch (e) {
    return failed(e);
  }
}
