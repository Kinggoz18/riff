import { describe, expect, it } from "vitest";
import { createReplicateAdapter } from "./adapter.js";
import { estimateVideo, PIXEL_PRICE_FALLBACK } from "../rates.js";
import { listedRateFromRaw } from "../../usage/estimate.js";
import { costFromGpuTime, costFromMetrics, parseModelPage, parseUsd, ratesFromNote, ratesFromTiers, readModelPage, tierRows, type PageTier } from "./page.js";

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
function page(opts: { price?: string; p50?: string; tiers?: unknown[]; note?: string; hardware?: string; withSchema?: boolean; status?: string }): string {
  return [
    block({ theme: "light" }),
    block({ version: { id: "ver1" }, hardware: opts.hardware ?? "L40S", billingConfig: opts.tiers ? { current_tiers: opts.tiers, current_description: opts.note ?? null } : null, price: opts.price ?? "$0.000975 per second", p50price: opts.p50 ?? "$0.022", model: { _extras: { is_official: false } } }),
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
    // The hardware's own price for each second is kept under its own name, for working out a run's cost from its GPU seconds.
    expect(model?.rates).toEqual({ usd_per_run: "0.022", usd_per_gpu_second: "0.000975" });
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

const price = (metric: string, unit: string, usd: number) => ({ metric, unit, usd });
const sized = (criteria: Record<string, string>, ...prices: ReturnType<typeof price>[]): PageTier => ({ criteria: Object.entries(criteria).map(([title, value]) => ({ title, value })), prices });
const estimate = (rates: Record<string, string>, durationSec: number, resolution: string) => estimateVideo({ rates }, { durationSec, resolution, mode: "reference", generateAudio: false, referenceImages: 0 });

describe("every price unit a model page uses", () => {
  const videoSchema = (fps: number | null) => ({
    components: { schemas: { Input: { type: "object", properties: {
      video: { type: "string", format: "uri" }, prompt: { type: "string" },
      resolution: { type: "string", enum: ["540p", "720p", "1080p"] },
      ...(fps ? { fps: { type: "integer", default: fps } } : {}),
    } }, Output: { type: "string", format: "uri" } } },
  });

  it("reads a price for each million pixels of output video, and estimates it from the size and seconds asked", () => {
    const tiers = [sized({}, price("video_output_total_pixel_count", "per million output video pixels (total)", 0.019))];
    const rates = ratesFromTiers(tiers, 0.016, false, { schema: videoSchema(24) });
    expect(rates).toEqual({ usd_per_million_pixels: "0.019", pixel_rate_fps: "24", pixel_rate_height: "1080" });
    // 1280 x 720 pixels, 24 frames a second, 5 seconds: 110,592,000 pixels at $0.019 a million.
    expect(estimate(rates, 5, "720p")).toBe(2_101_248);
    // No size asked (an edit whose size follows the clip): the largest size the model lists.
    expect(estimate(rates, 5, "model default")).toBe(4_727_808);
    // A schema that lists no frame rate or size: the named fallback.
    const bare = ratesFromTiers(tiers, null, false);
    expect(bare).toEqual({ usd_per_million_pixels: "0.019" });
    expect(estimate(bare, 1, "model default")).toBe(Math.round(PIXEL_PRICE_FALLBACK.height * Math.round((PIXEL_PRICE_FALLBACK.height * 16) / 9) * PIXEL_PRICE_FALLBACK.fps * 0.019));
    expect(listedRateFromRaw("x/y", rates, "720p")).toMatchObject({ unit: "second", microUsd: 420_250 });
  });

  it("reads a price for each megapixel of output frame each second", () => {
    const rates = ratesFromTiers([sized({ "model variant": "precise" }, price("video_output_megapixel_seconds", "per output video megapixel per second", 0.07)), sized({ "model variant": "creative" }, price("video_output_megapixel_seconds", "per output video megapixel per second", 0.1))], null, false);
    expect(rates).toEqual({ usd_per_megapixel_second: "0.1" });
    // 1920 x 1080 is 2.0736 megapixels; 4 seconds at the top variant's $0.10.
    expect(estimate(rates, 4, "1080p")).toBe(829_440);
  });

  it("reads a price per unit from the page's own table of sizes and frame rates (a credit for each output size and rate)", () => {
    const note = ratesFromNote("This model is billed according to a credit calculation that takes into account output resolution and fps.\nOutput | Cost/5s |\n720p → 720p/30fps | $0.027 per 5 seconds |\n720p → 1080p/30fps | $0.093 per 5 seconds |\n720p → 1080p/60fps | $0.187 per 5 seconds |\n720p → 4K/60fps | $0.747 per 5 seconds |");
    expect(note).toMatchObject({ usd_per_second_720p: 0.0054, usd_per_second_1080p: 0.0374, usd_per_second_1080p_30fps: 0.0186, usd_per_second_1080p_60fps: 0.0374, usd_per_second_4k: 0.1494 });
    const rates = ratesFromTiers([sized({}, price("unspecified_billing_metric", "per unit", 0.08))], 0.0037, false, { note: "720p → 1080p/30fps | $0.093 per 5 seconds |\n720p → 1080p/60fps | $0.187 per 5 seconds |" });
    // The estimate takes the top rate for the size, never one frame rate's own.
    expect(estimate(rates, 5, "1080p")).toBe(187_000);
    expect(estimate(rates, 5, "model default")).toBe(187_000);
    // A billing note that names a price for each second of output sound.
    expect(ratesFromNote("This model is billed at $0.01 per second of output audio per sample. Each run generates 10-second sound effects.")).toEqual({ usd_per_second: 0.01 });
    expect(ratesFromTiers([sized({}, price("unspecified_billing_metric", "per unit", 0.08))], null, false)).toEqual({});
  });

  it("reads a voice's price for each character read", () => {
    const rates = ratesFromTiers([sized({}, price("character_input_count", "per thousand input characters", 0.05))], null, false);
    expect(rates).toEqual({ usd_per_character: "0.00005" });
    expect(listedRateFromRaw("x/voice", rates)).toMatchObject({ unit: "character", microUsd: 50 });
  });

  it("never reads the hardware's price for each second as a price for a second of output", () => {
    const model = parseModelPage(page({}), "cjwbw/depth-anything")!;
    expect(model.rates.usd_per_gpu_second).toBe("0.000975");
    expect(estimate(model.rates, 5, "model default")).toBeNull();
    expect(estimate(model.rates, 5, "720p")).toBeNull();
    expect(listedRateFromRaw("cjwbw/depth-anything", model.rates)).toMatchObject({ unit: "run", microUsd: 22_000 });
    // A run's cost is the seconds it ran times that price.
    expect(costFromGpuTime(model.rates, { predict_time: 10 })).toBe(0.00975);
    expect(costFromGpuTime(model.rates, {})).toBeNull();
    // A model with tiers is not billed by GPU time, so it gets no such key.
    expect(ratesFromTiers([sized({}, price("image_output_count", "per output image", 0.04))], null, false, { hardwareUsdPerSecond: 0.0001 })).toEqual({ usd_per_image: "0.04" });
  });

  it("reads a range criterion (input tokens up to 200,000) and the billing note from the page", () => {
    const html = page({ tiers: [{ criteria: [{ title: "input token", value: [null, 200000] }], prices: [{ metric: "token_input_count", title: "per million input tokens", price: "$2" }] }], note: "<p>Billed per token.</p>" });
    const model = parseModelPage(html, "google/gemini-3-pro")!;
    expect(model.tiers[0]!.criteria).toEqual([{ title: "input token", value: ",200000" }]);
    expect(model.billingNote).toBe("Billed per token.");
  });
});

describe("what a prediction cost, from its page tiers and the units it reports", () => {
  it("matches the tier by the size and variant the metrics name, exactly", () => {
    const rows = tierRows([
      sized({ "model variant": "video_in", "target resolution": "480p" }, price("video_output_duration_seconds", "per second of output video", 0.05)),
      sized({ "model variant": "non_video_in", "target resolution": "480p" }, price("video_output_duration_seconds", "per second of output video", 0.04)),
      sized({ "model variant": "non_video_in", "target resolution": "720p" }, price("video_output_duration_seconds", "per second of output video", 0.09)),
    ]);
    expect(costFromMetrics(rows, { video_output_duration_seconds: 4, resolution_target: "480p", model_variant: "non_video_in", token_output_count: 40594, predict_time: 31 })).toEqual({ usd: 0.16, exact: true, lines: [{ metric: "video_output_duration_seconds", units: 4, usdPerUnit: 0.04 }] });
    // A size no tier lists, or no billed units reported: not worked out here.
    expect(costFromMetrics(rows, { video_output_duration_seconds: 4, resolution_target: "4k", model_variant: "non_video_in" })).toBeNull();
    expect(costFromMetrics(rows, { resolution_target: "480p", model_variant: "non_video_in" })).toBeNull();
    expect(costFromMetrics(rows, null)).toBeNull();
  });

  it("uses a picture size's own tier, and the fallback tier only for a size no tier names", () => {
    const rows = tierRows([
      sized({ "target resolution": "1K" }, price("image_output_count", "per output image", 0.15)),
      sized({ "target resolution": "4K" }, price("image_output_count", "per output image", 0.3)),
      sized({ "target resolution": "fallback" }, price("image_output_count", "per output image", 0.035)),
    ]);
    expect(costFromMetrics(rows, { image_output_count: 2, resolution_target: "1K" })).toMatchObject({ usd: 0.3, exact: true });
    expect(costFromMetrics(rows, { image_output_count: 1, resolution_target: "512" })).toMatchObject({ usd: 0.035, exact: true });
  });

  it("takes the top price, marked not exact, where the metrics do not report what tells two tiers apart", () => {
    const rows = tierRows([
      sized({ "with audio": "False", "model variant": "pro" }, price("video_output_duration_seconds", "per second of output video", 0.224)),
      sized({ "with audio": "True", "model variant": "pro" }, price("video_output_duration_seconds", "per second of output video", 0.28)),
      sized({ "with audio": "False", "model variant": "standard" }, price("video_output_duration_seconds", "per second of output video", 0.168)),
    ]);
    expect(costFromMetrics(rows, { video_output_duration_seconds: 5, model_variant: "pro" })).toMatchObject({ usd: 1.4, exact: false });
    expect(costFromMetrics(rows, { video_output_duration_seconds: 5, model_variant: "pro", with_audio: false })).toMatchObject({ usd: 1.12, exact: true });
  });

  it("prices tokens per token, by the range of input tokens the call fell in", () => {
    const rows = tierRows([
      sized({ "input token": ",200000" }, price("token_input_count", "per million input tokens", 2), price("token_output_count", "per thousand output tokens", 0.012)),
      sized({ "input token": "200000," }, price("token_input_count", "per million input tokens", 4), price("token_output_count", "per thousand output tokens", 0.018)),
    ]);
    expect(costFromMetrics(rows, { token_input_count: 1000, token_output_count: 200 })).toMatchObject({ usd: 0.0044, exact: true });
    expect(costFromMetrics(rows, { token_input_count: 300000, token_output_count: 100 })).toMatchObject({ usd: 1.2018, exact: true });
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
    expect(model.rates).toEqual({ usd_per_run: "0.022", usd_per_gpu_second: "0.000975" });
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
