import { describe, expect, it } from "vitest";
import { soundsQuote } from "../planner/film-quotes.js";
import { combineEstimates, estimate, FILM_CALL_BOUND, listedRateFromRaw, TOKEN_CALL_BOUND, type EstimateJob, type RateTable } from "./estimate.js";

const rates: RateTable = {
  "alibaba/wan-3.0/reference-to-video": { model: "alibaba/wan-3.0/reference-to-video", unit: "second", microUsd: 50_000 },
  "kwaivgi/kling-v3-omni-video": { model: "kwaivgi/kling-v3-omni-video", unit: "second", microUsd: 168_000 },
  "bytedance/seedream-4.5": { model: "bytedance/seedream-4.5", unit: "image", microUsd: 40_000 },
  "topazlabs/video-upscale": { model: "topazlabs/video-upscale", unit: "second", microUsd: 50_000 },
  "deepseek-ai/deepseek-v3.1": { model: "deepseek-ai/deepseek-v3.1", unit: "run", microUsd: 10_000 },
};

const off = { autoReshoot: false, maxReshoots: 2, autoRetry: false, maxRetries: 3, perJobCalls: 8 };
const on = { ...off, autoReshoot: true };

describe("listedRateFromRaw", () => {
  it("reads a per-second video rate", () => {
    expect(listedRateFromRaw("wan", { usd_per_second_480p: "0.05" }, "480p")).toEqual({
      model: "wan",
      unit: "second",
      microUsd: 50_000,
    });
  });

  it("reads a per-image rate", () => {
    expect(listedRateFromRaw("seedream", { usd_per_image: "0.04" }).microUsd).toBe(40_000);
  });

  it("returns null when no listed rate", () => {
    expect(listedRateFromRaw("missing", {}).microUsd).toBeNull();
    expect(listedRateFromRaw("tokens", { video_tokens: "0.002" }).microUsd).toBeNull();
  });
});

describe("estimate", () => {
  it("video one take plus HD when automatic is off", () => {
    const got = estimate(
      {
        kind: "video",
        durationSec: 4,
        previewModel: "alibaba/wan-3.0/reference-to-video",
        finalModel: "kwaivgi/kling-v3-omni-video",
      },
      rates,
      off,
    );
    expect(got.oneTake).toBe(200_000);
    expect(got.upTo).toBe(200_000 + 672_000);
    expect(got.lines.map((l) => l.label)).toEqual(["Draft", "HD"]);
  });

  it("still uses the image rate times count", () => {
    const got = estimate({ kind: "image", count: 2, model: "bytedance/seedream-4.5" }, rates, off);
    expect(got.oneTake).toBe(80_000);
    expect(got.upTo).toBe(80_000);
  });

  it("style previews charge one image per pack", () => {
    const got = estimate({ kind: "style-previews", packs: 3, model: "bytedance/seedream-4.5" }, rates, off);
    expect(got.oneTake).toBe(120_000);
  });

  it("multi-shot sums every shot plus HD", () => {
    const got = estimate(
      {
        kind: "video",
        durationSec: 4,
        shots: 2,
        previewModel: "alibaba/wan-3.0/reference-to-video",
        finalModel: "kwaivgi/kling-v3-omni-video",
      },
      rates,
      off,
    );
    expect(got.oneTake).toBe(400_000);
    expect(got.upTo).toBe(400_000 + 1_344_000);
  });

  it("HD includes upscale as its own line", () => {
    const got = estimate(
      {
        kind: "hd",
        durationSec: 4,
        finalModel: "kwaivgi/kling-v3-omni-video",
        upscaleModel: "topazlabs/video-upscale",
      },
      rates,
      off,
    );
    expect(got.oneTake).toBe(672_000 + 200_000);
    expect(got.lines.map((l) => l.label)).toEqual(["HD", "Upscale"]);
  });

  it("finishing the approved draft bills the upscale alone", () => {
    const got = estimate(
      { kind: "hd", durationSec: 4, finalModel: "kwaivgi/kling-v3-omni-video", upscaleModel: "topazlabs/video-upscale", skipRender: true },
      rates,
      off,
    );
    expect(got.oneTake).toBe(200_000);
    expect(got.lines.map((l) => l.label)).toEqual(["Upscale"]);
  });

  it("automatic on uses max reshoots and call caps", () => {
    const custom = { ...on, maxReshoots: 1, perJobCalls: 4 };
    const got = estimate(
      {
        kind: "video",
        durationSec: 4,
        previewModel: "alibaba/wan-3.0/reference-to-video",
        finalModel: "kwaivgi/kling-v3-omni-video",
      },
      rates,
      custom,
    );
    expect(got.oneTake).toBe(200_000);
    expect(got.upTo).toBe(200_000 * 2 + 672_000);
  });

  it("missing rate returns No price listed totals", () => {
    const got = estimate(
      {
        kind: "video",
        durationSec: 4,
        previewModel: "missing/model",
        finalModel: "kwaivgi/kling-v3-omni-video",
      },
      rates,
      off,
    );
    expect(got.oneTake).toBeNull();
    expect(got.upTo).toBeNull();
    expect(got.lines[0]?.microUsd).toBeNull();
  });
});

