import { expect, it, vi } from "vitest";
import { readUpload, UPLOAD_MAX_BYTES } from "./uploads";

it("rejects declared oversized uploads before consuming or parsing the request", async () => {
  const read = vi.fn();
  const request = { headers: new Headers({ "content-length": String(UPLOAD_MAX_BYTES + 65537), "content-type": "malformed" }), get body() { read(); return null; } } as unknown as Request;
  await expect(readUpload(request)).rejects.toThrow("under 200 MB");
  expect(read).not.toHaveBeenCalled();
});
it("streams the actual file bytes and rejects extra multipart files", async () => {
  const form = new FormData();
  form.set("file", new File(["binary-picture"], "still.png", { type: "image/png" }));
  const file = await readUpload(new Request("http://localhost/upload", { method: "POST", body: form }));
  try {
    const chunks: Buffer[] = [];
    for await (const chunk of file.stream()) chunks.push(chunk);
    expect(Buffer.concat(chunks).toString()).toBe("binary-picture");
    expect(file.size).toBe(14);
  } finally { await file.cleanup(); }
  form.append("file", new File(["extra"], "second.png", { type: "image/png" }));
  await expect(readUpload(new Request("http://localhost/upload", { method: "POST", body: form }))).rejects.toThrow();
});
it("caps untrusted chunked bodies before passing an oversized chunk to the parser", async () => {
  let reads = 0;
  const body = new ReadableStream<Uint8Array>({ pull(controller) { reads++; controller.enqueue(new Uint8Array(UPLOAD_MAX_BYTES + 65537)); controller.close(); } });
  const req = new Request("http://localhost/upload", { method: "POST", body, duplex: "half", headers: { "content-type": "multipart/form-data; boundary=bound" } } as RequestInit);
  await expect(readUpload(req)).rejects.toThrow("under 200 MB");
  expect(reads).toBe(1);
});
it("lets the proxy pass whole uploads: Next truncates proxied bodies at 10 MB unless raised", async () => {
  const config = (await import("../next.config")).default;
  expect(Number(config.experimental?.proxyClientMaxBodySize)).toBeGreaterThanOrEqual(UPLOAD_MAX_BYTES + 65536);
});
