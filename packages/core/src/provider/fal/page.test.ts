import { describe, expect, it } from "vitest";
import { falPageRates, falRatesFromNote, parseFalModelPage, readFalModelPage } from "./page.js";

/** A synthetic Fal model page: its model record and billing record, escaped as the page streams them. */
function page(endpoint: string, opts: { note?: string | null; unit?: string; price?: number; deprecated?: boolean } = {}): string {
  const model = { id: endpoint, modelId: "m1", title: "A model", licenseType: "commercial", pricingInfoOverride: opts.note === undefined ? "$undefined" : opts.note, deprecated: opts.deprecated ?? false };
  const data = { endpointId: endpoint, model, modelData: { endpointId: endpoint, endpointBilling: { endpoint, billing_unit: opts.unit ?? "units", price: opts.price ?? 1 } } };
  const streamed = JSON.stringify(JSON.stringify(data)).slice(1, -1);
  return `<html><body><script>self.__next_f.push([1,"${streamed}"])</script></body></html>`;
}

describe("a Fal model page's price line", () => {
  it("reads a price for each image, at each size it names, with the top of the range as the bare key", () => {
    expect(falRatesFromNote("Your request will cost **$0.04** per generated image at 1K resolution, and **$0.075** per generated image at 2K resolution.")).toEqual({ usd_per_image: "0.075", usd_per_image_1k: "0.04", usd_per_image_2k: "0.075" });
  });

  it("reads seconds with and without sound, and leaves out worked examples", () => {
    expect(falRatesFromNote("For every second of video you generated, you will be charged **$0.084** (audio off) or **$0.112** (audio on). For example, a 5s video with audio on will cost **$0.56**.")).toEqual({ usd_per_second: "0.084", usd_per_second_audio: "0.112" });
    expect(falRatesFromNote("For every second of video you generated you will be charged $0.168 For example, a 5s video will cost $0.84.")).toEqual({ usd_per_second: "0.168" });
  });

  it("reads a size named before or after a price, minutes, blocks of seconds and characters", () => {
    expect(falRatesFromNote("For every second of video you generate, you will be charged $0.05 480p, $0.10 720p, or $0.20 1080p.")).toEqual({ usd_per_second_1080p: "0.2", usd_per_second_480p: "0.05", usd_per_second_720p: "0.1" });
    expect(falRatesFromNote("Upscaling to 1080p costs $0.0072/s, 2K costs $0.0144/s.")).toEqual({ usd_per_second_1080p: "0.0072", usd_per_second_2k: "0.0144" });
    expect(falRatesFromNote("Your request will cost $3 per minute of video.")).toEqual({ usd_per_second: "0.05" });
    expect(falRatesFromNote("Your request will cost $0.10 per 10 seconds of output at 720p, $0.20 at 1080p.")).toEqual({ usd_per_second_1080p: "0.02", usd_per_second_720p: "0.01" });
    expect(falRatesFromNote("Your request will be billed $0.05 per 30s of output audio.")).toEqual({ usd_per_second: "0.001666666667" });
    expect(falRatesFromNote("$0.05 per 1000 characters")).toEqual({ usd_per_character: "0.00005" });
  });

  it("keeps the higher of an introductory and a standard price", () => {
    expect(falRatesFromNote("$$0.010 per second through December 13, 2026 (33% off the standard $0.015 per second), then $0.015 per second.")).toEqual({ usd_per_second: "0.015" });
  });

  it("prices nothing it cannot turn into one call: tokens, frames, lists matched elsewhere, offers", () => {
    expect(falRatesFromNote("Text/thinking tokens (per 1M): **$1.764** input, **$8.823** output.\\n Image tokens (per 1M): **$1.764** input, **$35.294** output.")).toEqual({});
    expect(falRatesFromNote("Your request will cost $0.005 per 16 frames of video input.")).toEqual({});
    expect(falRatesFromNote("Pro mode costs ten times the price ($0.072/s, $0.144/s for 1080p, 2K respectively).")).toEqual({});
    expect(falRatesFromNote("For $1 you can run this model approximately 1 time (540p/5s).")).toEqual({});
    expect(falRatesFromNote("For 5s video your request will cost $0.72 for 540p.")).toEqual({});
    expect(falRatesFromNote(null)).toEqual({});
  });
});

describe("a Fal model page", () => {
  it("reads the model's own record and billing, and prices it from the price line first", () => {
    const got = parseFalModelPage(page("acme/pic/edit", { note: "Your request will cost **$0.15** per image.", unit: "images", price: 0.2 }), "acme/pic/edit");
    expect(got).toEqual({ id: "acme/pic/edit", title: "A model", billingUnit: "images", billingUsd: 0.2, note: "Your request will cost $0.15 per image.", licence: "commercial", deprecated: false, category: null, published: null, rates: { usd_per_image: "0.15" } });
  });

  it("falls back on the billing record only where the page has no price line, and never on a partner's units or a zero price", () => {
    expect(parseFalModelPage(page("acme/llm", { unit: "requests", price: 0.001, deprecated: true }), "acme/llm")).toMatchObject({ note: null, deprecated: true, rates: { usd_per_run: "0.001" } });
    expect(parseFalModelPage(page("acme/tok", { unit: "units", price: 1 }), "acme/tok")?.rates).toEqual({});
    expect(falPageRates("acme/gpu", null, "compute seconds", 0)).toEqual({});
    // A price line Riff cannot read leaves the model unpriced, never on the billing record's base unit.
    expect(falPageRates("acme/clip", "For 5s video your request will cost $0.72 for 540p.", "seconds", 0.03)).toEqual({});
  });

  it("is null for a page with no record of that model, or an id that is not one", () => {
    expect(parseFalModelPage(page("acme/other"), "acme/pic")).toBeNull();
    expect(parseFalModelPage("<html></html>", "acme/pic")).toBeNull();
    expect(parseFalModelPage(page("acme/pic"), "../etc")).toBeNull();
  });

  it("reads the page with one GET and no key, and gives the status of a page that is gone", async () => {
    const seen: Array<{ url: string; init?: RequestInit }> = [];
    const fetchFn = (async (url: string, init?: RequestInit) => { seen.push({ url, init }); return url.endsWith("/gone/model") ? new Response("", { status: 404 }) : new Response(page("acme/pic", { note: "$0.02 per image" })); }) as typeof fetch;
    expect(await readFalModelPage("acme/pic", { fetch: fetchFn, timeoutMs: 1000 })).toMatchObject({ status: 200, page: { rates: { usd_per_image: "0.02" } } });
    expect(await readFalModelPage("gone/model", { fetch: fetchFn, timeoutMs: 1000 })).toEqual({ page: null, status: 404 });
    expect(seen.map((s) => [s.url, s.init?.method, new Headers(s.init?.headers).get("authorization")])).toEqual([["https://fal.ai/models/acme/pic", "GET", null], ["https://fal.ai/models/gone/model", "GET", null]]);
  });
});
