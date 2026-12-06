import { afterEach, describe, expect, it } from "vitest";
import { RiffError } from "../errors.js";
import { ManualClock } from "../clock.js";
import { runPaid, type PaidCtx } from "../paid/run.js";
import { FAL_SCHEMA_SNAPSHOT } from "./fal/snapshot.js";
import { buildPlanInput } from "../jobs/plan.js";
import { inputProps } from "./schema.js";
import type { Prediction } from "./models.js";
import type { ProviderClient } from "./types.js";
import { requiredSettingFrom, resetRequiredSettingsForTests, settingLearned, withRequiredSettings } from "./required-settings.js";

// A refusal recorded on a real job, read through the app.
const RECORDED = "The model 'openai/gpt-oss-120b' requires reasoning to be enabled and cannot be used with reasoning=false. Set reasoning=true or choose a different model.";
const TEXT = FAL_SCHEMA_SNAPSHOT["fal-ai/any-llm"]!;
const VISION = FAL_SCHEMA_SNAPSHOT["fal-ai/any-llm/vision"]!;
afterEach(() => resetRequiredSettingsForTests());

describe("a setting the model needs is read from its refusal, only as its own schema allows", () => {
  it("the recorded refusal, on the recorded text and vision schemas: reasoning, true", () => {
    expect(inputProps(TEXT).reasoning).toMatchObject({ type: "boolean", default: false });
    expect(requiredSettingFrom(RECORDED, TEXT, { prompt: "x", model: "openai/gpt-oss-120b" })).toEqual({ field: "reasoning", value: true });
    expect(requiredSettingFrom(RECORDED, VISION, { prompt: "x" })).toEqual({ field: "reasoning", value: true });
  });
  it("Riff's planner request leaves that field to the provider's default, which is how the refusal came about", () => {
    const sent = buildPlanInput(TEXT, "Return JSON only.", "openai/gpt-oss-120b") as Record<string, unknown>;
    expect(sent.model).toBe("openai/gpt-oss-120b");
    expect("reasoning" in sent).toBe(false);
  });
  it("reads each wording, and the opposite value for 'cannot be used with X=V'", () => {
    const schema = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, reasoning: { type: "boolean" }, safe_mode: { type: "boolean" }, priority: { type: "string", enum: ["throughput", "latency"] }, top_k: { type: "integer" } } } } } } as never;
    expect(requiredSettingFrom("Please set safe_mode to false.", schema, {})).toEqual({ field: "safe_mode", value: false });
    expect(requiredSettingFrom("priority must be throughput for this model", schema, {})).toEqual({ field: "priority", value: "throughput" });
    expect(requiredSettingFrom("This model requires reasoning to be disabled.", schema, {})).toEqual({ field: "reasoning", value: false });
    expect(requiredSettingFrom("cannot be used with reasoning=true", schema, {})).toEqual({ field: "reasoning", value: false });
    expect(requiredSettingFrom("Set top_k=40.", schema, {})).toEqual({ field: "top_k", value: 40 });
    // A wording the same backend is known to use for models whose reasoning cannot be turned off (not seen in Riff's records).
    expect(requiredSettingFrom("Reasoning is mandatory for this endpoint and cannot be disabled.", TEXT, {})).toEqual({ field: "reasoning", value: true });
    // "required" about something that is not a listed true-or-false field is not a setting.
    expect(requiredSettingFrom("A prompt is required.", TEXT, {})).toBeNull();
  });
  it("learns nothing Riff set itself, nothing the schema does not list, and no value it does not allow", () => {
    expect(requiredSettingFrom(RECORDED, TEXT, { reasoning: false })).toBeNull();
    expect(requiredSettingFrom("Set turbo=true.", TEXT, {})).toBeNull();
    expect(requiredSettingFrom("priority must be fastest", TEXT, {})).toBeNull();
    expect(requiredSettingFrom("The prompt contains disallowed content.", TEXT, {})).toBeNull();
    expect(requiredSettingFrom("Set reasoning=maybe", TEXT, {})).toBeNull();
  });
});

