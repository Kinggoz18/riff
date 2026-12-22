import { afterEach, describe, expect, it } from "vitest";
import { isRiffError } from "../../errors.js";
import { computedCharge, COMPUTED_COST_SOURCE, GPU_SECOND_RATE, TEXT_ESTIMATE_SOURCE, TIER_ESTIMATE_SOURCE, type ComputedCharge } from "../../usage/computed.js";
import { expectProviderEvent, forgetProviderEvent, providerEventFor, setProviderWebhook } from "../events.js";
import { isLikenessReject, isOutputGone } from "../http.js";
import { parsePrediction, type PredictionMetrics } from "../models.js";
import recorded from "../fixtures/replicate/predictions.json";
import { createReplicateAdapter, sameInput } from "./adapter.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./snapshot.js";

/**
 * Replicate's own answers, recorded from live runs through the app's paths: an official picture and video model, a
 * GPU-time model, two language models (one counting tokens), a run aborted before it started and one cancelled while
 * running. Prediction ids and file links are replaced; everything Riff reads (status, model, version, input, metrics) is
 * as Replicate sent it.
 */
type Recorded = keyof typeof recorded;

/** Each model's page prices, as the page reader writes them (`page.ts`), with the hardware's price per GPU second. */
const RATES: Record<string, Record<string, string>> = {
  "google/nano-banana-2.1": { usd_per_image: "0.1134", usd_per_image_1k: "0.0336", usd_per_image_2k: "0.0504", usd_per_image_4k: "0.1134" },
  "bytedance/seedance-2.0-fast": { usd_per_second_480p: "0.08", usd_per_second_720p: "0.17" },
  "lucataco/remove-bg": { usd_per_run: "0.0002", [GPU_SECOND_RATE]: "0.000225" },
  "google/gemini-3-pro": { usd_per_million_input_tokens: "2", usd_per_million_output_tokens: "12" },
  "openai/gpt-5-nano": { usd_per_million_input_tokens: "0.05", usd_per_million_output_tokens: "0.4" },
};

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

/** Replays the recordings: a prediction by id, the list of recent ones, and each model as the API describes it. */
function replay(seen: Array<{ method: string; url: string; body: unknown }> = [], over: Partial<Record<string, () => Response>> = {}): typeof fetch {
  return async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    seen.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null });
    for (const [match, answer] of Object.entries(over)) if (url.includes(match)) return answer!();
    const byId = Object.values(recorded).find((row) => url === `https://api.replicate.com/v1/predictions/${row.id}`);
    if (byId && method === "GET") return json(byId);
    if (url.startsWith("https://api.replicate.com/v1/predictions?") || (url === "https://api.replicate.com/v1/predictions" && method === "GET")) return json({ next: null, results: Object.values(recorded) });
    const model = /\/v1\/models\/([^/]+)\/([^/?]+)$/.exec(url);
    if (model && method === "GET") {
      const id = `${model[1]}/${model[2]}`;
      return json({ owner: model[1], name: model[2], is_official: id !== "lucataco/remove-bg", latest_version: null, rates: RATES[id] ?? {} });
    }
    if (url.endsWith("/predictions") && method === "POST") return json({ ...recorded["video-official"], id: "new_pred", status: "starting", output: null, metrics: null }, 201);
    return json({ detail: "not recorded" }, 404);
  };
}

const adapter = (fetchFn: typeof fetch, cacheMs = 60_000) => createReplicateAdapter({ key: "r8_test", fetch: fetchFn, timeoutMs: 20_000, cache: new Map(), cacheMs, stamp: `rec:${Math.random()}` });

function metricsOf(name: Recorded): PredictionMetrics | null {
  return parsePrediction(recorded[name])!.metrics ?? null;
}

