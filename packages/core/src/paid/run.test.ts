import { describe, expect, it } from "vitest";
import { ManualClock } from "../clock.js";
import { isRiffError, RiffError } from "../errors.js";
import type { Prediction } from "../provider/models.js";
import { isOutputGone, mapHttpStatus, modelNetworkError, outputGoneError } from "../provider/http.js";
import { recordProviderNames } from "../provider/model-label.js";
import { LOCAL, ONLINE } from "../deployment.js";
import { budgetError } from "./budget.js";
import { runPaid, RUNNING_GRACE_MS, UNKNOWN_STATUS_POLLS, type PaidCheckpoint, type PaidCtx, type PaidLog } from "./run.js";
import { pendingLook } from "../provider/client.js";

function pred(partial: Partial<Prediction> & { id: string }): Prediction {
  return {
    status: "processing",
    output: null,
    error: null,
    costUsd: null,
    urls: { get: null, cancel: null },
    ...partial,
  };
}

function makeCtx(opts: {
  clock: ManualClock;
  checkpoint?: PaidCheckpoint | null;
  submits?: Array<{ id: string }>;
  gets?: Prediction[];
  getError?: unknown;
  reserve?: () => Promise<{ id: string }>;
  timeoutMs?: number;
}): { ctx: PaidCtx; calls: string[]; logs: PaidLog[] } {
  const calls: string[] = [];
  const logs: PaidLog[] = [];
  let stored = opts.checkpoint ?? null;
  const submits = opts.submits ?? [{ id: "pred_1" }];
  let submitI = 0;
  let getI = 0;
  const ctx: PaidCtx = {
    timeoutMs: opts.timeoutMs ?? 60_000,
    startedAt: opts.clock.now(),
    now: () => opts.clock.now(),
    sleep: async (ms) => {
      opts.clock.advance(ms);
    },
    submit: async (requestId) => {
      calls.push(`submit:${requestId}`);
      const row = submits[submitI++];
      if (!row) throw new Error("extra submit");
      return row;
    },
    get: async (id) => {
      calls.push(`get:${id}`);
      if (opts.getError) throw opts.getError;
      const row = opts.gets?.[getI++] ?? pred({ id, status: "succeeded", output: "https://files.example/out.mp4" });
      return row;
    },
    cancel: async (id, _urls, signal) => {
      calls.push(`cancel:${id}:${signal?.aborted ? "aborted" : "fresh"}`);
    },
    streamOutputs: async (urls) => {
      calls.push(`stream:${urls.length}`);
      return urls.map((_, i) => ({ key: `out/${i}`, bytes: 4, contentType: "video/mp4" }));
    },
    reserve: async () => {
      calls.push("reserve");
      if (opts.reserve) return opts.reserve();
      return { id: "rsv_1" };
    },
    settle: async (id) => {
      calls.push(`settle:${id}`);
    },
    release: async (id) => {
      calls.push(`release:${id}`);
    },
    checkpoint: async () => stored,
    saveCheckpoint: async (cp) => {
      calls.push(`checkpoint:${cp.predictionId || cp.requestId || ""}`);
      stored = cp;
    },
    log: async (entry) => {
      logs.push(entry);
    },
  };
  return { ctx, calls, logs };
}

const args = { jobId: "job_1", projectId: "prj_1" as string | null, role: "videoPreview" as const, inputs: { prompt: "x" } };

