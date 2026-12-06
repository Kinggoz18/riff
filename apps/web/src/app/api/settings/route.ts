import { httpError, readSettingsSnapshot, saveSettingsPatch } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  try {
    const includeDisk = new URL(req.url).searchParams.get("disk") === "1";
    return Response.json(await readSettingsSnapshot({ includeDisk }));
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}

export async function PUT(req: Request) {
  try {
    const body = (await req.json()) as Parameters<typeof saveSettingsPatch>[0];
    const snap = await saveSettingsPatch(body);
    return Response.json(snap);
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
