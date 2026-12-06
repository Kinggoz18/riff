import { httpError, listThemes, setTheme } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await listThemes());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** PUT { theme }: choose the theme; the answer carries the CSS to apply without a reload. */
export async function PUT(req: Request) {
  try {
    const body = (await req.json()) as { theme?: unknown };
    return Response.json(await setTheme(typeof body.theme === "string" ? body.theme : ""));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