describe("runPaid", () => {
  it("a prediction the provider interrupted is submitted once more under a new request id", async () => {
    const clock = new ManualClock();
    let n = 0;
    const { ctx, calls, logs } = makeCtx({
      clock,
      reserve: async () => ({ id: `rsv_${++n}` }),
      submits: [{ id: "pred_1" }, { id: "pred_2" }],
      gets: [pred({ id: "pred_1", status: "failed", error: "Prediction interrupted; please retry (code: PA)" }), pred({ id: "pred_2", status: "succeeded", output: "https://files.example/out.mp4" })],
    });
    const result = await runPaid(args, ctx);
    expect(result.predictionId).toBe("pred_2");
    expect(calls.filter((c) => c.startsWith("submit:"))).toEqual(["submit:paid:rsv_1", "submit:paid:rsv_2"]);
    expect(logs.some((l) => l.action === "resubmit")).toBe(true);
  });

  it("an interruption that repeats stops as a retryable busy error with the failed prediction forgotten", async () => {
    const clock = new ManualClock();
    let n = 0;
    const { ctx } = makeCtx({
      clock,
      reserve: async () => ({ id: `rsv_${++n}` }),
      submits: [{ id: "pred_1" }, { id: "pred_2" }],
      gets: [pred({ id: "pred_1", status: "failed", error: "Prediction interrupted; please retry (code: PA)" }), pred({ id: "pred_2", status: "failed", error: "Prediction interrupted; please retry (code: PA)" })],
    });
    const err = await runPaid(args, ctx).catch((e: unknown) => e);
    expect(isRiffError(err, "provider_unavailable") && (err as RiffError).retryable).toBe(true);
    expect((await ctx.checkpoint())?.predictionId).toBe("");
    expect((await ctx.checkpoint())?.callId).toBeNull();
  });

  it("restart with predictionId collects and does not submit", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      checkpoint: { predictionId: "pred_saved", callId: "rsv_1" },
      gets: [pred({ id: "pred_saved", status: "succeeded", output: "https://files.example/out.mp4" })],
    });
    const result = await runPaid({ ...args, jobId: "job_1" }, ctx);
    expect(result.predictionId).toBe("pred_saved");
    expect(result.costSource).toBe("not_reported");
    expect(calls.filter((c) => c.startsWith("submit:"))).toEqual([]);
    expect(calls.some((c) => c.startsWith("get:"))).toBe(true);
    expect(calls).toContain("settle:rsv_1");
    expect(calls.indexOf("settle:rsv_1")).toBeLessThan(calls.indexOf("stream:1"));
  });

  it("a run still waiting to start at the job's time is cancelled and forgotten, without a second submit", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      timeoutMs: 10_000,
      gets: [pred({ id: "pred_1", status: "starting" }), pred({ id: "pred_1", status: "starting" }), pred({ id: "pred_1", status: "starting" })],
    });
    await expect(runPaid({ ...args, projectId: null, role: "image" }, ctx)).rejects.toSatisfy((e) => isRiffError(e, "timeout"));
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
    expect(calls).toContain("checkpoint:pred_1");
    expect(calls.some((c) => c.startsWith("cancel:pred_1:"))).toBe(true);
    expect(calls).toContain("release:rsv_1");
    // The cancelled prediction is forgotten, so the job's retry submits fresh instead of reading it back as a Stop.
    expect(calls[calls.length - 1]).toBe("checkpoint:");
  });

  it("never cancels a run the provider has started: past the job's time it is waited for and its result kept", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      timeoutMs: 10_000,
      gets: [pred({ id: "pred_1", status: "processing" }), pred({ id: "pred_1", status: "processing" }), pred({ id: "pred_1", status: "processing" }), pred({ id: "pred_1", status: "succeeded", output: "https://files.example/out.mp4" })],
    });
    await runPaid({ ...args, projectId: null, role: "image" }, ctx);
    expect(calls.some((c) => c.startsWith("cancel:"))).toBe(false);
    expect(calls).toContain("settle:rsv_1");
    expect(calls).toContain("stream:1");
  });

  it("stops waiting on a started run only after the grace, still without cancelling it, and keeps it to read again", async () => {
    const clock = new ManualClock();
    const forever = Array.from({ length: 200 }, () => pred({ id: "pred_1", status: "processing" }));
    const { ctx, calls, logs } = makeCtx({ clock, timeoutMs: 10_000, gets: forever });
    const error = await runPaid({ ...args, projectId: null, role: "image" }, ctx).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "timeout", retryable: true });
    expect(calls.some((c) => c.startsWith("cancel:"))).toBe(false);
    expect(clock.now()).toBeGreaterThanOrEqual(10_000 + RUNNING_GRACE_MS);
    expect(logs.find((l) => l.action === "left-running")?.detail).toMatchObject({ reason: "time" });
    expect((await ctx.checkpoint())?.predictionId).toBe("pred_1");
  });

  it("a prediction cancelled at the provider (not by the person) is submitted again, not reported as stopped", async () => {
    const clock = new ManualClock();
    let n = 0;
    const { ctx, calls } = makeCtx({
      clock,
      checkpoint: { predictionId: "pred_old", callId: "rsv_0", requestId: "paid:rsv_0" },
      reserve: async () => ({ id: `rsv_${++n}` }),
      submits: [{ id: "pred_2" }],
      gets: [pred({ id: "pred_old", status: "canceled" }), pred({ id: "pred_2", status: "succeeded", output: "https://files.example/out.mp4" })],
    });
    const result = await runPaid(args, ctx);
    expect(result.predictionId).toBe("pred_2");
    expect(calls.filter((c) => c.startsWith("submit:"))).toEqual(["submit:paid:rsv_1"]);
  });

  it("maps E005 to a non-retryable likeness reject", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      gets: [pred({ id: "pred_1", status: "failed", error: "E005: The input images may contain a real person." })],
    });
    try {
      await runPaid({ ...args, projectId: null, role: "videoFinal" }, ctx);
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "likeness_rejected")).toBe(true);
      expect((e as RiffError).retryable).toBe(false);
      expect((e as RiffError).message).toMatch(/real-looking face|real person/i);
    }
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
  });

  it("maps a 422 at result fetch to likeness_rejected and does not resubmit", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      getError: new RiffError("likeness_rejected", "This model rejected a real-looking face.", "Try a different model, or edit the inputs."),
    });
    try {
      await runPaid({ ...args, projectId: null, role: "videoPreview" }, ctx);
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "likeness_rejected")).toBe(true);
      expect((e as RiffError).retryable).toBe(false);
    }
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
    expect(calls).toContain("release:rsv_1");
  });

  it("rejection ends job with provider message", async () => {
    const clock = new ManualClock();
    const { ctx } = makeCtx({
      clock,
      gets: [pred({ id: "pred_1", status: "failed", error: "face not visible http://evil.example/x" })],
    });
    try {
      await runPaid({ ...args, projectId: null, role: "videoFinal" }, ctx);
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "provider_rejected")).toBe(true);
      expect((e as RiffError).message).toBe("face not visible");
      expect((e as RiffError).hint).toBe("Edit the inputs and start a new job.");
      expect(JSON.stringify(e)).not.toMatch(/http/i);
    }
  });

  it("over cap stops before submit", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      reserve: async () => {
        throw budgetError("job", "call");
      },
    });
    await expect(runPaid({ ...args, role: "planner" }, ctx)).rejects.toSatisfy((e) => isRiffError(e, "budget"));
    expect(calls.filter((c) => c.startsWith("submit:"))).toEqual([]);
  });

  it("provider success settles before download", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      gets: [pred({ id: "pred_1", status: "succeeded", output: ["https://files.example/a.mp4", "https://files.example/b.mp4"], costUsd: 0.12 })],
    });
    const result = await runPaid({ ...args, projectId: null }, ctx);
    expect(result.costSource).toBe("reported");
    expect(result.costMicroUsd).toBe(120_000);
    expect(calls.indexOf("stream:2")).toBeGreaterThan(-1);
    expect(calls).toContain("settle:rsv_1");
    expect(calls.indexOf("settle:rsv_1")).toBeLessThan(calls.indexOf("stream:2"));
    expect(calls.indexOf("checkpoint:pred_1")).toBeGreaterThan(calls.findIndex((c) => c.startsWith("submit:")));
  });

  it("stores returned poll urls on the checkpoint", async () => {
    const clock = new ManualClock();
    const { ctx } = makeCtx({ clock });
    const urls = { get: "https://queue.fal.run/acme/one/requests/p/status", cancel: "https://queue.fal.run/acme/one/requests/p/cancel", result: "https://queue.fal.run/acme/one/requests/p" };
    ctx.submit = async (requestId) => {
      expect(requestId).toMatch(/^paid:/);
      return { id: "pred_1", urls };
    };
    let saved: PaidCheckpoint | null = null;
    ctx.saveCheckpoint = async (cp) => {
      saved = cp;
    };
    ctx.get = async (_id, jobUrls) => {
      expect(jobUrls).toEqual(urls);
      return pred({ id: "pred_1", status: "succeeded", output: "https://files.example/out.mp4" });
    };
    await runPaid({ ...args, projectId: null }, ctx);
    expect(saved).toMatchObject({ predictionId: "pred_1", callId: "rsv_1", urls, charged: true });
  });

  it("accepted then lost response resubmits the same request identity", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({ clock, submits: [{ id: "pred_1" }, { id: "pred_1" }] });
    let n = 0;
    const ids: string[] = [];
    ctx.submit = async (requestId) => {
      ids.push(requestId);
      calls.push(`submit:${requestId}`);
      n += 1;
      if (n === 1) throw new RiffError("timeout", "The model took too long to answer.", "Reshoot.", { retryable: true });
      return { id: "pred_1" };
    };
    await runPaid({ ...args, projectId: null }, ctx);
    expect(ids).toHaveLength(2);
    expect(ids[0]).toBe(ids[1]);
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(2);
    expect(calls.filter((c) => c === "reserve")).toHaveLength(1);
    expect(calls).toContain("settle:rsv_1");
    expect(calls.filter((c) => c.startsWith("release:"))).toEqual([]);
  });

  it("crash before prediction checkpoint resubmits the saved request identity", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      checkpoint: { predictionId: "", callId: "rsv_1", requestId: "paid:rsv_1" },
    });
    const result = await runPaid({ ...args, projectId: null }, ctx);
    expect(result.predictionId).toBe("pred_1");
    expect(calls.filter((c) => c === "reserve")).toEqual([]);
    expect(calls.filter((c) => c.startsWith("submit:"))).toEqual(["submit:paid:rsv_1"]);
  });

  it("success then download failure keeps the charge and retries the download", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      gets: [pred({ id: "pred_1", status: "succeeded", output: "https://files.example/out.mp4", costUsd: 0.2 })],
    });
    let streams = 0;
    ctx.streamOutputs = async (urls) => {
      streams += 1;
      calls.push(`stream:${urls.length}`);
      if (streams === 1) throw new RiffError("storage_unavailable", "The file could not be saved.", "Try again.", { retryable: true });
      return [{ key: "out/0", bytes: 4, contentType: "video/mp4" }];
    };
    await expect(runPaid({ ...args, projectId: null }, ctx)).rejects.toSatisfy((e) => isRiffError(e, "storage_unavailable"));
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
    expect(calls).toContain("settle:rsv_1");
    expect(calls.filter((c) => c.startsWith("release:"))).toEqual([]);
    expect(calls.filter((c) => c.startsWith("cancel:"))).toEqual([]);
    const result = await runPaid({ ...args, projectId: null }, ctx);
    expect(result.predictionId).toBe("pred_1");
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
    expect(calls.filter((c) => c.startsWith("stream:"))).toHaveLength(2);
    expect(calls.filter((c) => c === "settle:rsv_1")).toHaveLength(1);
  });

  it("never sends a submit again after a network error: it only looks for the prediction the first send may have made", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({ clock });
    const failure = modelNetworkError({ cause: { code: "ENOTFOUND", message: "dns" } });
    const looks: Array<{ since: string; send: boolean } | undefined> = [];
    ctx.submit = async (requestId) => {
      looks.push(pendingLook(requestId));
      calls.push(`submit:${requestId}`);
      throw failure;
    };
    await expect(runPaid({ ...args, projectId: null }, ctx)).rejects.toBe(failure);
    // The first is the send; the second may only look (a client never sends a look-only submit).
    expect(looks[0]).toBeUndefined();
    expect(looks[1]).toMatchObject({ send: false });
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(2);
    // The checkpoint says when the send went out, so a retry of the job looks for it before sending.
    expect((await ctx.checkpoint())?.submittedAt).toBeTruthy();
  });

  it("retries 429 on submit", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({ clock });
    const busy = mapHttpStatus(429, null);
    let submits = 0;
    ctx.submit = async (requestId) => {
      submits += 1;
      calls.push(`submit:${requestId}`);
      if (submits === 1) throw busy;
      return { id: "pred_1" };
    };
    await runPaid({ ...args, projectId: null }, ctx);
    expect(submits).toBe(2);
  });

  it("a stop while the run is still waiting to start cancels it with a fresh signal and settles a reported cost", async () => {
    const clock = new ManualClock();
    const jobSignal = new AbortController();
    const { ctx, calls } = makeCtx({ clock });
    ctx.get = async (id, _urls, getSignal) => {
      calls.push(`get:${id}:${getSignal?.aborted ? "aborted" : "live"}`);
      if (jobSignal.signal.aborted) {
        return pred({ id, status: "canceled", costUsd: 0.05 });
      }
      jobSignal.abort();
      return pred({ id, status: "starting" });
    };
    await expect(runPaid({ ...args, projectId: null }, ctx, jobSignal.signal)).rejects.toSatisfy((e) => isRiffError(e, "cancelled"));
    expect(calls.some((c) => c === "cancel:pred_1:fresh")).toBe(true);
    expect(calls.filter((c) => c.startsWith("cancel:pred_1:aborted"))).toEqual([]);
    expect(calls).toContain("settle:rsv_1");
    expect(calls.filter((c) => c.startsWith("release:"))).toEqual([]);
  });

  it("a stop once the run has started leaves it running at the provider and keeps it to read on the next attempt", async () => {
    const clock = new ManualClock();
    const jobSignal = new AbortController();
    const { ctx, calls, logs } = makeCtx({ clock });
    ctx.get = async (id) => {
      calls.push(`get:${id}`);
      jobSignal.abort();
      return pred({ id, status: "processing" });
    };
    const error = await runPaid({ ...args, projectId: null }, ctx, jobSignal.signal).catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "provider_unavailable", retryable: true });
    expect(calls.some((c) => c.startsWith("cancel:"))).toBe(false);
    expect(calls.filter((c) => c.startsWith("release:"))).toEqual([]);
    expect(logs.find((l) => l.action === "left-running")?.detail).toMatchObject({ reason: "stopped" });
    expect((await ctx.checkpoint())?.predictionId).toBe("pred_1");
  });
});

