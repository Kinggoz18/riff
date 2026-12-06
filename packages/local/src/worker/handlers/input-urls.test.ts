import { resolve } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Storage } from "@riff/core";
import { styleCoverUrl } from "./input-urls.js";

function bucket(kind: "s3" | "local") {
  const objects = new Map<string, { bytes: number; contentType: string }>();
  const puts: string[] = [];
  const storage = {
    kind,
    head: async (key: string) => (objects.has(key) ? ({ key } as never) : null),
    put: async (key: string, body: Uint8Array, opts: { contentType: string }) => { puts.push(key); objects.set(key, { bytes: body.byteLength, contentType: opts.contentType }); return { key } as never; },
    presignGet: async (key: string) => `https://bucket.example.com/${key}?X-Amz-Signature=abc`,
  } as unknown as Storage;
  return { storage, puts, objects };
}

describe("styleCoverUrl", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("sends a built-in cover to a live model as a presigned HTTPS link, stored once", async () => {
    vi.stubEnv("RIFF_PUBLIC_DIR", resolve(__dirname, "../../../../../apps/web/public"));
    vi.stubEnv("VITEST", "");
    vi.stubEnv("RIFF_FAKE_PROVIDER", "");
    vi.stubEnv("NODE_ENV", "production");
    const { storage, puts, objects } = bucket("s3");
    const first = await styleCoverUrl("/styles/clay.webp", storage);
    const second = await styleCoverUrl("/styles/clay.webp", storage);
    expect(first).toMatch(/^https:\/\/bucket\.example\.com\/covers\/[0-9a-f]{64}\.webp\?/);
    expect(second).toBe(first);
    expect(puts).toHaveLength(1);
    expect([...objects.values()][0]).toMatchObject({ contentType: "image/webp" });
  });

  it("keeps the inline data URI for local disk and for the fake provider", async () => {
    vi.stubEnv("RIFF_PUBLIC_DIR", resolve(__dirname, "../../../../../apps/web/public"));
    expect(await styleCoverUrl("/styles/clay.webp", bucket("s3").storage)).toMatch(/^data:image\/webp;base64,/);
    vi.stubEnv("VITEST", "");
    vi.stubEnv("RIFF_FAKE_PROVIDER", "");
    vi.stubEnv("NODE_ENV", "production");
    expect(await styleCoverUrl("/styles/clay.webp", bucket("local").storage)).toMatch(/^data:image\/webp;base64,/);
  });
});
