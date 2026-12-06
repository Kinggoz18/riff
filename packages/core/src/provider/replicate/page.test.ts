import { describe, expect, it } from "vitest";
import { createReplicateAdapter } from "./adapter.js";
import { parseModelPage, parseUsd, ratesFromTiers, readModelPage, type PageTier } from "./page.js";

const schema = {
  openapi: "3.0.2",
  components: {
    schemas: {
      Input: { type: "object", required: ["image"], properties: { image: { type: "string", format: "uri" }, encoder: { type: "string", enum: ["vits", "vitb"], default: "vitb" } } },
      Output: { type: "string", format: "uri" },
    },
  },
};

function block(value: unknown): string {
  return `<script id="react-component-props-${Math.random().toString(16).slice(2)}" type="application/json">${JSON.stringify(value)}</script>`;
}

/** The two blocks a model page carries: the cost block and the form block. */
function page(opts: { price?: string; p50?: string; tiers?: unknown[]; hardware?: string; withSchema?: boolean; status?: string }): string {
  return [
    block({ theme: "light" }),
    block({ version: { id: "ver1" }, hardware: opts.hardware ?? "L40S", billingConfig: opts.tiers ? { current_tiers: opts.tiers } : null, price: opts.price ?? "$0.000975 per second", p50price: opts.p50 ?? "$0.022", model: { _extras: { is_official: false } } }),
    block({ schema: opts.withSchema === false ? null : schema, version: { id: "ver1" }, modelStatus: opts.status ?? "online" }),
  ].join("\n");
}

const tier = (criteria: [string, string][], metric: string, unit: string, price: string) => ({
  criteria: criteria.map(([title, value]) => ({ title, value })),
  prices: [{ metric, title: unit, price }],
});

describe("a Replicate model page", () => {
  it("reads the hardware price, the typical run, the status and the form's schema", () => {
    const model = parseModelPage(page({}), "cjwbw/depth-anything");
    expect(model).toMatchObject({ id: "cjwbw/depth-anything", versionId: "ver1", hardware: "L40S", hardwareUsdPerSecond: 0.000975, typicalRunUsd: 0.022, status: "online", tiers: [] });
    expect(model?.rates).toEqual({ usd_per_run: "0.022" });
    expect(Object.keys((model?.schema as typeof schema).components.schemas.Input.properties)).toEqual(["image", "encoder"]);
  });

  it("is null for a page with none of it", () => {
    expect(parseModelPage("<html><body>nothing</body></html>", "a/b")).toBeNull();
    expect(parseModelPage('<script id="react-component-props-x" type="application/json">{not json</script>', "a/b")).toBeNull();
  });

  it("reads dollars from a price line", () => {
    expect(parseUsd("$0.10")).toBe(0.1);
    expect(parseUsd("$3")).toBe(3);
    expect(parseUsd("free")).toBeNull();
    expect(parseUsd(undefined)).toBeNull();
  });

  it("keeps a resolution and audio in the key of a price for each second, and the top price where tiers meet", () => {
    const tiers = [
      tier([["model variant", "standard"], ["with audio", "false"]], "video_output_duration_seconds", "per second of output video", "$0.168"),
      tier([["model variant", "pro"], ["with audio", "false"]], "video_output_duration_seconds", "per second of output video", "$0.224"),
      tier([["model variant", "pro"], ["with audio", "true"]], "video_output_duration_seconds", "per second of output video", "$0.28"),
      tier([["model variant", "4k"], ["with audio", "false"]], "video_output_duration_seconds", "per second of output video", "$0.42"),
    ].map((t) => ({ criteria: t.criteria, prices: t.prices.map((p) => ({ metric: p.metric, unit: p.title, usd: Number(p.price.slice(1)) })) })) as PageTier[];
    expect(ratesFromTiers(tiers, null, false)).toEqual({ usd_per_second: "0.224", usd_per_second_audio: "0.28", usd_per_second_4k: "0.42" });
  });

  it("writes one bare price for an image at the top of its range, first, so a call with no size never under-reports", () => {
    const tiers: PageTier[] = [
      { criteria: [{ title: "target resolution", value: "1K" }], prices: [{ metric: "image_output_count", unit: "per output image", usd: 0.15 }] },
      { criteria: [{ title: "target resolution", value: "4K" }], prices: [{ metric: "image_output_count", unit: "per output image", usd: 0.3 }] },
      { criteria: [{ title: "target resolution", value: "fallback" }], prices: [{ metric: "image_output_count", unit: "per output image", usd: 0.035 }] },
    ];
    const rates = ratesFromTiers(tiers, null, false);
    expect(Object.keys(rates)[0]).toBe("usd_per_image");
    expect(rates).toEqual({ usd_per_image: "0.3", usd_per_image_1k: "0.15", usd_per_image_4k: "0.3" });
  });

  it("turns tokens into rates per million, and leaves a price with no unit out", () => {
    const tiers: PageTier[] = [
      { criteria: [], prices: [{ metric: "token_input_count", unit: "per million input tokens", usd: 0.5 }, { metric: "token_output_count", unit: "per thousand output tokens", usd: 0.003 }] },
      { criteria: [], prices: [{ metric: "unspecified_billing_metric", unit: "per unit", usd: 0.08 }] },
    ];
    expect(ratesFromTiers(tiers, 0.00055, false)).toEqual({ usd_per_million_input_tokens: "0.5", usd_per_million_output_tokens: "3" });
  });

  it("prices a run by the page's typical run only where the model bills hardware time", () => {
    expect(ratesFromTiers([], 0.04, true)).toEqual({ usd_per_run: "0.04" });
    expect(ratesFromTiers([], null, true)).toEqual({});
  });
});

