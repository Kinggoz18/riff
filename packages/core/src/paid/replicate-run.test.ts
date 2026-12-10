import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { iso, ManualClock } from "../clock.js";
import { clearProviderCache, createProviderClient, notePredictionProvider, setProviderKeySource } from "../provider/client.js";
import { mapHttpStatus } from "../provider/http.js";
import recorded from "../provider/fixtures/replicate/predictions.json";
import type { ProviderClient } from "../provider/types.js";
import { runPaid, type PaidCheckpoint, type PaidCtx } from "./run.js";

const MODEL = "bytedance/seedance-2.0-fast";
const INPUT = { ...recorded["video-official"].input };
const args = { jobId: "job_1", projectId: null, role: "videoPreview" as const, inputs: INPUT };

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

/**
 * Replicate as a live run found it: every create makes a new prediction, whatever its `Idempotency-Key`. `lose` drops the
 * answer of a create that went through (or, with `reached: false`, of one that never arrived); `busy` refuses creates.
 */
let servers = 0;

function replicate(clock: ManualClock, opts: { lose?: number; reached?: boolean; busy?: number } = {}) {
  // Each server's ids are its own, as Replicate's are unique: a process remembers the predictions its calls hold.
  const prefix = `s${++servers}_pred_`;
  const made: Array<Record<string, unknown>> = [];
  let lose = opts.lose ?? 0;
  let busy = opts.busy ?? 0;
  const fetchFn: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (method === "POST" && url === `https://api.replicate.com/v1/models/${MODEL}/predictions`) {
      if (busy > 0) { busy -= 1; return json({ detail: "busy" }, 429); }
      const body = JSON.parse(String(init!.body)) as { input: unknown };
      const reached = lose === 0 || opts.reached !== false;
      if (reached) made.push({ ...recorded["video-official"], id: `${prefix}${made.length + 1}`, input: body.input, status: "starting", output: null, metrics: null, created_at: iso(clock.now()) });
      if (lose > 0) { lose -= 1; throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNRESET" } }); }
      return json(made.at(-1), 201);
    }
    if (method === "GET" && url.startsWith("https://api.replicate.com/v1/predictions?")) return json({ next: null, results: [...made].reverse() });
    const one = /\/v1\/predictions\/([^/]+)$/.exec(url);
    if (method === "GET" && one) {
      const row = made.find((p) => p.id === one[1]);
      return row ? json({ ...recorded["video-official"], id: row.id, input: row.input, created_at: row.created_at }) : json({ detail: "not found" }, 404);
    }
    return json({ detail: "not recorded" }, 404);
  };
  return { made, fetchFn };
}

function ctxFor(client: ProviderClient, clock: ManualClock, start: PaidCheckpoint | null = null) {
  let saved = start;
  const calls: string[] = [];
  const ctx: PaidCtx = {
    timeoutMs: 10 * 60_000,
    startedAt: clock.now(),
    now: () => clock.now(),
    sleep: async (ms) => { clock.advance(ms); },
    submit: (requestId) => client.submit({ version: MODEL, model: MODEL, input: INPUT, idempotencyKey: requestId }),
    get: (id, urls, signal) => client.getPrediction(id, signal, urls),
    cancel: (id, urls, signal) => client.cancelPrediction(id, signal, urls),
    streamOutputs: async (urls) => urls.map((_, i) => ({ key: `out/${i}`, bytes: 4, contentType: "video/mp4" })),
    reserve: async () => { calls.push("reserve"); return { id: "rsv_1" }; },
    settle: async (id) => { calls.push(`settle:${id}`); },
    release: async (id) => { calls.push(`release:${id}`); },
    checkpoint: async () => saved,
    saveCheckpoint: async (cp) => { saved = cp; },
    log: async () => undefined,
  };
  return { ctx, calls, checkpoint: () => saved };
}

