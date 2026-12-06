import type { StorageTestResult } from "@riff/core";

const FAIL: StorageTestResult = {
  ok: false,
  message: "The bucket link could not be fetched.",
  hint: "Allow GET on the signed URL, then test again.",
};

/** GET a presigned URL from outside the app process. Streams the body; never buffers a video. */
export async function checkOutsideGet(
  url: string,
  fetchFn: typeof fetch,
  expect: { bytes: number; contentType: string },
): Promise<StorageTestResult> {
  let res: Response;
  try {
    res = await fetchFn(url, { method: "GET" });
  } catch {
    return FAIL;
  }
  if (!res.ok) return FAIL;
  const type = (res.headers.get("content-type") ?? "").split(";")[0]!.trim();
  if (type && type !== expect.contentType) {
    return { ok: false, message: "The bucket returned the wrong file type.", hint: "Check the bucket and test again." };
  }
  let n = 0;
  if (res.body) {
    const reader = res.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) n += value.byteLength;
      }
    } finally {
      reader.releaseLock();
    }
  } else {
    const buf = new Uint8Array(await res.arrayBuffer());
    n = buf.byteLength;
  }
  if (n !== expect.bytes) {
    return { ok: false, message: "The bucket returned the wrong size.", hint: "Check the bucket and test again." };
  }
  return { ok: true, latencyMs: 0 };
}
