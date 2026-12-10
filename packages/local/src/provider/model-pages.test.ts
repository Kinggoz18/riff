import { describe, expect, it } from "vitest";
import { listedRateFromRaw, providerPresets, replicateListedRates, type PageModel } from "@riff/core";
import { MODEL_IDS, mergeRates, pageOnlyFetch, pageToolWrites, RECOMMENDED_IDS, tableMarkdown, type PageRead, type PageRecord, type RatesEntries } from "./model-pages.js";

const page = (id: string, rates: Record<string, string>, extra: Partial<PageModel> = {}): PageModel => ({
  id, versionId: "v1", official: true, status: "online", hardware: "CPU", hardwareUsdPerSecond: 0.0001, typicalRunUsd: 0.01, billingNote: null, schema: null,
  tiers: Object.keys(rates).length ? [{ criteria: [], prices: [{ metric: "image_output_count", unit: "per output image", usd: Number(Object.values(rates)[0]) }] }] : [],
  rates, ...extra,
});
const kept = (id: string, day: string, rates: Record<string, string>): PageRecord => ({ fetchedAt: day, ...page(id, rates) });
const before: RatesEntries = {
  rates: { "a/one": { usd_per_image: "0.01" }, "b/two": { usd_per_image: "0.02" }, "c/gone": { usd_per_image: "0.03" }, "d/away": { usd_per_image: "0.04" } },
  tiers: {},
  readOn: { "a/one": "2026-11-13", "b/two": "2026-11-13", "c/gone": "2026-11-13", "d/away": "2026-11-13" },
};

describe("the page tool's fetch", () => {
  it("GETs a public model page and nothing else, sends no key, and notes each page's status", async () => {
    const statuses = new Map<string, number>();
    const seen: Array<{ url: string; auth: string | null }> = [];
    const inner = (async (url: string, init?: RequestInit) => { seen.push({ url, auth: new Headers(init?.headers).get("authorization") }); return new Response("", { status: url.endsWith("/gone") ? 404 : 200 }); }) as typeof fetch;
    const tool = pageOnlyFetch(inner, statuses);
    await tool("https://replicate.com/google/nano-banana-2.1", { headers: { Authorization: "Bearer k" } });
    await tool("https://replicate.com/luma/gone");
    expect(seen).toEqual([{ url: "https://replicate.com/google/nano-banana-2.1", auth: null }, { url: "https://replicate.com/luma/gone", auth: null }]);
    expect([...statuses]).toEqual([["google/nano-banana-2.1", 200], ["luma/gone", 404]]);
    await expect(tool("https://api.replicate.com/v1/models/google/nano-banana-2.1")).rejects.toThrow(/public model pages only/);
    await expect(tool("https://replicate.com/google/nano-banana-2.1", { method: "POST" })).rejects.toThrow(/public model pages only/);
    await expect(tool("https://replicate.com/v1/predictions/x")).rejects.toThrow(/public model pages only/);
    await expect(tool("https://replicate.com/a/b?x=1")).rejects.toThrow(/public model pages only/);
    expect(seen).toHaveLength(2);
  });
});

