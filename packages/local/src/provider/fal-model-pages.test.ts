import { describe, expect, it } from "vitest";
import { capabilitiesFromSchema, estimateVideo, FAL_LISTED_RATES, FAL_SCHEMA_SNAPSHOT, falListedRates, listedRateFromRaw, providerPresets, RECAST_MODELS, type FalPageModel } from "@riff/core";
import { falModelIds, falPageOnlyFetch, falPageToolWrites, falTableMarkdown, mergeFalRates, type FalPageRead, type FalRatesEntries } from "./fal-model-pages.js";

const page = (id: string, rates: Record<string, string>, extra: Partial<FalPageModel> = {}): FalPageModel => ({
  id, title: id, billingUnit: "images", billingUsd: 0.01, note: null, licence: "commercial", deprecated: false, category: null, published: null, rates, ...extra,
});

describe("the Fal page tool's fetch", () => {
  it("GETs a public model page and nothing else, sends no key, and notes each page's status", async () => {
    const statuses = new Map<string, number>();
    const seen: Array<{ url: string; auth: string | null }> = [];
    const inner = (async (url: string, init?: RequestInit) => { seen.push({ url, auth: new Headers(init?.headers).get("authorization") }); return new Response("", { status: url.endsWith("/gone") ? 404 : 200 }); }) as typeof fetch;
    const tool = falPageOnlyFetch(inner, statuses);
    await tool("https://fal.ai/models/google/nano-banana-2.1/edit", { headers: { Authorization: "Key k" } });
    await tool("https://fal.ai/models/acme/gone");
    expect(seen).toEqual([{ url: "https://fal.ai/models/google/nano-banana-2.1/edit", auth: null }, { url: "https://fal.ai/models/acme/gone", auth: null }]);
    expect([...statuses]).toEqual([["google/nano-banana-2.1/edit", 200], ["acme/gone", 404]]);
    await expect(tool("https://api.fal.ai/v1/models/rates?endpoint_id=a/b")).rejects.toThrow(/public model pages only/);
    await expect(tool("https://queue.fal.run/acme/model")).rejects.toThrow(/public model pages only/);
    await expect(tool("https://fal.ai/models/acme/model", { method: "POST" })).rejects.toThrow(/public model pages only/);
    await expect(tool("https://fal.ai/models/acme/model?x=1")).rejects.toThrow(/public model pages only/);
    await expect(tool("https://fal.ai/dashboard/keys")).rejects.toThrow(/public model pages only/);
    expect(seen).toHaveLength(2);
  });
});

