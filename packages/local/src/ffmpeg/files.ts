import { mkdir, open, rm, stat } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { ByteStream, ObjectInfo, Storage } from "@riff/core";
import { RiffError } from "@riff/core";

const FAIL = () => new RiffError("internal", "The edit failed.", "Reshoot the failed shot, then export again.");

export function jobTmpDir(dataDir: string, jobId: string): string {
  return join(dataDir, "tmp", jobId.toLowerCase());
}

export async function writeObjectFile(storage: Storage, key: string, dest: string): Promise<void> {
  const got = await storage.get(key);
  if (!got) throw FAIL();
  await mkdir(dirname(dest), { recursive: true });
  const fh = await open(dest, "w");
  try {
    for await (const chunk of got.body) {
      await fh.write(chunk);
    }
  } finally {
    await fh.close();
  }
}

export async function* readFileChunks(path: string): ByteStream {
  const fh = await open(path, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    for (;;) {
      const { bytesRead } = await fh.read(buf, 0, buf.length, null);
      if (bytesRead === 0) break;
      yield Uint8Array.from(buf.subarray(0, bytesRead));
    }
  } finally {
    await fh.close();
  }
}

export async function putObjectFile(
  storage: Storage,
  key: string,
  path: string,
  contentType: string,
): Promise<ObjectInfo> {
  const st = await stat(path);
  return storage.put(key, readFileChunks(path), { contentType, contentLength: st.size });
}

export async function removeDir(path: string): Promise<void> {
  await rm(path, { recursive: true, force: true });
}

export async function removeStoragePrefix(storage: Storage, prefix: string): Promise<number> {
  let n = 0;
  let cursor: string | undefined;
  for (;;) {
    const page = await storage.list(prefix, cursor ? { cursor, limit: 200 } : { limit: 200 });
    for (const obj of page.items) {
      await storage.delete(obj.key);
      n += 1;
    }
    if (!page.nextCursor) break;
    cursor = page.nextCursor;
  }
  return n;
}