/** A client whose model refuses unless `reasoning` is true, the way the recorded one did: at the result (fal) or as a failed prediction. */
function strictClient(where: "result" | "status") {
  const sent: Array<Record<string, unknown>> = [];
  const inputs = new Map<string, Record<string, unknown>>();
  const client = {
    kind: "fal",
    getModel: async () => ({ schema: TEXT }),
    submit: async (body: { input: Record<string, unknown> }) => { const id = `pred_${sent.length + 1}`; sent.push(body.input); inputs.set(id, body.input); return { id, status: "starting", output: null, error: null, costUsd: null, urls: { get: null, cancel: null } } as Prediction; },
    getPrediction: async (id: string) => {
      const ok = inputs.get(id)?.reasoning === true || inputs.get(id)?.model !== "openai/gpt-oss-120b";
      if (!ok && where === "result") throw new RiffError("provider_rejected", RECORDED, "Change the prompt or pick a model that supports these settings.");
      return { id, status: ok ? "succeeded" : "failed", output: ok ? { output: '{"prompt":"ok"}' } : null, error: ok ? null : RECORDED, costUsd: 0.001, urls: { get: null, cancel: null } } as Prediction;
    },
  } as unknown as ProviderClient;
  return { client: withRequiredSettings(client), sent };
}

function paidCtx(client: ProviderClient, input: Record<string, unknown>, calls: string[]): PaidCtx {
  const clock = new ManualClock(0);
  let stored: Parameters<PaidCtx["saveCheckpoint"]>[0] | null = null;
  return {
    timeoutMs: 60_000, startedAt: 0, now: () => clock.now(), sleep: async (ms) => { clock.advance(ms); },
    submit: async (requestId) => { calls.push(`submit:${requestId}`); return client.submit({ version: "fal-ai/any-llm", model: "fal-ai/any-llm", input, idempotencyKey: requestId }); },
    get: async (id, urls) => client.getPrediction(id, undefined, urls),
    cancel: async () => {}, streamOutputs: async () => [],
    reserve: async () => { calls.push("reserve"); return { id: `rsv_${calls.filter((c) => c === "reserve").length}` }; },
    settle: async (id) => { calls.push(`settle:${id}`); }, release: async (id) => { calls.push(`release:${id}`); },
    checkpoint: async () => stored, saveCheckpoint: async (cp) => { stored = cp; }, log: async () => {},
  };
}

describe("a call refused for a default the model does not take is made once more with the setting, for every role", () => {
  for (const where of ["result", "status"] as const) {
    it(`refused at the ${where === "result" ? "result, as fal does" : "prediction's status, as Replicate does"}: retried once, sent with reasoning, charged once`, async () => {
      const { client, sent } = strictClient(where);
      const calls: string[] = [];
      const input = { prompt: "Return JSON only.", model: "openai/gpt-oss-120b" };
      const result = await runPaid({ jobId: "job", projectId: null, role: "planner", inputs: input }, paidCtx(client, input, calls));
      expect(result.costSource).toBe("reported");
      expect(sent).toEqual([input, { ...input, reasoning: true }]);
      // The refused call's reservation is let go; a new one is made and settled.
      expect(calls).toEqual(["reserve", "submit:paid:rsv_1", "release:rsv_1", "reserve", "submit:paid:rsv_2", "settle:rsv_2"]);
      // Later calls for the same model start with it; another model behind the same endpoint does not.
      await client.submit({ version: "fal-ai/any-llm", model: "fal-ai/any-llm", input });
      await client.submit({ version: "fal-ai/any-llm", model: "fal-ai/any-llm", input: { prompt: "x", model: "deepseek/deepseek-v3.1-terminus" } });
      expect(sent.slice(-2)).toEqual([{ ...input, reasoning: true }, { prompt: "x", model: "deepseek/deepseek-v3.1-terminus" }]);
    });
  }
  it("a second refusal is not retried again, and a refusal that names no setting is not retried at all", async () => {
    const stubborn = withRequiredSettings({ kind: "fal", getModel: async () => ({ schema: TEXT }), submit: async () => ({ id: "p" }), getPrediction: async () => { throw new RiffError("provider_rejected", RECORDED, ""); } } as unknown as ProviderClient);
    const calls: string[] = [];
    const err = await runPaid({ jobId: "j", projectId: null, role: "planner", inputs: {} }, paidCtx(stubborn, { prompt: "x", model: "openai/gpt-oss-120b" }, calls)).catch((e: unknown) => e);
    expect(settingLearned(err)).toBe(false);
    expect(calls.filter((c) => c.startsWith("submit"))).toHaveLength(2);
    const plain = withRequiredSettings({ kind: "fal", getModel: async () => ({ schema: TEXT }), submit: async () => ({ id: "p" }), getPrediction: async () => { throw new RiffError("provider_rejected", "The prompt contains disallowed content.", ""); } } as unknown as ProviderClient);
    const calls2: string[] = [];
    await expect(runPaid({ jobId: "j", projectId: null, role: "qaVision", inputs: {} }, paidCtx(plain, { prompt: "x" }, calls2))).rejects.toMatchObject({ code: "provider_rejected", message: "The prompt contains disallowed content." });
    expect(calls2.filter((c) => c.startsWith("submit"))).toHaveLength(1);
  });
});