/** Every line is its quantity × its unit price, to the micro-dollar, and the row is the sum of its lines. */
function expectBalanced(charge: ComputedCharge): void {
  for (const line of charge.evidence.lines) {
    expect(Math.abs(line.totalMicroUsd - line.quantity! * line.unitPriceUsd! * 1_000_000)).toBeLessThanOrEqual(0.5);
    expect(line.subtotalMicroUsd - line.discountMicroUsd).toBe(line.totalMicroUsd);
  }
  expect(charge.costMicroUsd).toBe(charge.evidence.lines.reduce((sum, line) => sum + line.totalMicroUsd, 0));
}

afterEach(() => setProviderWebhook("replicate", null));

describe("Replicate's recorded predictions", () => {
  it("are read with their status, metrics and billed units", () => {
    expect(parsePrediction(recorded["image-official"])).toMatchObject({ status: "succeeded", metrics: { predictTimeSec: 13.241917214, counts: { image_output_count: 1 }, labels: { resolution_target: "1K" } } });
    expect(parsePrediction(recorded["video-official"])?.metrics).toMatchObject({ counts: { video_output_duration_seconds: 4 }, labels: { resolution_target: "480p", model_variant: "non_video_in" } });
    expect(parsePrediction(recorded["language-tokens"])?.metrics).toMatchObject({ inputTokens: 7, outputTokens: 1 });
    expect(parsePrediction(recorded["language-no-tokens"])?.metrics).toMatchObject({ inputTokens: null, outputTokens: null, predictTimeSec: 2.077734 });
    expect(parsePrediction(recorded.aborted)).toMatchObject({ status: "aborted", metrics: null });
    expect(parsePrediction(recorded["cancel-while-running"])).toMatchObject({ status: "canceled", metrics: null });
    for (const name of Object.keys(recorded) as Recorded[]) expect(parsePrediction(recorded[name])?.outputGone, name).toBeUndefined();
  });

  it("cost what their units make at the page price, to the cent, for each price kind", () => {
    const picture = computedCharge({ model: "google/nano-banana-2.1", rates: RATES["google/nano-banana-2.1"]!, basis: "output", metrics: metricsOf("image-official"), inputs: recorded["image-official"].input, made: { outputs: 1 } })!;
    expect(picture).toMatchObject({ status: "actual", costMicroUsd: 33_600, units: 1, unit: "image", evidence: { source: COMPUTED_COST_SOURCE } });
    const video = computedCharge({ model: "bytedance/seedance-2.0-fast", rates: RATES["bytedance/seedance-2.0-fast"]!, basis: "output", metrics: metricsOf("video-official"), inputs: recorded["video-official"].input })!;
    expect(video).toMatchObject({ status: "actual", costMicroUsd: 320_000, units: 4, unit: "second" });
    const gpu = computedCharge({ model: "lucataco/remove-bg", rates: RATES["lucataco/remove-bg"]!, basis: "gpu-time", metrics: metricsOf("gpu-time") })!;
    expect(gpu).toMatchObject({ status: "actual", costMicroUsd: 65, unit: "second", evidence: { lines: [{ unit: "gpu second", quantity: 0.287140588, unitPriceUsd: 0.000225 }] } });
    const tokens = computedCharge({ model: "google/gemini-3-pro", rates: RATES["google/gemini-3-pro"]!, basis: "output", metrics: metricsOf("language-tokens"), inputs: recorded["language-tokens"].input, output: recorded["language-tokens"].output })!;
    expect(tokens).toMatchObject({ status: "actual", costMicroUsd: 26, units: 8, unit: "token" });
    const estimate = computedCharge({ model: "openai/gpt-5-nano", rates: RATES["openai/gpt-5-nano"]!, basis: "output", metrics: metricsOf("language-no-tokens"), inputs: recorded["language-no-tokens"].input, output: recorded["language-no-tokens"].output })!;
    // "Reply with the single word: ready" is 33 characters, about 11 tokens at three to a token; "ready" is 2.
    expect(estimate).toMatchObject({ status: "estimate", units: 13, unit: "token", evidence: { source: TEXT_ESTIMATE_SOURCE } });
    const voice = computedCharge({ model: "minimax/speech-02-turbo", rates: { usd_per_million_input_tokens: "60" }, basis: "output", metrics: { predictTimeSec: 1, totalTimeSec: 1, inputTokens: null, outputTokens: null, counts: {}, labels: {} }, inputs: { text: "Hello there, friend." } })!;
    expect(voice).toMatchObject({ status: "actual", costMicroUsd: 1_200, units: 20, unit: "token" });
    const song = computedCharge({ model: "stability-ai/stable-audio-2.5", rates: { usd_per_run: "0.2" }, basis: "output", metrics: { predictTimeSec: 9, totalTimeSec: 9, inputTokens: null, outputTokens: null, counts: { audio_output_count: 1 }, labels: {} } })!;
    expect(song).toMatchObject({ status: "actual", costMicroUsd: 200_000, units: 1, unit: "request" });
    for (const charge of [picture, video, gpu, tokens, estimate, voice, song]) expectBalanced(charge);
  });

  it("count a thinking model's thinking where the run reports no tokens, by the effort asked for and never past its room", () => {
    const rates = { usd_per_million_input_tokens: "1", usd_per_million_output_tokens: "10" };
    const silent = { predictTimeSec: 9, totalTimeSec: 9, inputTokens: null, outputTokens: null, counts: {}, labels: {} };
    const output = "x".repeat(300);
    const at = (inputs: Record<string, string | number>, metrics: typeof silent | (Omit<typeof silent, "inputTokens" | "outputTokens"> & { inputTokens: number; outputTokens: number }) = silent) =>
      computedCharge({ model: "openai/gpt-5.6-sol", rates, basis: "output", metrics, inputs: { prompt: "y".repeat(30), ...inputs }, output })!;
    const thinking = (charge: ReturnType<typeof at>) => (charge.evidence as { lines: Array<{ unit: string; quantity: number }> }).lines.find((row) => row.unit === "thinking token")?.quantity ?? 0;
    const words = at({});
    expect(thinking(words)).toBe(0);
    // 300 characters of answer is about 100 tokens.
    expect(thinking(at({ reasoning_effort: "medium" }))).toBe(100);
    expect(thinking(at({ reasoning_effort: "high" }))).toBe(200);
    expect(thinking(at({ thinking_level: "LOW" }))).toBe(50);
    // An effort this does not know adds nothing rather than a guess.
    expect(thinking(at({ reasoning_effort: "none" }))).toBe(0);
    // Thinking and answer share the room the call was given.
    expect(thinking(at({ reasoning_effort: "high", max_completion_tokens: 150 }))).toBe(50);
    // Its thinking costs what its words cost, a million at $10: 100 tokens more is 1,000 millionths of a dollar.
    expect(at({ reasoning_effort: "medium" }).costMicroUsd).toBe(at({ reasoning_effort: "absent" }).costMicroUsd + 1_000);
    // A run that reports its tokens already counts its thinking in them.
    expect(thinking(at({ reasoning_effort: "high" }, { ...silent, inputTokens: 10, outputTokens: 400 }))).toBe(0);
    for (const charge of [words, at({ reasoning_effort: "high" })]) expectBalanced(charge);
  });

  it("cost the price of the page tier the run fell in, as the page reader lists the tiers", () => {
    // Seedance 2.0 Fast's page: a price per second for each resolution, with a video sent in or not.
    const tiers = [
      { when: { "model variant": "video_in", "target resolution": "480p" }, prices: [{ metric: "video_output_duration_seconds", usd: 0.08 }] },
      { when: { "model variant": "non_video_in", "target resolution": "480p" }, prices: [{ metric: "video_output_duration_seconds", usd: 0.07 }] },
      { when: { "model variant": "video_in", "target resolution": "720p" }, prices: [{ metric: "video_output_duration_seconds", usd: 0.17 }] },
      { when: { "model variant": "non_video_in", "target resolution": "720p" }, prices: [{ metric: "video_output_duration_seconds", usd: 0.15 }] },
    ];
    const video = computedCharge({ model: "bytedance/seedance-2.0-fast", rates: RATES["bytedance/seedance-2.0-fast"]!, tiers, basis: "output", metrics: metricsOf("video-official"), inputs: recorded["video-official"].input })!;
    expect(video).toMatchObject({ status: "actual", costMicroUsd: 280_000, units: 4, unit: "second", evidence: { source: COMPUTED_COST_SOURCE, lines: [{ unit: "video_output_duration_seconds", quantity: 4, unitPriceUsd: 0.07 }] } });
    expectBalanced(video);
    // No duration reported: the stored file's seconds, at the tier the run reported.
    const counts = { predict_time: 72 };
    const measured = computedCharge({ model: "bytedance/seedance-2.0-fast", rates: {}, tiers, basis: "output", metrics: { ...metricsOf("video-official")!, counts }, made: { seconds: 4.04 } })!;
    expect(measured).toMatchObject({ status: "actual", costMicroUsd: 282_800 });
    // A run that does not say which variant it was: the dearer of the tiers it could be, marked as an estimate.
    const unsure = computedCharge({ model: "bytedance/seedance-2.0-fast", rates: {}, tiers, basis: "output", metrics: { ...metricsOf("video-official")!, labels: { resolution_target: "480p" } } })!;
    expect(unsure).toMatchObject({ status: "estimate", costMicroUsd: 320_000, evidence: { source: TIER_ESTIMATE_SOURCE } });
    // Token bands: Gemini 3 Pro's first band, for a short call.
    const gemini = [
      { when: { "input token": ",200000" }, prices: [{ metric: "token_input_count", usd: 0.000002 }, { metric: "token_output_count", usd: 0.000012 }] },
      { when: { "input token": "200000," }, prices: [{ metric: "token_input_count", usd: 0.000004 }, { metric: "token_output_count", usd: 0.000018 }] },
    ];
    expect(computedCharge({ model: "google/gemini-3-pro", rates: {}, tiers: gemini, basis: "output", metrics: metricsOf("language-tokens") })).toMatchObject({ status: "actual", costMicroUsd: 26, units: 8, unit: "token" });
    // A model whose tiers price tokens it did not report falls back to the estimate from text.
    expect(computedCharge({ model: "openai/gpt-5-nano", rates: RATES["openai/gpt-5-nano"]!, tiers: [{ when: {}, prices: [{ metric: "token_input_count", usd: 5e-8 }, { metric: "token_output_count", usd: 4e-7 }] }], basis: "output", metrics: metricsOf("language-no-tokens"), inputs: recorded["language-no-tokens"].input, output: recorded["language-no-tokens"].output })).toMatchObject({ status: "estimate", evidence: { source: TEXT_ESTIMATE_SOURCE } });
  });

  it("measure seconds on the stored file only where the run does not count them, and bill the sound tier used", () => {
    const rates = { usd_per_second_720p: "0.168", usd_per_second_720p_audio: "0.224" };
    const metrics = { predictTimeSec: 40, totalTimeSec: 41, inputTokens: null, outputTokens: null, counts: {}, labels: {} };
    const measured = computedCharge({ model: "kwaivgi/kling-v3-omni-video", rates, basis: "output", metrics, made: { seconds: 5.04 }, inputs: { resolution: "720p", generate_audio: true } })!;
    expect(measured).toMatchObject({ status: "actual", costMicroUsd: 1_128_960, units: 5.04 });
    expectBalanced(measured);
    expect(computedCharge({ model: "kwaivgi/kling-v3-omni-video", rates, basis: "output", metrics, inputs: { resolution: "720p" } })).toBeNull();
    // A model billed by GPU time with no hardware price listed keeps its estimate.
    expect(computedCharge({ model: "lucataco/remove-bg", rates: { usd_per_run: "0.0002" }, basis: "gpu-time", metrics: metricsOf("gpu-time") })).toBeNull();
    // A provider that sends its own bill is never worked out here.
    expect(computedCharge({ model: "google/nano-banana-2.1", rates: RATES["google/nano-banana-2.1"]!, basis: undefined, metrics: metricsOf("image-official") })).toBeNull();
  });
});