describe("a Replicate submit, which Replicate does not make idempotent", () => {
  beforeEach(() => {
    vi.stubEnv("VITEST", "false");
    vi.stubEnv("NODE_ENV", "production");
    vi.stubEnv("RIFF_E2E", "");
    vi.stubEnv("RIFF_FAKE_PROVIDER", "");
    clearProviderCache();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    clearProviderCache();
  });

  it("whose answer was lost finds the prediction it made, and is never sent twice", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T06:48:53.000Z"));
    const server = replicate(clock, { lose: 1 });
    const { ctx, calls } = ctxFor(createProviderClient({ key: "r8_test", kind: "replicate", fetch: server.fetchFn }), clock);
    const result = await runPaid(args, ctx);
    expect(server.made).toHaveLength(1);
    expect(result).toMatchObject({ predictionId: server.made[0]!.id, provider: "replicate", basis: "output", metrics: { counts: { video_output_duration_seconds: 4 } } });
    expect(calls).toEqual(["reserve", "settle:rsv_1"]);
  });

  it("whose send never arrived is not sent again in the same attempt; the job's retry looks, finds none, and sends once", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T06:48:53.000Z"));
    const server = replicate(clock, { lose: 1, reached: false });
    const { ctx, checkpoint } = ctxFor(createProviderClient({ key: "r8_test", kind: "replicate", fetch: server.fetchFn }), clock);
    await expect(runPaid(args, ctx)).rejects.toMatchObject({ code: "provider_unavailable", networkCode: "ECONNRESET" });
    expect(server.made).toHaveLength(0);
    expect(checkpoint()?.submittedAt).toBeTruthy();
    const again = await runPaid(args, ctx);
    expect(server.made).toHaveLength(1);
    expect(again.predictionId).toBe(server.made[0]!.id);
  });

  it("picked up by a restarted worker after a lost answer adopts the prediction instead of making another", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T06:48:53.000Z"));
    const server = replicate(clock);
    // The worker stopped right after its send went out: the prediction exists, and the checkpoint says when it was sent.
    const submittedAt = iso(clock.now());
    await server.fetchFn(`https://api.replicate.com/v1/models/${MODEL}/predictions`, { method: "POST", body: JSON.stringify({ input: INPUT }) });
    clock.advance(30_000);
    const restarted = ctxFor(createProviderClient({ key: "r8_test", kind: "replicate", fetch: server.fetchFn }), clock, { predictionId: "", callId: "rsv_1", requestId: "paid:rsv_1", submittedAt });
    expect((await runPaid(args, restarted.ctx)).predictionId).toBe(server.made[0]!.id);
    expect(server.made).toHaveLength(1);
    expect(restarted.calls).not.toContain("reserve");
  });

  it("clearly refused as busy is sent again after a wait", async () => {
    const clock = new ManualClock(Date.parse("2026-12-10T06:48:53.000Z"));
    const server = replicate(clock, { busy: 1 });
    const { ctx } = ctxFor(createProviderClient({ key: "r8_test", kind: "replicate", fetch: server.fetchFn }), clock);
    expect((await runPaid(args, ctx)).predictionId).toBe(server.made[0]!.id);
    expect(server.made).toHaveLength(1);
    expect(mapHttpStatus(429, null).retryable).toBe(true);
  });
});

describe("a call picked up again after the service switched providers", () => {
  afterEach(() => setProviderKeySource(null));

  it("asks the provider that made the prediction, whichever client the job now has", async () => {
    setProviderKeySource(() => "key");
    const fal = createProviderClient({ key: "", kind: "fal" });
    const replicateClient = createProviderClient({ key: "", kind: "replicate" });
    const started = await fal.submit({ version: "v1", input: { prompt: "boat" } });
    expect(started.provider).toBe("fal");
    const clock = new ManualClock();
    // The job resumes on the Replicate client: the checkpoint names Fal, so each read and cancel goes to Fal.
    const { ctx } = ctxFor(replicateClient, clock, { predictionId: started.id, callId: "rsv_1", requestId: "paid:rsv_1", provider: "fal" });
    const result = await runPaid(args, ctx);
    expect(result).toMatchObject({ predictionId: started.id, provider: "fal" });
    // Without the checkpoint's word, the Replicate client knows nothing of a Fal prediction.
    notePredictionProvider("other", "replicate");
    await expect(replicateClient.getPrediction(started.id)).rejects.toThrow();
  });
});