it("prices two four-second shots as two runs and enabled follow-up calls", () => {
  const listed: RateTable = {
    run: { model: "run", unit: "run", microUsd: 100 },
    second: { model: "second", unit: "second", microUsd: 10 },
    qa: { model: "qa", unit: "run", microUsd: 5 },
    tag: { model: "tag", unit: "run", microUsd: 3 },
  };
  const got = estimate({ kind: "video", durationSec: 4, shots: 2, previewModel: "run", finalModel: "second", qaModel: "qa", tagModel: "tag", prepare: [{ label: "Prep", model: "run", calls: 1 }] }, listed, off);
  expect(got.lines.find((line) => line.label.startsWith("Draft"))).toMatchObject({ calls: 2, units: 2, unit: "run", microUsd: 200 });
  expect(got.lines.find((line) => line.label.startsWith("HD"))).toMatchObject({ calls: 2, units: 8, unit: "second", microUsd: 80 });
  expect(got.oneTake).toBe(316);
  expect(got.upTo).toBe(396);
  const retries = estimate({ kind: "video", durationSec: 4, previewModel: "run", finalModel: "run", qaModel: "qa", tagModel: "tag" }, listed, { ...off, autoReshoot: true, maxReshoots: 1 });
  expect(retries.oneTake).toBe(108);
  expect(retries.upTo).toBe(316);
  expect(estimate({ kind: "video", durationSec: 4, previewModel: "run", finalModel: "run", tagModel: "unknown" }, listed, off).oneTake).toBeNull();
});
it("uses individual shot durations and per-second preparation, preserving unknown rates", () => {
  const listed: RateTable = { sec: { model: "sec", unit: "second", microUsd: 10 }, run: { model: "run", unit: "run", microUsd: 100 }, tag: { model: "tag", unit: "run", microUsd: 5 } };
  expect(estimate({ kind: "video", durationSec: 4, shots: 2, durationsSec: [2, 5], previewModel: "sec", finalModel: "run" }, listed).lines[0]).toMatchObject({ calls: 2, units: 7, microUsd: 70 });
  expect(estimate({ kind: "recast", durationSec: 4, previewModel: "run", finalModel: "run", motionGuide: "advanced-face", depthModel: "sec", segmentModel: "run" }, listed).oneTake).toBe(240);
  expect(estimate({ kind: "image", count: 4, model: "run", tagModel: "tag" }, listed).oneTake).toBe(105);
  // One batched tag call, plus the choosing check when two stills are made.
  expect(estimate({ kind: "image", count: 2, model: "run", tagModel: "tag", prepare: [{ label: "Choosing", model: "tag", calls: 1 }] }, listed).lines.map((l) => l.label)).toContain("Choosing");
  expect(listedRateFromRaw("per-video", { usd_per_video: "0.1" })).toMatchObject({ unit: "run", microUsd: 100000 });
});