describe("what one run of the Fal page tool writes", () => {
  const before: FalRatesEntries = { rates: { "a/one": { usd_per_image: "0.01" }, "b/two": { usd_per_image: "0.02" }, "c/gone": { usd_per_image: "0.03" } }, readOn: { "a/one": "2026-11-13", "b/two": "2026-11-13", "c/gone": "2026-11-13" } };

  it("writes nothing when no page was read, so a failed run never leaves an empty table or price file", () => {
    expect(falPageToolWrites({ reads: [{ id: "a/one", page: null, status: null }, { id: "c/gone", page: null, status: 404 }], kept: {}, rates: before, full: true, today: "2026-12-10" })).toEqual([]);
  });

  it("merges a run over a few ids, drops a page that is gone, and keeps a page that could not be reached", () => {
    const reads: FalPageRead[] = [{ id: "a/one", page: page("a/one", { usd_per_image: "0.015" }, { note: "$0.015 per image" }), status: 200 }, { id: "c/gone", page: null, status: 410 }, { id: "b/two", page: null, status: 503 }];
    const writes = Object.fromEntries(falPageToolWrites({ reads, kept: {}, rates: before, full: false, today: "2026-12-10" }).map((w) => [w.file, w.text]));
    const rates = writes["packages/core/src/provider/fal/page-rates.ts"]!;
    expect(rates).toContain('"a/one": {"usd_per_image":"0.015"}');
    expect(rates).toContain('"b/two": {"usd_per_image":"0.02"}');
    expect(rates).not.toContain('"c/gone"');
    expect(rates).toContain('"a/one": "2026-12-10"');
    expect(writes[".internal/fal-models/a__one.json"]).toContain('"note": "$0.015 per image"');
    expect(writes[".internal/fal-models/c__gone.json"]).toContain('"gone": 410');
    expect(Object.keys(writes).some((f) => f.endsWith("b__two.json"))).toBe(false);
    expect(writes[".internal/fal-models/TABLE.md"]).toContain("| a/one | 2026-12-10 | commercial | no | 0.01 per images | usd_per_image=0.015 |");
  });

  it("removes a model whose page now lists no price Riff reads, and on a full run any model no longer on the list", () => {
    const listed = falModelIds()[0]!;
    const previous: FalRatesEntries = { rates: { [listed]: { usd_per_run: "1" }, "z/unlisted": { usd_per_run: "2" } }, readOn: {} };
    expect(Object.keys(mergeFalRates(previous, [], "2026-12-10", new Set(falModelIds())).rates)).toEqual([listed]);
    expect(mergeFalRates(previous, [{ id: listed, page: page(listed, {}), status: 200 }], "2026-12-10").rates[listed]).toBeUndefined();
  });

  it("shows the hand-kept rates beside what the page gave", () => {
    const table = falTableMarkdown([{ ...page("x/tok", {}), fetchedAt: "2026-12-10" }], "2026-12-10", { "x/tok": { usd_per_image: "0.18" } });
    expect(table).toContain("| x/tok | 2026-12-10 | commercial | no | 0.01 per images | none | usd_per_image=0.18 |");
  });
});

/** Roles whose price is for each second of a clip, priced at every size the model's schema offers. */
const BY_THE_SECOND = new Set(["videoPreview", "videoFinal", "videoEdit", "upscale", "lipSync", "depth", "segment"]);

/**
 * Fal models Riff names that bill by compute time, so no page lists a price for one call: the free app's own background
 * removal on Fal (`CUTOUT_MODELS`, `MATTE_MODELS`). The free app asks before it runs a model with no price; the online
 * service's roster names Bria's models, which are priced, instead.
 */
const BILLED_BY_COMPUTE_TIME = new Set(["fal-ai/birefnet/v2", "fal-ai/birefnet/v2/video"]);

describe("every Fal model Riff pins, offers or names", () => {
  it("is on the page tool's list", () => {
    const ids = new Set(falModelIds());
    const named = [...providerPresets().filter((p) => p.provider === "fal").map((p) => p.id), ...RECAST_MODELS.filter((r) => r.provider === "fal").flatMap((r) => [r.draft, r.final]), ...Object.keys(FAL_LISTED_RATES)];
    expect(named.filter((id) => !ids.has(id))).toEqual([]);
  });

  it("has a price from its recorded page or the hand-kept table, with no call to Fal, at every size its schema offers", () => {
    const unpriced: string[] = [];
    for (const id of falModelIds()) {
      if (BILLED_BY_COMPUTE_TIME.has(id)) continue;
      const rates = falListedRates(id);
      const roles = providerPresets().filter((p) => p.provider === "fal" && p.id === id).map((p) => p.role as string);
      const schema = FAL_SCHEMA_SNAPSHOT[id];
      const sizes = schema && roles.some((role) => BY_THE_SECOND.has(role)) ? capabilitiesFromSchema(schema, id).resolutions : [];
      if (listedRateFromRaw(id, rates).microUsd === null) unpriced.push(`${id} (no price)`);
      for (const size of sizes) if (estimateVideo({ rates }, { durationSec: 5, resolution: size, mode: "reference", generateAudio: false, referenceImages: 0 }) === null) unpriced.push(`${id} at ${size}`);
    }
    expect(unpriced).toEqual([]);
  });
});
