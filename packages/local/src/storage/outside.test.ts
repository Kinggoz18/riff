import { describe, expect, it } from "vitest";
import { checkOutsideGet } from "./outside.js";

describe("outside fetch", () => {
  it("accepts a matching probe body", async () => {
    const fetchFn: typeof fetch = async () =>
      new Response("ok", { status: 200, headers: { "Content-Type": "text/plain", "Content-Length": "2" } });
    const result = await checkOutsideGet("https://example.test/probe", fetchFn, { bytes: 2, contentType: "text/plain" });
    expect(result).toEqual({ ok: true, latencyMs: 0 });
  });

  it("fails on a refused link", async () => {
    const fetchFn: typeof fetch = async () => {
      throw new Error("offline");
    };
    const result = await checkOutsideGet("https://example.test/probe", fetchFn, { bytes: 2, contentType: "text/plain" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe("The bucket link could not be fetched.");
  });
});
