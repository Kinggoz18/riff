import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { providerContract } from "../../contracts/provider.contract.js";
import { uniquePresetPins, presetFor } from "../presets.js";
import { createFakeProvider, memoryFakeJobStore } from "./adapter.js";
import { isRiffError } from "../../errors.js";
import { requiredInputFields } from "../schema.js";
import { fakeClipBytes, fakeHdClipBytes } from "./clip.js";
import { FAKE_CLIP_URL, FAKE_HD_CLIP_URL, FAKE_QA_FAIL_JSON, FAKE_QA_JSON, FAKE_SCENE_JSON } from "./scenarios.js";
import { FAKE_MASK_URL, fakeMaskBytes } from "./mask.js";
import { FAKE_VOCALS_URL, fakeVocalsBytes } from "./vocals.js";

const runner = { describe, it, beforeEach, afterEach };

providerContract(runner, "replicate", async () => ({ impl: createFakeProvider({ kind: "replicate" }) }));
providerContract(runner, "fal", async () => ({ impl: createFakeProvider({ kind: "fal" }) }));

describe("fake fixtures", () => {
  it("numbers each provider's jobs apart, so two side by side never share one", async () => {
    const ids = await Promise.all((["fal", "replicate"] as const).map(async (kind) => {
      const client = createFakeProvider({ kind });
      const model = (await client.listModels()).find((row) => row.caps.imageOut && !row.caps.videoOut)!;
      return (await client.submit({ model: model.id, input: { prompt: "A paper boat" } } as never)).id;
    }));
    expect(new Set(ids).size).toBe(2);
  });

  it("replays success, failure, slow, cancelled, and restart-mid-job", async () => {
    const client = createFakeProvider({ kind: "replicate" });

    const ok = await client.submit({ version: "v1", input: { prompt: "ok" } });
    expect((await client.getPrediction(ok.id)).status).toBe("processing");
    expect((await client.getPrediction(ok.id)).status).toBe("succeeded");

    const fail = await client.submit({ version: "v1", input: { prompt: "[fail] boom" } });
    expect((await client.getPrediction(fail.id)).status).toBe("failed");

    const slow = await client.submit({ version: "v1", input: { prompt: "ok", scenario: "slow" } });
    expect((await client.getPrediction(slow.id)).status).toBe("processing");
    expect((await client.getPrediction(slow.id)).status).toBe("processing");
    expect((await client.getPrediction(slow.id)).status).toBe("processing");
    expect((await client.getPrediction(slow.id)).output).toBe(FAKE_CLIP_URL);

    const cancel = await client.submit({ version: "v1", input: { prompt: "ok", scenario: "cancelled" } });
    expect((await client.getPrediction(cancel.id)).status).toBe("processing");
    await client.cancelPrediction(cancel.id);
    expect((await client.getPrediction(cancel.id)).status).toBe("canceled");

    const mid = await client.submit({ version: "v1", input: { prompt: "ok", scenario: "restart-mid-job" } });
    expect((await client.getPrediction(mid.id)).status).toBe("processing");
    expect((await client.getPrediction(mid.id)).status).toBe("processing");
    expect((await client.getPrediction(mid.id)).status).toBe("succeeded");
  });

  it("bills a scripted cost after the call, never with it, and only once it succeeded", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const ok = await client.submit({ version: "v1", input: { prompt: "boat [cost]" } });
    const plain = await client.submit({ version: "v1", input: { prompt: "boat" } });
    expect(await client.billedCosts!([ok.id, plain.id], { since: "2026-01-01T00:00:00.000Z" })).toEqual({});
    for (const id of [ok.id, plain.id]) await client.getPrediction(id);
    const done = await client.getPrediction(ok.id);
    await client.getPrediction(plain.id);
    expect(done.status).toBe("succeeded");
    expect(done.costUsd).toBeNull();
    const billed = await client.billedCosts!([ok.id, plain.id, "fake:standard:unknown:99"], { since: "2026-01-01T00:00:00.000Z" });
    expect(billed[ok.id]).toEqual({ costMicroUsd: 200_000, evidence: { source: "fake billing events", lines: [{ unit: "request", quantity: 1, unitPriceUsd: 0.2, subtotalMicroUsd: 200_000, discountMicroUsd: 0, totalMicroUsd: 200_000 }] } });
    expect(billed[plain.id]?.costMicroUsd).toBe(10_000);
    expect(Object.keys(billed)).toHaveLength(2);
  });

  it("can replay a call whose bill never appears", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const started = await client.submit({ version: "v1", input: { prompt: "boat [no-cost]" } });
    await client.getPrediction(started.id);
    const done = await client.getPrediction(started.id);
    expect(done.status).toBe("succeeded"); expect(done.costUsd).toBeNull();
    expect(await client.billedCosts!([started.id], { since: "2026-01-01T00:00:00.000Z" })).toEqual({});
  });

  it("segment returns an off-center people mask", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const pin = presetFor("segment", "fal", "medium");
    expect(pin).toBeTruthy();
    const started = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { video_url: "https://files.example/fake/clip.mp4", prompt: "person" },
    });
    await client.getPrediction(started.id);
    const done = await client.getPrediction(started.id);
    expect(done.output).toBe(FAKE_MASK_URL);
    const { contentType, body } = await client.streamUrl(FAKE_MASK_URL);
    expect(contentType).toBe("image/png");
    let n = 0;
    for await (const c of body) n += c.byteLength;
    expect(n).toBe(fakeMaskBytes().byteLength);
  });

  it("stem split returns vocals, not a mix", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const pin = presetFor("stemSplit", "fal", "medium");
    expect(pin).toBeTruthy();
    const started = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { audio: "https://files.example/fake/mix.m4a", stem: "vocals" },
    });
    await client.getPrediction(started.id);
    const done = await client.getPrediction(started.id);
    expect(done.output).toBe(FAKE_VOCALS_URL);
    const { contentType, body } = await client.streamUrl(FAKE_VOCALS_URL);
    expect(contentType).toBe("audio/wav");
    let n = 0;
    for await (const c of body) n += c.byteLength;
    expect(n).toBe(fakeVocalsBytes().byteLength);
  });

  it("streams the recorded clip without fetch", async () => {
    const client = createFakeProvider();
    const { contentType, body } = await client.streamUrl("https://files.example/fake/clip.mp4");
    expect(contentType).toBe("video/mp4");
    let n = 0;
    for await (const c of body) n += c.byteLength;
    expect(n).toBe(fakeClipBytes().byteLength);
  });

  it("streams a larger clip for 1080p and upscale", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    const pin = presetFor("upscale", "replicate", "medium");
    expect(pin).toBeTruthy();
    const started = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { video: "https://files.example/fake/clip.mp4", target_resolution: "1080p" },
    });
    await client.getPrediction(started.id);
    const done = await client.getPrediction(started.id);
    expect(done.output).toBe(FAKE_HD_CLIP_URL);
    const { body } = await client.streamUrl(FAKE_HD_CLIP_URL);
    let n = 0;
    for await (const c of body) n += c.byteLength;
    expect(n).toBe(fakeHdClipBytes().byteLength);
    expect(n).toBeGreaterThan(fakeClipBytes().byteLength);
  });

  it("vision roles return scripted scores", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    const pin = presetFor("qaVision", "replicate", "medium");
    expect(pin).toBeTruthy();
    const ok = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { prompt: 'Return JSON only: {"identity":0,"style":0,"motion":0}.' },
    });
    expect((await client.getPrediction(ok.id)).status).toBe("processing");
    const done = await client.getPrediction(ok.id);
    expect(done.status).toBe("succeeded");
    expect(done.output).toBe(FAKE_QA_JSON);

    const fail = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { prompt: 'Return JSON only: {"identity":0,"style":0,"motion":0}. [qa-fail]' },
    });
    await client.getPrediction(fail.id);
    expect((await client.getPrediction(fail.id)).output).toBe(FAKE_QA_FAIL_JSON);

    const unread = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { prompt: 'Return JSON only: {"identity":0,"style":0,"motion":0}. [qa-unreadable]' },
    });
    await client.getPrediction(unread.id);
    expect((await client.getPrediction(unread.id)).output).toBe("the identity looks fine");
  });

  it("describe returns a scene fixture, not a score", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    const pin = presetFor("describe", "replicate", "medium");
    const started = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { prompt: 'Return JSON with scene, camera, and action, then one short paragraph. Call every person "the figure".' },
    });
    await client.getPrediction(started.id);
    const done = await client.getPrediction(started.id);
    expect(done.output).toBe(FAKE_SCENE_JSON);
    expect(String(done.output)).not.toMatch(/"identity"/);
  });

  it("low vision accepts image or video on media", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    const pin = presetFor("qaVision", "replicate", "low");
    expect(pin).toBeTruthy();
    const model = await client.getModel(pin!.id);
    expect(model.caps.imageIn).toBe(true);
    expect(model.caps.videoIn).toBe(true);
    const ok = await client.submit({
      version: pin!.version,
      model: pin!.id,
      input: { prompt: "score", media: "https://files.example/clip.mp4" },
    });
    expect(ok.id).toBeTruthy();
  });

  it("serves a schema for every pin", async () => {
    const { uniquePresetPins } = await import("../presets.js");
    for (const kind of ["replicate", "fal"] as const) {
      const client = createFakeProvider({ kind });
      const pins = uniquePresetPins().filter((p) => p.provider === kind);
      for (const pin of pins) {
        const ver = await client.getVersion(pin.id, pin.version);
        expect(ver.schema.components?.schemas?.Input).toBeTruthy();
      }
    }
  });
});


