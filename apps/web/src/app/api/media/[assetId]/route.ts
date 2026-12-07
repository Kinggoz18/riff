import { DEFAULT_PRESIGN_TTL_SEC, downloadExtension } from "@riff/core";
import { deployment } from "@/brand";
import { httpError, readGenerateAsset } from "@/composition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function toWeb(body: AsyncIterable<Uint8Array>): ReadableStream<Uint8Array> {
  const it = body[Symbol.asyncIterator]();
  return new ReadableStream({
    async pull(controller) {
      const { value, done } = await it.next();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    async cancel() {
      await it.return?.();
    },
  });
}

function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const start = m[1] ? Number(m[1]) : 0;
  const end = m[2] ? Number(m[2]) : size - 1;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > end) return null;
  return { start, end: Math.min(end, size - 1) };
}

export async function GET(req: Request, ctx: { params: Promise<{ assetId: string }> }) {
  try {
    const { assetId } = await ctx.params;
    const url = new URL(req.url);
    // `?trash=1` serves a file waiting in Trash, for the Trash view; everywhere else a trashed file is gone.
    const got = await readGenerateAsset(assetId, { trashed: url.searchParams.get("trash") === "1" });
    if (!got) return Response.json({ message: "The clip could not be saved.", hint: "Reshoot." }, { status: 404 });
    const poster = url.searchParams.get("poster") === "1";
    const download = url.searchParams.has("download");
    const key = poster ? got.asset.posterKey ?? (got.asset.kind === "image" ? got.asset.storageKey : null) : got.asset.storageKey;
    if (!key) return new Response(null, { status: 404 });
    // Where the deployment says so, the owner is checked here and the bytes come from the storage's own signed link, so a clip
    // never passes through this server. The browser keeps the link for half its life. A download keeps its file name, and a
    // storage that cannot sign a link (a local folder) returns null, so both are streamed as before. `?stream=1` also streams:
    // a frame read into a canvas (Use this frame, mark-up, a sized export) needs the file from this origin, because a storage
    // link on another origin taints the canvas unless the storage sends CORS headers.
    const stream = url.searchParams.get("stream") === "1";
    if (deployment.media === "redirect" && !download && !stream) {
      const link = await got.storage.presignGet(key, DEFAULT_PRESIGN_TTL_SEC);
      if (link) return new Response(null, { status: 302, headers: { Location: link, "Cache-Control": `private, max-age=${Math.floor(DEFAULT_PRESIGN_TTL_SEC / 2)}` } });
    }
    const rangeHeader = req.headers.get("range");
    const head = await got.storage.head(key);
    if (!head) return new Response(null, { status: 404 });
    const range = parseRange(rangeHeader, head.bytes);
    const obj = await got.storage.get(key, range ? { range: { start: range.start, end: range.end } } : undefined);
    if (!obj) return new Response(null, { status: 404 });
    const headers = new Headers();
    const imagePoster = poster && key === got.asset.posterKey;
    headers.set("Content-Type", imagePoster ? "image/png" : obj.info.contentType);
    headers.set("Accept-Ranges", "bytes");
    if (!download) headers.set("Cache-Control", poster ? "private, max-age=86400" : "private, max-age=3600");
    if (download && !poster) {
      headers.set("Content-Disposition", `attachment; filename="riff-${got.asset.id}.${downloadExtension(got.asset)}"`);
    }
    if (range && obj.range) {
      headers.set("Content-Range", `bytes ${obj.range.start}-${obj.range.end}/${head.bytes}`);
      headers.set("Content-Length", String(obj.range.end - obj.range.start + 1));
      return new Response(toWeb(obj.body), { status: 206, headers });
    }
    headers.set("Content-Length", String(head.bytes));
    return new Response(toWeb(obj.body), { status: 200, headers });
  } catch (e) {
    const err = httpError(e);
    return Response.json({ message: err.message, hint: err.hint }, { status: err.status });
  }
}
