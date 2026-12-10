import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { mapHttpStatus, providerRequest, sanitizeProviderText } from "./http.js";

describe("provider http map", () => {
  it("bad key returns the rejected copy and not the provider body", async () => {
    const fetchFn: typeof fetch = async () =>
      new Response(JSON.stringify({ title: "Unauthenticated", detail: "http://evil.example/token" }), {
        status: 401,
        headers: { "Content-Type": "application/json" },
      });
    try {
      await providerRequest({ method: "GET", path: "/models", key: "test-token", timeoutMs: 1000, fetch: fetchFn });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "provider_auth")).toBe(true);
      expect((e as Error).message).toBe("The key was rejected.");
      expect(JSON.stringify(e)).not.toMatch(/http/i);
    }
  });

  it("maps 402 without retry-after to credits", () => {
    const e = mapHttpStatus(402, null);
    expect(e.code).toBe("provider_credits");
    expect(e.retryable).toBe(false);
  });

  it("strips urls from provider text", () => {
    expect(sanitizeProviderText("bad https://files.example/x.bin done")).toBe("bad done");
  });

  it("422 uses the sanitized detail and drops urls", async () => {
    const fetchFn: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          detail: [
            {
              loc: ["body", "image_urls", 0],
              msg: "The images or videos provided may contain likenesses of real people.",
              input: "https://files.example/face.webp?token=secret",
            },
          ],
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      );
    try {
      await providerRequest({ method: "GET", path: "/predictions/x", key: "test-token", timeoutMs: 1000, fetch: fetchFn });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "likeness_rejected")).toBe(true);
      expect((e as Error).message).toBe("The images or videos provided may contain likenesses of real people.");
      expect((e as { retryable?: boolean }).retryable).toBe(false);
      expect(JSON.stringify(e)).not.toMatch(/files\.example|secret|token/i);
    }
  });

  it("maps a 422 content_policy_violation on an image field to likeness_rejected", async () => {
    const fetchFn: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          detail: [
            {
              loc: ["body", "image_urls", 0],
              type: "content_policy_violation",
              msg: "model_moderated",
            },
          ],
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      );
    try {
      await providerRequest({ method: "GET", path: "/predictions/x/result", key: "test-token", timeoutMs: 1000, fetch: fetchFn });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "likeness_rejected")).toBe(true);
      expect((e as { retryable?: boolean }).retryable).toBe(false);
    }
  });

  it("keeps a duration 422 as provider_rejected", async () => {
    const fetchFn: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          detail: [{ loc: ["body", "duration"], msg: "Input should be '4', '5' or '6'", type: "enum" }],
        }),
        { status: 422, headers: { "Content-Type": "application/json" } },
      );
    try {
      await providerRequest({ method: "POST", path: "/predictions", key: "test-token", timeoutMs: 1000, fetch: fetchFn });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "provider_rejected")).toBe(true);
    }
  });
});

it.each(["POST", "GET"] as const)("%s fetch failures keep only a safe cause code", async method => {
  for (const code of ["ENOTFOUND", "ECONNRESET", "ERR_TLS_CERT_ALTNAME_INVALID", "https://secret.invalid/token"]) {
    const failure = new TypeError("fetch https://secret.invalid/token failed", { cause: Object.assign(new Error("private-token"), { code }) });
    const error = await providerRequest({ method, path: "/predictions", key: "private-token", timeoutMs: 1000, fetch: async () => { throw failure; } }).catch(error => error);
    expect(error).toMatchObject({ code: "provider_unavailable", message: "Could not reach the model.", networkCode: code.startsWith("https") ? "NETWORK_ERROR" : code });
    expect(JSON.stringify(error)).not.toMatch(/secret|token|https/);
    if (!isRiffError(error)) throw new Error("Expected a model error");
    expect(error.toJobError()).toEqual({ code: "provider_unavailable", message: "Could not reach the model.", hint: "Check your connection, then reshoot." });
  }
});

it.each([429, 503])("retains HTTP %s separately from transport failures", status => {
  const error = mapHttpStatus(status, "3");
  expect(error).toMatchObject({ code: "provider_rate_limited", httpStatus: status, retryAfterSec: 3 });
  expect(error.networkCode).toBeUndefined();
});

it("keeps the 404 status, so it is logged and a gone model can be replaced", () => {
  expect(mapHttpStatus(404, null)).toMatchObject({ code: "provider_unavailable", httpStatus: 404, retryable: true });
});

describe("copyright rejections", () => {
  it("a model refusing a known character is a rejection another model can take", async () => {
    const { isLikenessReject, likenessRejectedError } = await import("./http.js");
    const error = "Prediction failed: The request failed because the output video may be related to copyright restrictions.";
    expect(isLikenessReject({ error })).toBe(true);
    expect(likenessRejectedError(error).code).toBe("likeness_rejected");
    expect(likenessRejectedError(error).message).toMatch(/copyright/);
    expect(isLikenessReject({ error: "The model ran out of memory." })).toBe(false);
  });
});

describe("provider names where the service hides them", () => {
  it("drop any line of a provider's own words that names Replicate, Fal or their hosts", async () => {
    const { recordProviderNames } = await import("./model-label.js");
    const { LOCAL, ONLINE } = await import("../deployment.js");
    const { likenessRejectedError, namesProvider, providerRejectDetail } = await import("./http.js");
    const texts = [
      "Replicate could not load the model weights",
      "Output saved to replicate.delivery/xezq/abc.mp4",
      "See replicate.com/p/abc for details",
      "fal.media upload failed",
      "Fal queue rejected the job",
      "token r8_abc123 is not valid",
    ];
    recordProviderNames(ONLINE);
    try {
      for (const text of texts) {
        expect(namesProvider(text), text).toBe(true);
        expect(sanitizeProviderText(text), text).toBe("");
        expect(providerRejectDetail(JSON.stringify({ detail: text })), text).toBeNull();
        expect(likenessRejectedError(`${text}: likeness of a real person`).message, text).not.toMatch(/replicate|\bfal\b|r8_/i);
      }
      expect(sanitizeProviderText("The prompt is too long.")).toBe("The prompt is too long.");
      expect(namesProvider("Use the fallback model")).toBe(false);
    } finally {
      recordProviderNames(LOCAL);
    }
    // Where people bring their own keys, the provider's words are kept (links still go).
    expect(sanitizeProviderText("Replicate could not load https://replicate.delivery/x.mp4 now")).toBe("Replicate could not load now");
  });

  it("says a retired model is gone for good", () => {
    expect(mapHttpStatus(410, null)).toMatchObject({ code: "provider_unavailable", httpStatus: 410, retryable: false, message: "This model is no longer offered." });
  });
});
