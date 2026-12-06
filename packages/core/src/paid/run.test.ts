import { describe, expect, it } from "vitest";
import { ManualClock } from "../clock.js";
import { isRiffError, RiffError } from "../errors.js";
import type { Prediction } from "../provider/models.js";
import { mapHttpStatus, modelNetworkError } from "../provider/http.js";
import { budgetError } from "./budget.js";
import { runPaid, type PaidCheckpoint, type PaidCtx, type PaidLog } from "./run.js";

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

  it("timeout after submit does not resubmit", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({
      clock,
      timeoutMs: 10_000,
      gets: [pred({ id: "pred_1", status: "processing" }), pred({ id: "pred_1", status: "processing" }), pred({ id: "pred_1", status: "processing" })],
    });
    await expect(runPaid({ ...args, projectId: null, role: "image" }, ctx)).rejects.toSatisfy((e) => isRiffError(e, "timeout"));
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
    expect(calls).toContain("checkpoint:pred_1");
    expect(calls.some((c) => c.startsWith("cancel:pred_1:"))).toBe(true);
    expect(calls).toContain("release:rsv_1");
    // The cancelled prediction is forgotten, so the job's retry submits fresh instead of reading it back as a Stop.
    expect(calls[calls.length - 1]).toBe("checkpoint:");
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

  it("does not retry a network error on submit", async () => {
    const clock = new ManualClock();
    const { ctx, calls } = makeCtx({ clock });
    const failure = modelNetworkError({ cause: { code: "ENOTFOUND", message: "dns" } });
    let submits = 0;
    ctx.submit = async () => {
      submits += 1;
      calls.push("submit:paid:rsv_1");
      throw failure;
    };
    await expect(runPaid({ ...args, projectId: null }, ctx)).rejects.toBe(failure);
    expect(submits).toBe(1);
    expect(calls.filter((c) => c.startsWith("submit:"))).toHaveLength(1);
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

  it("cancel uses a fresh signal and settles a reported terminal cost", async () => {
    const clock = new ManualClock();
    const jobSignal = new AbortController();
    const { ctx, calls } = makeCtx({ clock });
    ctx.get = async (id, _urls, getSignal) => {
      calls.push(`get:${id}:${getSignal?.aborted ? "aborted" : "live"}`);
      if (jobSignal.signal.aborted) {
        return pred({ id, status: "canceled", costUsd: 0.05 });
      }
      jobSignal.abort();
      return pred({ id, status: "processing" });
    };
    await expect(runPaid({ ...args, projectId: null }, ctx, jobSignal.signal)).rejects.toSatisfy((e) => isRiffError(e, "cancelled"));
    expect(calls.some((c) => c === "cancel:pred_1:fresh")).toBe(true);
    expect(calls.filter((c) => c.startsWith("cancel:pred_1:aborted"))).toEqual([]);
    expect(calls).toContain("settle:rsv_1");
    expect(calls.filter((c) => c.startsWith("release:"))).toEqual([]);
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
