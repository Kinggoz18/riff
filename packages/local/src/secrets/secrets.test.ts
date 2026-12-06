import { describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { decrypt, encrypt, last4FromPlain } from "./secrets.js";

describe("secrets", () => {
  it("secret round trip", () => {
    const key = randomBytes(32);
    const plain = new TextEncoder().encode("test-token-value");
    const row = encrypt(plain, "replicate", key);
    expect(Buffer.from(decrypt(row, "replicate", key)).toString("utf8")).toBe("test-token-value");
  });

  it("wrong key fails decrypt", () => {
    const row = encrypt(new TextEncoder().encode("hello"), "replicate", randomBytes(32));
    expect(() => decrypt(row, "replicate", randomBytes(32))).toThrow();
  });

  it("ciphertext does not contain the plaintext", () => {
    const key = randomBytes(32);
    const plain = new TextEncoder().encode("unique-plain-token-xyz");
    const row = encrypt(plain, "replicate", key);
    expect(row.ciphertext.includes(Buffer.from(plain))).toBe(false);
    expect(row.ciphertext.toString("utf8")).not.toContain("unique-plain-token-xyz");
  });

  it("s3 last4 is the access key id", () => {
    expect(last4FromPlain(JSON.stringify({ accessKeyId: "AKIAEXAMPLEKEY9", secretAccessKey: "secret" }), "s3")).toBe("KEY9");
    expect(last4FromPlain("token-abcdef3f9a", "replicate")).toBe("3f9a");
  });
});