describe("reading a page over the network", () => {
  const ok = (html: string): typeof fetch => (async () => new Response(html, { status: 200 })) as typeof fetch;

  it("sends no key, and is null when the page is missing or the id is not an owner/name", async () => {
    let sent: RequestInit | undefined;
    const spy: typeof fetch = (async (_url: unknown, init?: RequestInit) => { sent = init; return new Response(page({}), { status: 200 }); }) as typeof fetch;
    expect((await readModelPage("cjwbw/depth-anything", { fetch: spy, timeoutMs: 1000 }))?.hardware).toBe("L40S");
    expect(JSON.stringify(sent?.headers)).not.toMatch(/authorization/i);
    expect(await readModelPage("cjwbw/depth-anything", { fetch: (async () => new Response("", { status: 404 })) as typeof fetch, timeoutMs: 1000 })).toBeNull();
    expect(await readModelPage("../etc/passwd", { fetch: ok(page({})), timeoutMs: 1000 })).toBeNull();
    expect(await readModelPage("a/b", { fetch: (async () => { throw new Error("offline"); }) as typeof fetch, timeoutMs: 1000 })).toBeNull();
  });
});

describe("the Replicate adapter's model lookup", () => {
  const apiModel = (extra: Record<string, unknown> = {}) => JSON.stringify({ owner: "someone", name: "tool", description: "x", latest_version: { id: "v9" }, ...extra });

  function adapter(routes: { api: string; page: string | null }) {
    const calls: string[] = [];
    const fetchFn: typeof fetch = (async (input: unknown) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith("https://api.replicate.com/")) return new Response(routes.api, { status: 200, headers: { "content-type": "application/json" } });
      return routes.page === null ? new Response("", { status: 404 }) : new Response(routes.page, { status: 200 });
    }) as typeof fetch;
    const client = createReplicateAdapter({ key: "k", fetch: fetchFn, timeoutMs: 1000, cache: new Map(), cacheMs: 1000, stamp: "t" });
    return { client, calls };
  }

  it("fills in the schema, the capabilities and the cost from the page when the API gives none", async () => {
    const { client, calls } = adapter({ api: apiModel(), page: page({}) });
    const model = await client.getModel("someone/tool");
    expect(model.schema).not.toBeNull();
    expect(model.caps.imageIn).toBe(true);
    expect(model.rates).toEqual({ usd_per_run: "0.022" });
    expect(calls.some((u) => u.startsWith("https://replicate.com/someone/tool"))).toBe(true);
  });

  it("does not read the page when the API already gave the schema and a rate", async () => {
    const { client, calls } = adapter({ api: apiModel({ latest_version: { id: "v9", openapi_schema: schema }, pricing: { usd_per_run: "0.01" } }), page: page({}) });
    const model = await client.getModel("someone/tool");
    expect(model.rates).toEqual({ usd_per_run: "0.01" });
    expect(calls.filter((u) => u.startsWith("https://replicate.com/"))).toHaveLength(0);
  });

  it("keeps the model as the API gave it when the page cannot be read", async () => {
    const { client } = adapter({ api: apiModel(), page: null });
    const model = await client.getModel("someone/tool");
    expect(model.schema).toBeNull();
    expect(model.rates).toEqual({});
  });
});