it("includes the enabled schema-repair call in Planner bounds", () => {
 const table: RateTable = { planner: { model: "planner", unit: "run", microUsd: 10 } };
 expect(estimate({ kind: "plan", model: "planner", count: 3, repair: true }, table)).toMatchObject({ oneTake: 30, upTo: 60 });
});
it("prices planning a film as the long calls it is, and every other planning call as a short one", () => {
  const tariffs = { usd_per_million_input_tokens: "2", usd_per_million_output_tokens: "10" };
  const table: RateTable = { tokens: { ...listedRateFromRaw("tokens", tariffs), tariffs }, flat: { model: "flat", unit: "run", microUsd: 10, tariffs: { usd_per_run: "0.00001" } } };
  const usd = (bound: { input: number; output: number }) => 2 * bound.input + 10 * bound.output;
  expect(estimate({ kind: "plan", model: "tokens" }, table).oneTake).toBe(usd(TOKEN_CALL_BOUND));
  const film = estimate({ kind: "plan", model: "tokens", film: { checks: 1 }, repair: true }, table);
  expect(film.oneTake).toBe(usd(FILM_CALL_BOUND.write) + usd(FILM_CALL_BOUND.check));
  expect(film.upTo).toBe(film.oneTake! + usd(FILM_CALL_BOUND.write));
  // In steps: three writing calls, the review, and one answer that may be asked for again.
  expect(estimate({ kind: "plan", model: "tokens", count: 3, film: { checks: 1 }, repair: 1 }, table).upTo).toBe(4 * usd(FILM_CALL_BOUND.write) + usd(FILM_CALL_BOUND.check));
  // A model billed by the run costs what a run costs.
  expect(estimate({ kind: "plan", model: "flat", film: { checks: 1 } }, table).oneTake).toBe(20);
});
it("uses the published resolution tariff and leaves missing HD terms unknown", () => {
  const model = "tiered";
  const tariff = { usd_per_second_480p: "0.05", usd_per_second_1080p: "0.20" };
  const table: RateTable = { tiered: { ...listedRateFromRaw(model, tariff), tariffs: tariff } };
  const request = { kind: "video" as const, durationSec: 4, previewModel: model, finalModel: model, resolution: "480p", finalResolution: "1080p" };
  expect(estimate(request, table)).toMatchObject({ oneTake: 200000, upTo: 1000000 });
  table.tiered!.tariffs = { usd_per_second_480p: "0.05" };
  expect(estimate(request, table)).toMatchObject({ oneTake: 200000, upTo: null });
});
it("marks Veo generate_audio unknown without an audio tariff and uses one when listed", () => {
  const silent = { usd_per_second: "0.20" };
  const withAudio = { usd_per_second: "0.20", usd_per_second_with_audio: "0.40" };
  const silentTable: RateTable = { "google/veo-3.1": { ...listedRateFromRaw("google/veo-3.1", silent), tariffs: silent } };
  const audioTable: RateTable = { "google/veo-3.1": { ...listedRateFromRaw("google/veo-3.1", withAudio), tariffs: withAudio } };
  const job = { kind: "video" as const, durationSec: 4, previewModel: "google/veo-3.1", finalModel: "google/veo-3.1" };
  expect(estimate(job, silentTable).oneTake).toBe(800_000);
  expect(estimate({ ...job, generateAudio: true }, silentTable).lines[0]?.microUsd).toBeNull();
  expect(estimate({ ...job, generateAudio: true }, silentTable).oneTake).toBeNull();
  expect(estimate({ ...job, generateAudio: true }, audioTable).oneTake).toBe(1_600_000);
  expect(estimate(job, audioTable).oneTake).toBe(800_000);
});

