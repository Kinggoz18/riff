import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { mediaUrl, verifyMediaSig } from "./public-url.js";

describe("media url", () => {
  it("round-trips a signature and rejects an expired one", () => {
    const key = randomBytes(32);
    const now = Date.UTC(2026, 0, 1);
    const url = mediaUrl("http://127.0.0.1:3000", "ast_01", 600, now, key);
    const parsed = new URL(url);
    const exp = Number(parsed.searchParams.get("exp"));
    const sig = parsed.searchParams.get("sig") ?? "";
    expect(verifyMediaSig("ast_01", exp, sig, now, key)).toBe(true);
    expect(verifyMediaSig("ast_01", exp, sig, now + 601_000, key)).toBe(false);
    expect(verifyMediaSig("ast_other", exp, sig, now, key)).toBe(false);
  });
});
