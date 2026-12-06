import { describe, expect, it } from "vitest";
import { parsePrediction } from "../models.js";
import recorded from "../fixtures/fal/billing-events.json";
import { createFalAdapter, FAL_BILLING_EVENTS } from "./adapter.js";
import { jobId, parseFalBillingEvents, parseFalStatus } from "./parse.js";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

type Seen = { url: URL; auth: string | null };

/** Fal's bill, served from the recorded pages: the first page without a cursor, the second with it. */
function billFetch(seen: Seen[], pages = recorded.pages): typeof fetch {
  return async (input, init) => {
    const url = new URL(String(input));
    seen.push({ url, auth: new Headers(init?.headers).get("Authorization") });
    if (`${url.origin}${url.pathname}` !== FAL_BILLING_EVENTS) return json({ error: { type: "not_found", message: "no" } }, 404);
    return json(url.searchParams.get("cursor") === "Mg==" ? pages[1] : pages[0]);
  };
}

const client = (fetchFn: typeof fetch, key = "admin-key") => createFalAdapter({ key, fetch: fetchFn, timeoutMs: 20_000, cache: new Map(), cacheMs: 0, stamp: "bill" });
const since = "2026-12-05T04:00:00.000Z";

describe("Fal's bill", () => {
  it("reads each request's billed lines by request id, page after page, and adds them up", async () => {
    const seen: Seen[] = [];
    const video = jobId("alibaba/wan-3.0/reference-to-video", "req_video");
    const image = jobId("fal-ai/flux/dev", "req_image");
    const late = jobId("fal-ai/flux/dev", "req_not_billed_yet");
    const broken = jobId("fal-ai/flux/dev", "req_broken");
    const billed = await client(billFetch(seen)).billedCosts!([video, image, late, broken], { since });
    expect(billed[video]).toEqual({
      costMicroUsd: 237_500,
      evidence: {
        source: "fal billing events",
        lines: [
          { unit: "second", quantity: 5, unitPriceUsd: 0.05, subtotalMicroUsd: 250_000, discountMicroUsd: 25_000, totalMicroUsd: 225_000 },
          { unit: "megapixel", quantity: 1, unitPriceUsd: 0.0125, subtotalMicroUsd: 12_500, discountMicroUsd: 0, totalMicroUsd: 12_500 },
        ],
      },
    });
    expect(billed[image]?.costMicroUsd).toBe(50_000);
    // Not billed yet, or an event with no usable total: left out, so the row keeps settling.
    expect(Object.keys(billed).sort()).toEqual([image, video].sort());
    expect(seen).toHaveLength(2);
    for (const call of seen) {
      expect(call.auth).toBe("Key admin-key");
      expect(call.url.searchParams.get("start")).toBe(since);
      expect(call.url.searchParams.getAll("request_id")).toEqual(["req_video", "req_image", "req_not_billed_yet", "req_broken"]);
    }
    expect(seen.map((call) => call.url.searchParams.get("cursor"))).toEqual([null, "Mg=="]);
  });

  it("asks for at most 50 request ids at a time", async () => {
    const seen: Seen[] = [];
    const empty = [{ billing_events: [], next_cursor: null, has_more: false }];
    const ids = Array.from({ length: 120 }, (_, i) => jobId("fal-ai/flux/dev", `req_${i}`));
    expect(await client(billFetch(seen, empty as typeof recorded.pages)).billedCosts!(ids, { since })).toEqual({});
    expect(seen.map((call) => call.url.searchParams.getAll("request_id").length)).toEqual([50, 50, 20]);
  });

  it("makes no call for ids that are not Fal requests, and a refused key fails the look-up", async () => {
    const seen: Seen[] = [];
    expect(await client(billFetch(seen)).billedCosts!(["not-a-fal-id"], { since })).toEqual({});
    expect(seen).toHaveLength(0);
    const refused = client(async () => json({ error: { type: "authorization_error", message: "Access denied" } }, 403), "inference-key");
    await expect(refused.billedCosts!([jobId("fal-ai/flux/dev", "req_image")], { since })).rejects.toThrow("Access denied");
  });

  it("stops at the last page even if a cursor is sent with it", () => {
    expect(parseFalBillingEvents({ billing_events: [], next_cursor: "x", has_more: false }).next).toBeNull();
    expect(parseFalBillingEvents({ billing_events: [], next_cursor: "x", has_more: true }).next).toBe("x");
    expect(parseFalBillingEvents(null)).toEqual({ events: [], next: null });
  });
});

describe("the call itself never carries a cost", () => {
  it("Fal's status and Replicate's prediction ignore cost fields", () => {
    expect(parseFalStatus({ status: "COMPLETED", cost: 0.4, metrics: { cost: 0.4, inference_time: 3.2 } }, "ep::req")?.costUsd).toBeNull();
    expect(parsePrediction({ id: "p", status: "succeeded", cost: 0.4, metrics: { cost: 0.4, predict_time: 3.2 } })?.costUsd).toBeNull();
  });
});