it("does not present a numeric bound when an enabled input billing term is unknown", () => {
  const result = estimate({ kind: "video", durationSec: 4, previewModel: "kwaivgi/kling-v3-omni-video", finalModel: "kwaivgi/kling-v3-omni-video", unknownTerms: ["Reference video input duration billing"] }, rates);
  expect(result.oneTake).toBeNull();
  expect(result.upTo).toBeNull();
  expect(result.lines).toContainEqual({ label: "Reference video input duration billing", model: "", microUsd: null });
});

it("prices one four-image request as one run and Recast HD includes preparation", () => {
 const table: RateTable = { run: { model: "run", unit: "run", microUsd: 100 }, image: { model: "image", unit: "image", microUsd: 10 } };
 expect(estimate({ kind: "image", count: 4, model: "run" }, table).lines[0]).toMatchObject({ calls: 1, units: 1, microUsd: 100 });
 expect(estimate({ kind: "image", count: 4, model: "image" }, table).lines[0]).toMatchObject({ calls: 1, units: 4, microUsd: 40 });
 const hd = estimate({ kind: "recast", quality: "final", durationSec: 4, previewModel: "run", finalModel: "run", motionGuide: "advanced-face", stemModel: "run", depthModel: "run", segmentModel: "run", describeModel: "run", upscaleModel: "run" }, table);
 expect(hd.lines.map(line => line.label)).toEqual(["Voice", "Depth", "Mask", "Describe", "HD", "Upscale"]);
 expect(hd.oneTake).toBe(600);
 expect(hd.upTo).toBe(600);
});

it("prices every extra take of the shots that get them, and checks each one", () => {
  const listed: RateTable = {
    run: { model: "run", unit: "run", microUsd: 100 },
    second: { model: "second", unit: "second", microUsd: 10 },
    qa: { model: "qa", unit: "run", microUsd: 5 },
  };
  const one = estimate({ kind: "video", durationSec: 4, shots: 3, previewModel: "run", finalModel: "second", qaModel: "qa" }, listed, off);
  // Three takes asked for; two of the three shots get them (the third is continued from).
  const three = estimate({ kind: "video", durationSec: 4, shots: 3, previewModel: "run", finalModel: "second", qaModel: "qa", takes: 3, takeShotsSec: [4, 4] }, listed, off);
  expect(three.lines.find((line) => line.label.startsWith("Extra takes"))).toMatchObject({ label: "Extra takes · 4", calls: 4, microUsd: 400 });
  expect(three.lines.find((line) => line.label === "QA")).toMatchObject({ calls: 7, microUsd: 35 });
  expect(three.oneTake! - one.oneTake!).toBe(400 + 4 * 5);
  // One take is today's price exactly.
  expect(estimate({ kind: "video", durationSec: 4, shots: 3, previewModel: "run", finalModel: "second", qaModel: "qa", takes: 1, takeShotsSec: [4, 4] }, listed, off)).toEqual(one);
});

