import { httpError, identity, prepareAssetDownload, type AssetDownloadItem } from "@/composition";
import { DOWNLOAD_TOKEN, downloadState, zipResponseBody } from "@/asset-download";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const fail = (e: unknown) => {
  const err = httpError(e);
  return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
};

function itemsOf(raw: unknown): AssetDownloadItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((item): AssetDownloadItem[] => {
    if (!item || typeof item !== "object") return [];
    const { id, name } = item as { id?: unknown; name?: unknown };
    if (typeof id !== "string" || !id || id.length > 100) return [];
    return [{ id, ...(typeof name === "string" ? { name } : {}) }];
  });
}

/**
 * "Download selected" in Assets. A JSON body with `check: true` answers whether these files fit in one zip, without
 * reading any of them, so the page can say so before the download starts. A form post (from a hidden frame, so the
 * browser saves the zip to disk itself) streams the zip: the person's own files as they were stored, one after another.
 */
export async function POST(req: Request) {
  try {
    const form = (req.headers.get("content-type") ?? "").includes("application/x-www-form-urlencoded");
    const input = form ? Object.fromEntries((await req.formData()).entries()) : ((await req.json().catch(() => ({}))) as Record<string, unknown>);
    let raw: unknown = input.items;
    if (typeof raw === "string") { try { raw = JSON.parse(raw); } catch { raw = []; } }
    const prepared = await prepareAssetDownload(itemsOf(raw));
    if (!form) return Response.json({ files: prepared.files.length, bytes: prepared.bytes });
    const user = await identity.currentUser();
    const token = typeof input.token === "string" && DOWNLOAD_TOKEN.test(input.token) ? input.token : null;
    const { body, length } = zipResponseBody(prepared.files, { owner: user.id, token });
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "application/zip",
        "Content-Length": String(length),
        "Content-Disposition": `attachment; filename="riff-assets-${new Date().toISOString().slice(0, 10)}.zip"`,
        "Cache-Control": "no-store",
        // A proxy in front (nginx) passes the zip on as it comes instead of holding it on its own disk.
        "X-Accel-Buffering": "no",
      },
    });
  } catch (e) {
    return fail(e);
  }
}

/** How a download started with `token` is going: working, done, failed or cancelled. */
export async function GET(req: Request) {
  try {
    const token = new URL(req.url).searchParams.get("token") ?? "";
    if (!DOWNLOAD_TOKEN.test(token)) return Response.json({ message: "That download is not known.", hint: "Start it again." }, { status: 400 });
    const user = await identity.currentUser();
    return Response.json({ state: downloadState(user.id, token) ?? "unknown" }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    return fail(e);
  }
}
