import { httpError, listProviderExtensions, removeInstalledExtension, restoreBundledExtensions, setProviderExtension } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    return Response.json(await listProviderExtensions());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** PUT { id, enabled }: turn one provider extension on or off. */
export async function PUT(req: Request) {
  try {
    const body = (await req.json()) as { id?: unknown; enabled?: unknown };
    return Response.json(await setProviderExtension(typeof body.id === "string" ? body.id : "", body.enabled === true));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** DELETE { id }: remove an installed extension (a provider or a theme). */
export async function DELETE(req: Request) {
  try {
    const body = (await req.json()) as { id?: unknown };
    return Response.json(await removeInstalledExtension(typeof body.id === "string" ? body.id : ""));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

/** POST: put back the extensions that ship with Riff and were removed. */
export async function POST() {
  try {
    return Response.json(await restoreBundledExtensions());
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
