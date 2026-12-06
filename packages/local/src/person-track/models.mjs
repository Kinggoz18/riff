import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import { Readable, Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import files from "./model-files.json" with { type: "json" };

const checked = new Map();
export const personModelRoot = dataDir => join(dataDir, "models", "persons");
export async function personModelsReady(dataDir) {
  for (const file of files) {
    const path = join(personModelRoot(dataDir), file.path);
    let info;
    try { info = await stat(path); } catch { return false; }
    if (info.size !== file.bytes) return false;
    const stamp = `${info.size}:${info.mtimeMs}`;
    if (checked.get(path) === stamp) continue;
    const hash = createHash("sha256");
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    if (hash.digest("hex") !== file.sha256) return false;
    checked.set(path, stamp);
  }
  return true;
}

/** Setup downloads immutable local weights. Inference never downloads anything. */
export async function ensurePersonModels(dataDir, fetchFn = fetch) {
  if (await personModelsReady(dataDir)) return;
  for (const file of files) {
    const path = join(personModelRoot(dataDir), file.path);
    const temp = `${path}.part`;
    await mkdir(dirname(path), { recursive: true });
    const response = await fetchFn(file.url);
    if (!response.ok || !response.body) throw new Error("A local person model could not be downloaded.");
    const hash = createHash("sha256"); let bytes = 0;
    const verify = new Transform({ transform(chunk, _encoding, done) {
      bytes += chunk.length;
      if (bytes > file.bytes) return done(new Error("The local model file is too large."));
      hash.update(chunk); done(null, chunk);
    } });
    try {
      await pipeline(Readable.fromWeb(response.body), verify, createWriteStream(temp));
      if (bytes !== file.bytes || hash.digest("hex") !== file.sha256) throw new Error("The local model hash did not match.");
      await rename(temp, path);
    } catch (error) { await rm(temp, { force: true }); throw error; }
  }
}