async function inputForPin(kind: string, pin: { id: string; version: string }): Promise<Record<string, unknown>> {
  const client = createFakeProvider({ kind });
  const model = await client.getModel(pin.id);
  const input: Record<string, unknown> = { prompt: "A person in a room" };
  // An endpoint that animates a picture lists none as required, and is refused with none.
  if (/\/image-to-video$/.test(pin.id)) input.start_image_url = "https://files.example/fake/start.png";
  for (const key of requiredInputFields(model.schema)) {
    if (input[key] !== undefined) continue;
    if (key.includes("audio")) input[key] = "https://files.example/fake/audio.m4a";
    else if (key.includes("video") || key.includes("image") || key === "media") input[key] = "https://files.example/fake/clip.mp4";
    else input[key] = "x";
  }
  return input;
}

describe("fake billed costs", () => {
  it.each(uniquePresetPins())("bills a cost for $role on $provider ($id)", async (pin) => {
    const client = createFakeProvider({ kind: pin.provider });
    const submitted = await client.submit({
      version: pin.version,
      model: pin.id,
      input: await inputForPin(pin.provider, pin),
    });
    let done = submitted;
    for (let i = 0; i < 8 && (done.status === "starting" || done.status === "processing"); i++) {
      done = await client.getPrediction(submitted.id);
    }
    expect(done.status).toBe("succeeded");
    const billed = await client.billedCosts!([submitted.id], { since: "2026-01-01T00:00:00.000Z" });
    expect(billed[submitted.id]?.costMicroUsd).toBeGreaterThan(0);
  });
});