describe("what one run of the page tool writes", () => {
  const base = { kept: { "a/one": kept("a/one", "2026-11-13", { usd_per_image: "0.01" }), "b/two": kept("b/two", "2026-11-13", { usd_per_image: "0.02" }) }, rates: before, snapshot: { "a/one": { old: true }, "x/unpinned": {} }, pinned: new Set(["a/one"]), today: "2026-12-10" };

  it("writes nothing at all when no page was read, so a failed run never leaves an empty table, price file or snapshot", () => {
    const reads: PageRead[] = [{ id: "a/one", page: null, status: null }, { id: "c/gone", page: null, status: 404 }];
    expect(pageToolWrites({ ...base, reads, full: true })).toEqual([]);
    expect(pageToolWrites({ ...base, reads: [], full: false })).toEqual([]);
  });

  it("merges a run over a few ids into the table, the prices and the snapshot, and leaves every other row as it was", () => {
    const reads: PageRead[] = [{ id: "a/one", page: page("a/one", { usd_per_image: "0.015" }, { schema: { openapi: "3" } }), status: 200 }, { id: "c/gone", page: null, status: 410 }];
    const writes = Object.fromEntries(pageToolWrites({ ...base, reads, full: false }).map((w) => [w.file, w.text]));
    const table = writes[".internal/replicate-models/TABLE.md"]!;
    expect(table).toContain("| a/one | 2026-12-10 | yes | online | CPU | $0.0001 | $0.01 | usd_per_image=0.015 |");
    expect(table).toContain("| b/two | 2026-11-13 |");
    expect(table).toContain("| c/gone | 2026-12-10 | | no page (410) |");
    const rates = writes["packages/core/src/provider/replicate/page-rates.ts"]!;
    expect(rates).toContain('"a/one": {"usd_per_image":"0.015"}');
    expect(rates).toContain('"b/two": {"usd_per_image":"0.02"}');
    expect(rates).toContain('"d/away": {"usd_per_image":"0.04"}');
    expect(rates).not.toContain('"c/gone"');
    expect(rates).toContain('"a/one": "2026-12-10"');
    expect(rates).toContain('"b/two": "2026-11-13"');
    expect(JSON.parse(writes["packages/core/src/provider/replicate/schema-snapshot.json"]!)).toEqual({ "a/one": { openapi: "3" } });
    expect(writes[".internal/replicate-models/c__gone.json"]).toContain('"gone": 410');
    // A page that could not be reached keeps its old record: no file is written for it.
    expect(Object.keys(writes).filter((f) => f.endsWith("b__two.json"))).toEqual([]);
  });

  it("drops a model no longer on the tool's list from the prices only on a full run, and keeps one that could not be reached", () => {
    const listed = MODEL_IDS[0];
    const previous: RatesEntries = { rates: { [listed]: { usd_per_run: "1" }, "z/unlisted": { usd_per_run: "2" } }, tiers: {}, readOn: {} };
    const reads: PageRead[] = [{ id: "z/other", page: page("z/other", { usd_per_run: "3" }), status: 200 }];
    expect(Object.keys(mergeRates(previous, reads, "2026-12-10", new Set<string>(MODEL_IDS)).rates)).toEqual([listed]);
    expect(Object.keys(mergeRates(previous, reads, "2026-12-10").rates).sort()).toEqual([listed, "z/other", "z/unlisted"].sort());
    expect(mergeRates(previous, [{ id: listed, page: null, status: 503 }], "2026-12-10", new Set<string>(MODEL_IDS)).rates[listed]).toEqual({ usd_per_run: "1" });
  });

  it("builds the table from every record kept, in order", () => {
    const table = tableMarkdown([kept("b/two", "2026-11-13", {}), { id: "a/gone", fetchedAt: "2026-12-10", gone: 404 }], "2026-12-10");
    expect(table.indexOf("| a/gone |")).toBeLessThan(table.indexOf("| b/two |"));
    expect(table).toContain("| b/two | 2026-11-13 | yes | online | CPU | $0.0001 | $0.01 | none |");
  });
});

describe("the page tool's model list", () => {
  it("lists every Replicate pin and every recommended model, so each one's page is read", () => {
    const listed = new Set<string>(MODEL_IDS);
    const pins = [...new Set(providerPresets().filter((p) => p.provider === "replicate").map((p) => p.id))];
    expect(pins.filter((id) => !listed.has(id))).toEqual([]);
    expect(RECOMMENDED_IDS.filter((id) => !listed.has(id))).toEqual([]);
    expect(new Set(MODEL_IDS).size).toBe(MODEL_IDS.length);
  });
});

describe("every model the Replicate roster review recommends", () => {
  it("has a price the estimator can use, from its page's snapshot or the hand-kept table", () => {
    const unpriced = RECOMMENDED_IDS.filter((id) => { const rate = listedRateFromRaw(id, replicateListedRates(id)); return rate.microUsd === null || rate.microUsd <= 0; });
    expect(unpriced).toEqual([]);
  });
});
