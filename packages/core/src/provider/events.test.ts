import { afterEach, describe, expect, it } from "vitest";
import { ManualClock } from "../clock.js";
import { runPaid, type PaidCtx } from "../paid/run.js";
import { createFalAdapter, FAL_QUEUE } from "./fal/adapter.js";
import { jobId } from "./fal/parse.js";
import {
  announceProviderEvent,
  expectProviderEvent,
  forgetProviderEvent,
  providerEventFor,
  setProviderWebhook,
  waitForProviderEvent,
  WEBHOOK_FIRST_POLL_MS,
  WEBHOOK_SAFETY_POLL_MS,
} from "./events.js";

/** A wait that only ends when it is woken (its signal aborts), so a test sees exactly what woke it. */
function wakeOnly(waits: number[]): (ms: number, signal?: AbortSignal) => Promise<void> {
  return (ms, signal) =>
    new Promise((_, reject) => {
      waits.push(ms);
      signal?.addEventListener("abort", () => reject(new Error("woken")), { once: true });
    });
}

afterEach(() => setProviderWebhook("fal", null));

describe("provider reports", () => {
  it("wake the call waiting on that request, and only that one", async () => {
    const waits: number[] = [];
    let other = false;
    void waitForProviderEvent("req_other", 30_000, wakeOnly(waits)).then(() => (other = true), () => (other = true));
    const waiting = waitForProviderEvent("req_1", 30_000, wakeOnly(waits));
    announceProviderEvent("req_1");
    await waiting;
    expect(other).toBe(false);
    announceProviderEvent("req_other");
  });

  it("count when they come while the call is reading the provider, so it looks again at once", async () => {
    announceProviderEvent("req_early");
    const waits: number[] = [];
    await waitForProviderEvent("req_early", 30_000, wakeOnly(waits));
    expect(waits).toEqual([]);
  });

  it("never stop the person's own stop: an aborted call still ends as aborted", async () => {
    const stop = new AbortController();
    const waiting = waitForProviderEvent("req_stop", 30_000, wakeOnly([]), stop.signal);
    stop.abort();
    await expect(waiting).rejects.toThrow("woken");
  });

  it("are expected only for requests sent with a webhook, and forgotten when the call is done", () => {
    expect(providerEventFor("fal-ai/flux/dev::req_9")).toBeNull();
    expectProviderEvent("fal-ai/flux/dev::req_9", "req_9");
    expect(providerEventFor("fal-ai/flux/dev::req_9")).toBe("req_9");
    forgetProviderEvent("fal-ai/flux/dev::req_9");
    expect(providerEventFor("fal-ai/flux/dev::req_9")).toBeNull();
  });
});

describe("a Fal request sent with a webhook", () => {
  function falFetch(seen: URL[]): typeof fetch {
    return async (input, init) => {
      const url = new URL(String(input));
      if ((init?.method ?? "GET") !== "POST") return new Response("{}", { status: 404 });
      seen.push(url);
      return Response.json({ request_id: "req_hook", status: "IN_QUEUE", status_url: `${FAL_QUEUE}/fal-ai/flux/requests/req_hook/status`, response_url: `${FAL_QUEUE}/fal-ai/flux/requests/req_hook`, cancel_url: `${FAL_QUEUE}/fal-ai/flux/requests/req_hook/cancel` });
    };
  }
  const adapter = (fetchFn: typeof fetch) => createFalAdapter({ key: "key", fetch: fetchFn, timeoutMs: 20_000, cache: new Map(), cacheMs: 0, stamp: "hook" });

  it("names the service's report address, and the call then waits for the report", async () => {
    setProviderWebhook("fal", "https://app.example.com/api/provider-events/fal");
    const seen: URL[] = [];
    const pred = await adapter(falFetch(seen)).submit({ version: "", model: "fal-ai/flux/dev", input: { prompt: "a lamp" } });
    expect(seen[0]?.searchParams.get("fal_webhook")).toBe("https://app.example.com/api/provider-events/fal");
    expect(providerEventFor(pred.id)).toBe("req_hook");
    forgetProviderEvent(pred.id);
  });

  it("is sent as before where no address is registered, and the call polls as usual", async () => {
    const seen: URL[] = [];
    const pred = await adapter(falFetch(seen)).submit({ version: "", model: "fal-ai/flux/dev", input: { prompt: "a lamp" } });
    expect(seen[0]?.search).toBe("");
    expect(providerEventFor(pred.id)).toBeNull();
  });
});

describe("a paid call", () => {
  function ctxFor(clock: ManualClock, waits: number[], states: string[]): PaidCtx {
    let looks = 0;
    return {
      timeoutMs: 600_000,
      startedAt: clock.now(),
      now: () => clock.now(),
      sleep: async (ms, signal) => {
        waits.push(ms);
        if (signal?.aborted) throw new Error("aborted");
        clock.advance(ms);
      },
      submit: async () => {
        const id = jobId("fal-ai/flux/dev", "req_paid");
        expectProviderEvent(id, "req_paid");
        return { id };
      },
      get: async (id) => ({ id, status: (states[looks++] ?? "succeeded") as "processing", output: "https://v3.fal.media/out.png", error: null, costUsd: null, urls: { get: null, cancel: null } }),
      cancel: async () => {},
      streamOutputs: async (urls) => urls.map((_, i) => ({ key: `out/${i}`, bytes: 4, contentType: "image/png" })),
      reserve: async () => ({ id: "rsv_1" }),
      settle: async () => {},
      release: async () => {},
      checkpoint: async () => null,
      saveCheckpoint: async () => {},
      log: async () => {},
    };
  }

  it("sent with a webhook waits long between looks, as the report wakes it sooner", async () => {
    const waits: number[] = [];
    const result = await runPaid({ jobId: "job_1", projectId: null, role: "image", inputs: { prompt: "x" } }, ctxFor(new ManualClock(), waits, ["processing", "processing"]));
    expect(waits).toEqual([WEBHOOK_FIRST_POLL_MS, WEBHOOK_SAFETY_POLL_MS, WEBHOOK_SAFETY_POLL_MS]);
    // Done with it: the next call on this id polls as usual.
    expect(providerEventFor(result.predictionId)).toBeNull();
  });
});
