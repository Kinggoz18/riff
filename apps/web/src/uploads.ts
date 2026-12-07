import Busboy from "busboy";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { invalidInput } from "@riff/core";

export const UPLOAD_MAX_BYTES = 200 * 1024 * 1024;
/** Pictures are smaller: 20 MB. */
export const UPLOAD_IMAGE_MAX_BYTES = 20 * 1024 * 1024;
const bad = () => invalidInput("Use an image under 20 MB or a clip under 200 MB.", "Try another file.");

/** Bound every chunk before giving it to the multipart parser; never buffer the file. */
export async function readUpload(req: Request) {
  const declared = Number(req.headers.get("content-length"));
  if (declared > UPLOAD_MAX_BYTES + 65536) throw bad();
  if (!req.body) throw bad();
  const dir = await mkdtemp(join(tmpdir(), "riff-intake-"));
  const path = join(dir, "upload");
  const cleanup = () => rm(dir, { recursive: true, force: true });
  let filename = "Upload", type = "", count = 0, rejected = false;
  let write: Promise<void> | undefined;
  try {
    const parser = Busboy({ headers: { "content-type": req.headers.get("content-type") ?? "" }, limits: { files: 1, fields: 0, parts: 2, fileSize: UPLOAD_MAX_BYTES } });
    parser.on("fieldsLimit", () => { rejected = true; });
    parser.on("filesLimit", () => { rejected = true; });
    parser.on("partsLimit", () => { rejected = true; });
    parser.on("file", (name, file, info) => {
      type = info.mimeType;
      filename = (info.filename ?? "Upload").replace(/^.*[\\/]/, "").slice(0, 160) || "Upload";
      const limit = type.startsWith("image/") ? UPLOAD_IMAGE_MAX_BYTES : UPLOAD_MAX_BYTES;
      let bytes = 0;
      if (name !== "file") rejected = true;
      file.on("limit", () => { rejected = true; });
      const bound = new Transform({ transform(chunk: Buffer, _encoding, done) { bytes += chunk.length; done(bytes > limit ? bad() : null, chunk); } });
      write = pipeline(file, bound, createWriteStream(path));
      // Consume rejection immediately while the request pipeline finishes.
      void write.catch(() => { rejected = true; parser.destroy(bad()); });
    });
    const bound = new Transform({ transform(chunk: Buffer, _encoding, done) { count += chunk.length; done(count > UPLOAD_MAX_BYTES + 65536 ? bad() : null, chunk); } });
    await pipeline(Readable.fromWeb(req.body as never), bound, parser);
    if (write) await write;
    if (rejected || !write) throw bad();
    const size = (await stat(path)).size;
    return { name: filename, type, size, stream: () => createReadStream(path), cleanup };
  } catch {
    if (write) await write.catch(() => undefined);
    await cleanup();
    throw bad();
  }
}