describe("a step's figure holds only that step's lines", () => {
  const rates: RateTable = { "draft-model": { model: "draft-model", unit: "second", microUsd: 112000 }, "final-model": { model: "final-model", unit: "second", microUsd: 400000 }, "up-model": { model: "up-model", unit: "second", microUsd: 50000 } };
  const own = (lines: Array<{ microUsd: number | null; later?: true }>) => lines.filter((line) => !line.later).reduce((sum, line) => sum + (line.microUsd ?? 0), 0);

  it("marks HD and the upscale after drafts as later, for one shot, many shots and Recast", () => {
    const jobs: EstimateJob[] = [
      { kind: "video", previewModel: "draft-model", finalModel: "final-model", durationSec: 5 },
      { kind: "video", previewModel: "draft-model", finalModel: "final-model", upscaleModel: "up-model", durationSec: 5, shots: 5, durationsSec: [5, 8, 6, 8, 6] },
      { kind: "recast", previewModel: "draft-model", finalModel: "final-model", upscaleModel: "up-model", durationSec: 9, quality: "draft" },
    ] as EstimateJob[];
    for (const job of jobs) {
      const quote = estimate(job, rates);
      expect(quote.oneTake).not.toBeNull();
      expect(own(quote.lines), job.kind).toBe(quote.oneTake);
      expect(quote.lines.filter((line) => line.later).map((line) => line.label.replace(/ · .*/, "")).sort()).toEqual("upscaleModel" in job && job.upscaleModel ? ["HD", "Upscale"] : ["HD"]);
      expect(quote.upTo!).toBeGreaterThan(quote.oneTake!);
    }
  });

  it("keeps a later line later when shots are added up, and an HD step's own HD line its own", () => {
    const one = estimate({ kind: "video", previewModel: "draft-model", finalModel: "final-model", durationSec: 5 } as EstimateJob, rates);
    const both = combineEstimates([one, one]);
    expect(own(both.lines)).toBe(both.oneTake);
    expect(both.lines.find((line) => line.label.startsWith("HD"))?.later).toBe(true);
    const hd = estimate({ kind: "hd", finalModel: "final-model", durationSec: 5 } as EstimateJob, rates);
    expect(hd.lines.some((line) => line.later)).toBe(false);
    expect(own(hd.lines)).toBe(hd.oneTake);
  });
});

describe("a call billed by the token has a figure (prices missing, Step 5)", () => {
  it("prices one call at the named bound, and leaves a model with no rate unpriced", () => {
    const opus = listedRateFromRaw("anthropic/claude-opus-4.6", { usd_per_million_input_tokens: "5", usd_per_million_output_tokens: "25" });
    expect(opus).toEqual({ model: "anthropic/claude-opus-4.6", unit: "run", microUsd: (5 * TOKEN_CALL_BOUND.input + 25 * TOKEN_CALL_BOUND.output) });
    expect(listedRateFromRaw("google/gemini-3.1-pro", { usd_per_million_input_tokens: "4", usd_per_million_output_tokens: "18" }).microUsd).toBe(84_000);
    // A speech model billed only for the words it reads is priced per character: $60 a million is 60 micro-dollars each.
    expect(listedRateFromRaw("minimax/speech-02-turbo", { usd_per_million_input_tokens: "60" })).toEqual({ model: "minimax/speech-02-turbo", unit: "character", microUsd: 60 });
    expect(listedRateFromRaw("fal-ai/elevenlabs/tts/turbo-v2.5", { usd_per_character: "0.00005" })).toEqual({ model: "fal-ai/elevenlabs/tts/turbo-v2.5", unit: "character", microUsd: 50 });
    expect(listedRateFromRaw("x/none", {}).microUsd).toBeNull();
    // A per-run price the page lists still wins over the bound.
    expect(listedRateFromRaw("x/both", { usd_per_run: "0.01", usd_per_million_input_tokens: "4", usd_per_million_output_tokens: "18" }).microUsd).toBe(10_000);
  });

  it("gives the checks of a five-shot draft a price, so the step is not left with an unpriced part", () => {
    const table: RateTable = { draft: { model: "draft", unit: "second", microUsd: 112_000 }, final: { model: "final", unit: "second", microUsd: 400_000 }, check: listedRateFromRaw("check", { usd_per_million_input_tokens: "4", usd_per_million_output_tokens: "18" }) };
    const quote = estimate({ kind: "video", previewModel: "draft", finalModel: "final", qaModel: "check", tagModel: "check", durationSec: 5, shots: 5, durationsSec: [5, 8, 6, 8, 6] } as EstimateJob, table);
    expect(quote.oneTake).toBe(33 * 112_000 + 10 * 84_000);
    expect(quote.lines.filter((line) => line.microUsd === null)).toEqual([]);
  });
});