it.each(["submit", "poll"] as const)("logs safe %s diagnostics without URL or token", async operation => {
  const { modelNetworkError, mapHttpStatus } = await import("../provider/http.js");
  for (const failure of [modelNetworkError({ cause: { code: "ENOTFOUND", message: "https://secret.invalid/token" } }), mapHttpStatus(429, null), mapHttpStatus(503, null)]) {
    const { ctx, logs } = makeCtx({ clock: new ManualClock(), ...(operation === "poll" ? { getError: failure } : {}) });
    if (operation === "submit") ctx.submit = async () => { throw failure; };
    await expect(runPaid(args, ctx)).rejects.toBe(failure);
    const diagnostic = logs.filter(log => log.action === "provider-error");
    expect(diagnostic.length).toBeGreaterThan(0);
    expect(diagnostic[0]?.detail).toMatchObject({ operation, ...(failure.networkCode ? { networkCode: "ENOTFOUND" } : { httpStatus: failure.httpStatus }) });
    expect(JSON.stringify(diagnostic)).not.toMatch(/https|secret|token/);
  }
});

describe("runPaid on a provider that sends no bill", () => {
  const gpuBill = { costMicroUsd: 1_350, evidence: { source: "computed", lines: [{ unit: "gpu second", quantity: 6, unitPriceUsd: 0.000225, subtotalMicroUsd: 1_350, discountMicroUsd: 0, totalMicroUsd: 1_350 }] } };

  it("gives back the hold of a run aborted before it started, and submits once more", async () => {
    const clock = new ManualClock();
    let n = 0;
    const { ctx, calls } = makeCtx({
      clock,
      reserve: async () => ({ id: `rsv_${++n}` }),
      submits: [{ id: "pred_1" }, { id: "pred_2" }],
      gets: [pred({ id: "pred_1", status: "aborted" }), pred({ id: "pred_2", status: "succeeded", output: "https://files.example/out.mp4" })],
    });
    const result = await runPaid(args, ctx);
    expect(result.predictionId).toBe("pred_2");
    expect(calls).toContain("release:rsv_1");
    expect(calls.filter((c) => c === "settle:rsv_1")).toEqual([]);
  });

  it("waits out a status it cannot read, logs it once, and never cancels the run", async () => {
    const clock = new ManualClock();
    const unknown = Array.from({ length: UNKNOWN_STATUS_POLLS + 2 }, () => pred({ id: "pred_1", status: "unknown", rawStatus: "paused" }));
    const { ctx, calls, logs } = makeCtx({ clock, gets: [...unknown, pred({ id: "pred_1", status: "succeeded", output: "https://files.example/out.mp4" })], timeoutMs: 60 * 60_000 });
    await runPaid(args, ctx);
    expect(calls.some((c) => c.startsWith("cancel:"))).toBe(false);
    expect(logs.filter((l) => l.action === "unknown-status")).toHaveLength(1);
    expect(logs.find((l) => l.action === "unknown-status")?.detail).toMatchObject({ status: "paused" });
    expect(calls).toContain("settle:rsv_1");
  });

  it("settles the GPU seconds of a run cancelled while running, and gives back the hold of one that billed nothing", async () => {
    const clock = new ManualClock();
    // Cancelled on the provider's side, the call is submitted once more; that one is cancelled too.
    const twice = [{ id: "pred_1" }, { id: "pred_1" }];
    const billed = makeCtx({ clock, submits: twice, gets: [pred({ id: "pred_1", status: "canceled", basis: "gpu-time", billed: gpuBill }), pred({ id: "pred_1", status: "canceled", basis: "gpu-time", billed: gpuBill })] });
    await expect(runPaid(args, billed.ctx)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(billed.calls).toContain("settle:rsv_1");
    expect(billed.logs.find((l) => l.action === "absorbed")?.detail).toMatchObject({ reason: "cancelled-while-running", costMicroUsd: 1_350 });
    const official = makeCtx({ clock, submits: twice, gets: [pred({ id: "pred_1", status: "canceled", basis: "output", metrics: null }), pred({ id: "pred_1", status: "canceled", basis: "output", metrics: null })] });
    await expect(runPaid(args, official.ctx)).rejects.toMatchObject({ code: "provider_unavailable" });
    expect(official.calls).toContain("release:rsv_1");
    expect(official.calls.filter((c) => c.startsWith("settle:"))).toEqual([]);
  });

  it("gives back the hold of a failed run, even one the provider measured", async () => {
    const { ctx, calls } = makeCtx({ clock: new ManualClock(), gets: [pred({ id: "pred_1", status: "failed", error: "bad input", basis: "gpu-time", billed: gpuBill })] });
    await expect(runPaid(args, ctx)).rejects.toMatchObject({ code: "provider_rejected" });
    expect(calls).toContain("release:rsv_1");
    expect(calls.filter((c) => c.startsWith("settle:"))).toEqual([]);
  });

  it("fails a run whose files are already gone: the call stays billed, the cost is logged as absorbed, nothing is retried", async () => {
    for (const gone of ["outputGone", "stream"] as const) {
      const clock = new ManualClock();
      const { ctx, calls, logs } = makeCtx({ clock, gets: [pred({ id: "pred_1", status: "succeeded", output: gone === "stream" ? "https://files.example/out.mp4" : null, ...(gone === "outputGone" ? { outputGone: true } : {}) })] });
      if (gone === "stream") ctx.streamOutputs = async () => { throw outputGoneError(); };
      const error = await runPaid(args, ctx).catch((e: unknown) => e);
      expect(isOutputGone(error), gone).toBe(true);
      expect((error as RiffError).retryable).toBe(false);
      expect(calls).toContain("settle:rsv_1");
      expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
      expect(logs.find((l) => l.action === "absorbed")?.detail).toMatchObject({ predictionId: "pred_1", reason: "output-gone" });
      expect((await ctx.checkpoint())?.predictionId).toBe("");
    }
  });

  it("keeps the provider that made the call on its checkpoint, and what the run measured on its result", async () => {
    const clock = new ManualClock();
    const metrics = { predictTimeSec: 13, totalTimeSec: 13, inputTokens: null, outputTokens: null, counts: { image_output_count: 1 }, labels: {} };
    const { ctx } = makeCtx({ clock, submits: [{ id: "pred_1", provider: "replicate" } as { id: string }], gets: [pred({ id: "pred_1", status: "succeeded", output: "https://files.example/out.png", provider: "replicate", basis: "output", metrics })] });
    const result = await runPaid(args, ctx);
    expect(await ctx.checkpoint()).toMatchObject({ predictionId: "pred_1", provider: "replicate", charged: true });
    expect(result).toMatchObject({ provider: "replicate", basis: "output", metrics, made: { outputs: 1, seconds: null }, inputs: args.inputs, output: "https://files.example/out.png" });
  });

  it("picked up again with a send whose answer was lost, looks for that prediction before sending", async () => {
    const clock = new ManualClock();
    const submittedAt = "2026-12-10T06:48:53.000Z";
    const { ctx } = makeCtx({ clock, checkpoint: { predictionId: "", callId: "rsv_1", requestId: "paid:rsv_1", submittedAt } });
    let look: ReturnType<typeof pendingLook>;
    ctx.submit = async (requestId) => {
      look = pendingLook(requestId);
      return { id: "pred_1" };
    };
    await runPaid(args, ctx);
    expect(look).toEqual({ since: "2026-12-10T06:48:50.000Z", send: true });
  });

  it("maps a safety refusal to the refusal another model may take", async () => {
    const { ctx } = makeCtx({ clock: new ManualClock(), gets: [pred({ id: "pred_1", status: "failed", error: "NSFW content detected. Try running it again, or try a different prompt." })] });
    const error = await runPaid(args, ctx).catch((e: unknown) => e);
    expect(isRiffError(error, "likeness_rejected")).toBe(true);
    expect((error as Error).message).toBe("This model's safety check refused this request.");
  });

  it("never shows a provider's name, links or own words where the service hides providers", async () => {
    recordProviderNames(ONLINE);
    try {
      for (const raw of ["Replicate could not load the model weights", "Output saved to replicate.delivery/xezq/abc", "Fal queue rejected the job", "Error from https://api.replicate.com/v1/predictions/x"]) {
        const { ctx } = makeCtx({ clock: new ManualClock(), gets: [pred({ id: "pred_1", status: "failed", error: raw })] });
        const error = await runPaid(args, ctx).catch((e: unknown) => e) as RiffError;
        expect(`${error.message} ${error.hint}`, raw).not.toMatch(/replicate|\bfal\b|https?:/i);
      }
    } finally {
      recordProviderNames(LOCAL);
    }
  });
});
