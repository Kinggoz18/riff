import { RiffError } from "../errors.js";
import type { ByteStream } from "../storage.js";
import { refuseLiveFetch } from "./live-mode.js";

async function* readWebStream(body: ReadableStream<Uint8Array>): ByteStream {
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value) yield value;
    }
  } finally {
    reader.releaseLock();
  }
}

/** GET a URL and yield its body. Never buffers the whole file. */
export async function streamUrl(opts: {
  url: string;
  fetch: typeof fetch;
  timeoutMs: number;
  signal?: AbortSignal;
}): Promise<{ contentType: string; body: ByteStream }> {
  if (!/^https?:\/\//i.test(opts.url)) {
    throw new RiffError("provider_rejected", "The model returned a link that cannot be saved.", "Reshoot.");
  }
  refuseLiveFetch(opts.fetch, opts.url);
  const timeout = AbortSignal.timeout(opts.timeoutMs);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  let res: Response;
  try {
    res = await opts.fetch(opts.url, { signal });
  } catch {
    throw new RiffError("timeout", "The clip could not be saved.", "Reshoot.");
  }
  if (!res.ok || !res.body) {
    try {
      await res.text();
    } catch {
      // Discard.
    }
    throw new RiffError("provider_unavailable", "The clip could not be saved.", "Reshoot.");
  }
  const contentType = (res.headers.get("content-type") ?? "application/octet-stream").split(";")[0]!.trim() || "application/octet-stream";
  return { contentType, body: readWebStream(res.body) };
}