describe("edit quotes for models that bill more than the seconds they make", () => {
  const table = (id: string, tariffs: Record<string, string>) => ({ [id]: { model: id, unit: "second" as const, microUsd: null, tariffs } });

  it("count the clip sent to a model that also bills its input clips (Kling 4.0, 4.0 Flash)", async () => {
    const { replicateListedRates } = await import("../provider/listed-prices.js");
    const kling = table("kwaivgi/kling-v4.0", replicateListedRates("kwaivgi/kling-v4.0"));
    const made = estimate({ kind: "edit", model: "kwaivgi/kling-v4.0", durationSec: 5 }, kling).oneTake!;
    const withClip = estimate({ kind: "edit", model: "kwaivgi/kling-v4.0", durationSec: 5, inputDurationSec: 5 }, kling).oneTake!;
    // With no size asked, the dearer size's prices: $0.235 a second made and $0.141 a second of clip sent.
    expect(made).toBe(1_175_000);
    expect(withClip).toBe(1_175_000 + 705_000);
  });

  it("bill the edits of several clips one by one, each for its own seconds and at least the model's least", () => {
    const sounds = table("mirelo/video-to-sfx-v1.5", { usd_per_second: "0.01", min_billed_seconds: "5", usd_per_request: "0.02" }), of = (clipsSec: number[]) => estimate({ ...soundsQuote(clipsSec), kind: "edit", model: "mirelo/video-to-sfx-v1.5" }, sounds);
    // Clips of 3.04 and 6.6 seconds are billed as 5 and 7, with the fee twice.
    expect(of([3.04, 6.6])).toMatchObject({ oneTake: 160_000, lines: [{ label: "Edit", calls: 2, microUsd: 160_000 }] });
    expect(of([6.6]).oneTake).toBe(90_000);
  });

  it("say how many shots each line of a combined price is for, not how many prices were combined", () => {
    const of = (...labels: string[]) => ({ oneTake: 1, upTo: 1, lines: labels.map((label) => ({ label, model: "m", microUsd: 1 })) });
    expect(combineEstimates([of("HD · 3 shots", "Upscale"), of("Edit")]).lines.map((line) => line.label)).toEqual(["HD · 3 shots", "Upscale", "Edit"]);
    expect(combineEstimates([of("HD"), of("HD", "Upscale")]).lines.map((line) => line.label)).toEqual(["HD · 2 shots", "Upscale"]);
  });

  it("count every sample a sound model makes", () => {
    const mirelo = table("mirelo/video-to-sfx-v1.5", { usd_per_second: "0.01" });
    expect(estimate({ kind: "edit", model: "mirelo/video-to-sfx-v1.5", durationSec: 6 }, mirelo).oneTake).toBe(60_000);
    expect(estimate({ kind: "edit", model: "mirelo/video-to-sfx-v1.5", durationSec: 6, outputs: 2 }, mirelo).oneTake).toBe(120_000);
  });
});

describe("a price by size and frame rate", () => {
  it("takes the smallest listed size the frame fits and the frame-rate band at or above its rate", async () => {
    const { frameRate } = await import("./computed.js");
    const topaz = { usd_per_second_720p_30fps: "0.0054", usd_per_second_720p_60fps: "0.0106", usd_per_second_1080p_30fps: "0.0186", usd_per_second_1080p_60fps: "0.0374", usd_per_second_4k_30fps: "0.0746", usd_per_second_4k_60fps: "0.1494" };
    expect(frameRate(topaz, 1080, 29.97)).toEqual({ usd: 0.0186, size: "1080p", fps: 30 });
    expect(frameRate(topaz, 720, 24)).toEqual({ usd: 0.0054, size: "720p", fps: 30 });
    expect(frameRate(topaz, 1080, 50)).toEqual({ usd: 0.0374, size: "1080p", fps: 60 });
    expect(frameRate(topaz, 1440, 60)).toEqual({ usd: 0.1494, size: "4k", fps: 60 });
    expect(frameRate(topaz, 4320, 120)).toEqual({ usd: 0.1494, size: "4k", fps: 60 });
    expect(frameRate(topaz, null, 30)).toBeNull();
    expect(frameRate({ usd_per_second_720p: "0.0106" }, 720, 30)).toBeNull();
  });
});