describe("the Replicate adapter, replaying the recordings", () => {
  it("says how each prediction is billed, and works out a GPU-time run's cost itself", async () => {
    const client = adapter(replay());
    await client.getModel("lucataco/remove-bg");
    // Its page tiers price it from what it reported, so nothing needs measuring.
    expect(await client.getPrediction(recorded["image-official"].id)).toMatchObject({ basis: "output", status: "succeeded", metered: true });
    expect(await client.getPrediction(recorded["video-official"].id)).toMatchObject({ basis: "output", metered: true });
    expect((await client.getPrediction(recorded["image-official"].id)).billed).toBeUndefined();
    const gpu = await client.getPrediction(recorded["gpu-time"].id);
    expect(gpu).toMatchObject({ basis: "gpu-time", billed: { costMicroUsd: 65, evidence: { source: COMPUTED_COST_SOURCE } } });
    // Aborted before it ran, or an official run cancelled while running: no metrics, nothing billed.
    expect((await client.getPrediction(recorded.aborted.id)).billed).toBeUndefined();
    expect((await client.getPrediction(recorded["cancel-while-running"].id)).billed).toBeUndefined();
  });

  it("asks Replicate to report back where a webhook is registered, and expects the report", async () => {
    setProviderWebhook("replicate", "https://app.example/api/provider-events/replicate");
    const seen: Array<{ method: string; url: string; body: unknown }> = [];
    const client = adapter(replay(seen));
    const pred = await client.submit({ version: "bytedance/seedance-2.0-fast", model: "bytedance/seedance-2.0-fast", input: { prompt: "boat" } });
    const post = seen.find((call) => call.method === "POST")!;
    expect(post.url).toBe("https://api.replicate.com/v1/models/bytedance/seedance-2.0-fast/predictions");
    expect(post.body).toMatchObject({ input: { prompt: "boat" }, webhook: "https://app.example/api/provider-events/replicate", webhook_events_filter: ["completed"] });
    expect(providerEventFor(pred.id)).toBe(pred.id);
    forgetProviderEvent(pred.id);
    setProviderWebhook("replicate", null);
    seen.length = 0;
    await client.submit({ version: "bytedance/seedance-2.0-fast", model: "bytedance/seedance-2.0-fast", input: { prompt: "boat" } });
    expect(seen.find((call) => call.method === "POST")!.body).toEqual({ input: { prompt: "boat" } });
  });

  it("runs a model that is not official on the version it was pinned to", async () => {
    const seen: Array<{ method: string; url: string; body: unknown }> = [];
    const client = adapter(replay(seen));
    await client.submit({ version: recorded["gpu-time"].version, model: "lucataco/remove-bg", input: { image: "https://files.example/in.png" } });
    expect(seen.find((call) => call.method === "POST")).toMatchObject({ url: "https://api.replicate.com/v1/predictions", body: { version: recorded["gpu-time"].version } });
  });

  it("finds the prediction a lost submit made, by model and the very input it sent, and never another's", async () => {
    const client = adapter(replay());
    const since = "2026-12-10T06:48:50.000Z";
    const video = recorded["video-official"];
    const found = await client.findSubmitted!({ version: video.model, model: video.model, input: video.input }, { since });
    expect(found).toMatchObject({ id: video.id, basis: "output" });
    expect(await client.findSubmitted!({ version: video.model, model: video.model, input: { ...video.input, prompt: "another boat" } }, { since })).toBeNull();
    expect(await client.findSubmitted!({ version: video.model, model: video.model, input: video.input }, { since: "2026-12-10T06:49:00.000Z" })).toBeNull();
    expect(await client.findSubmitted!({ version: video.model, model: video.model, input: video.input }, { since, skip: new Set([video.id]) })).toBeNull();
    // Where the time filter is refused, the plain list is read.
    const unfiltered = adapter(replay([], { "created_after=": () => json({ detail: "unknown parameter" }, 400) }));
    expect(await unfiltered.findSubmitted!({ version: video.model, model: video.model, input: video.input }, { since })).toMatchObject({ id: video.id });
    // A long `data:` value comes back cut short; what is left still has to match.
    expect(sameInput({ image: "data:image/png;base64,AAAABBBB" }, { image: "data:image/png;base64,..." })).toBe(true);
    expect(sameInput({ image: "data:image/png;base64,AAAABBBB" }, { image: "data:image/jpeg;base64,..." })).toBe(false);
  });

  it("stands in a schema read before, then the recorded one, when Replicate's API is down, but says a retired model is gone", async () => {
    let status = 200;
    const fetchFn = replay([], { "/v1/models/": () => (status === 200 ? json({ owner: "acme", name: "one", latest_version: { id: "v1", openapi_schema: { components: { schemas: { Input: { properties: { prompt: { type: "string" } } } } } } } }) : json({ detail: "down" }, status)) });
    const client = adapter(fetchFn, 0);
    const first = await client.getModel("acme/one");
    status = 500;
    expect((await client.getModel("acme/one")).schema).toEqual(first.schema);
    const pinned = Object.keys(REPLICATE_SCHEMA_SNAPSHOT)[0]!;
    expect((await client.getModel(pinned)).schema).toEqual(REPLICATE_SCHEMA_SNAPSHOT[pinned]);
    expect((await client.getVersion(pinned, "abc123")).schema).toEqual(REPLICATE_SCHEMA_SNAPSHOT[pinned]);
    await expect(client.getModel("acme/never-recorded")).rejects.toMatchObject({ code: "provider_unavailable" });
    status = 410;
    await expect(client.getModel(pinned)).rejects.toMatchObject({ httpStatus: 410, retryable: false });
  });

  it("says a result is gone when its file was already deleted", async () => {
    const client = adapter(replay([], { "replicate.delivery/fixture/gone": () => new Response("gone", { status: 410 }) }));
    const error = await client.streamUrl("https://replicate.delivery/fixture/gone/output.mp4").catch((e: unknown) => e);
    expect(isOutputGone(error)).toBe(true);
    expect(parsePrediction({ ...recorded["image-official"], output: null, data_removed: true })?.outputGone).toBe(true);
    expect(parsePrediction({ ...recorded["image-official"], output: null })?.outputGone).toBe(true);
  });

  it("reads a status it does not know as unknown, keeping Replicate's word", () => {
    expect(parsePrediction({ ...recorded["image-official"], status: "paused_for_review" })).toMatchObject({ status: "unknown", rawStatus: "paused_for_review" });
    expect(parsePrediction({ ...recorded["image-official"], status: "cancelled" })?.status).toBe("canceled");
  });

  it("knows Replicate's safety refusals as the refusal another model may take", () => {
    for (const error of ["NSFW content detected. Try running it again, or try a different prompt.", "The input or output was flagged as sensitive. Please try again with different inputs.", "Prompt was blocked by the safety filter.", "Your request violates our content policy."]) {
      expect(isLikenessReject({ error }), error).toBe(true);
    }
    for (const error of ["CUDA out of memory.", "Input validation failed: disable_safety_checker must be a boolean", "Prediction interrupted; please retry (code: PA)"]) {
      expect(isLikenessReject({ error }), error).toBe(false);
    }
  });

  it("is refused plainly by a key Replicate rejects", async () => {
    const client = adapter(async () => json({ detail: "Unauthenticated" }, 401));
    await expect(client.getModel("acme/one")).rejects.toSatisfy((e) => isRiffError(e, "provider_auth"));
    expectProviderEvent("x", "x");
    forgetProviderEvent("x");
  });
});