describe("durable fake", () => {
  it("persists requests across a new adapter instance", async () => {
    const store = memoryFakeJobStore();
    const a = createFakeProvider({ kind: "replicate", store });
    const started = await a.submit({ version: "v1", input: { prompt: "ok", scenario: "restart-mid-job" } });
    expect((await a.getPrediction(started.id)).status).toBe("processing");
    const b = createFakeProvider({ kind: "replicate", store });
    expect((await b.getPrediction(started.id)).status).toBe("processing");
    expect((await b.getPrediction(started.id)).status).toBe("succeeded");
  });

  it("rejects a submit that is missing a required field", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    await expect(client.submit({ version: "v1", input: {} })).rejects.toSatisfy((e) => isRiffError(e, "invalid_input"));
  });

  it("same idempotency key returns the original prediction", async () => {
    const store = memoryFakeJobStore();
    const a = createFakeProvider({ kind: "replicate", store });
    const first = await a.submit({ version: "v1", input: { prompt: "ok" }, idempotencyKey: "paid:rsv_1" });
    const second = await a.submit({ version: "v1", input: { prompt: "ok" }, idempotencyKey: "paid:rsv_1" });
    expect(second.id).toBe(first.id);
    const b = createFakeProvider({ kind: "replicate", store });
    const third = await b.submit({ version: "v1", input: { prompt: "other" }, idempotencyKey: "paid:rsv_1" });
    expect(third.id).toBe(first.id);
  });

  it("rejects a 422-style likeness at submit", async () => {
    const client = createFakeProvider({ kind: "fal" });
    await expect(client.submit({ version: "v1", input: { prompt: "walk [likeness-submit]" } })).rejects.toSatisfy(
      (e) => isRiffError(e, "likeness_rejected") && (e as { retryable?: boolean }).retryable === false,
    );
  });

  it("rejects a 422-style likeness at result fetch", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const started = await client.submit({ version: "v1", input: { prompt: "walk [likeness-result]" } });
    await client.getPrediction(started.id);
    await expect(client.getPrediction(started.id)).rejects.toSatisfy((e) => isRiffError(e, "likeness_rejected"));
  });

  it("fails a Replicate E005 prediction without retry", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    const started = await client.submit({ version: "v1", input: { prompt: "walk [e005]" } });
    const done = await client.getPrediction(started.id);
    expect(done.status).toBe("failed");
    expect(done.error).toMatch(/E005/);
  });
});
