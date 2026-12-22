import { describe, expect, it } from "vitest";
import { assertPlanPayload, buildPlanInput, planIdempotencyKey, planOutputTokens, PLAN_OUTPUT_TOKENS } from "./plan.js";

// A stand-in hash: the same text gives the same digest, different text a different one.
const fresh = () => { let text = ""; return { update: (c: Uint8Array) => { text += new TextDecoder().decode(c); }, digestHex: () => [...text].reduce((n, ch) => (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0, 7).toString(16).padStart(32, "0") }; };
const photo = { source: { type: "asset", id: "ast_PHOTO" }, role: "identity", strength: 0.8 } as const;

describe("a plan's start pictures", () => {
  it("are kept when sent, and left out when none are", () => {
    const sent = assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo], starts: [photo] });
    expect(sent.starts).toEqual([photo]);
    expect(assertPlanPayload({ projectId: "prj", short: "A short story.", starts: [] })).not.toHaveProperty("starts");
    expect(() => assertPlanPayload({ projectId: "prj", short: "A short story.", starts: "ast_PHOTO" })).toThrow("References must be a list.");
  });

  it("make a different plan from the same words, and leave every other plan's key as it was", () => {
    const base = assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo] });
    const started = assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo], starts: [photo] });
    expect(planIdempotencyKey(started, fresh())).not.toBe(planIdempotencyKey(base, fresh()));
    expect(planIdempotencyKey(assertPlanPayload({ projectId: "prj", short: "Bring my photo to life.", format: "photo-to-life", references: [photo], starts: [] }), fresh())).toBe(planIdempotencyKey(base, fresh()));
  });
});

describe("the planner model is asked to work a film out, with room to write all of it", () => {
  const input = (props: Record<string, unknown>, opts?: Parameters<typeof buildPlanInput>[3]) => buildPlanInput({ components: { schemas: { Input: { type: "object", properties: { prompt: { type: "string" }, ...props } } } } } as never, "Plan it.", null, opts) as Record<string, unknown>;
  const levels = (key: string, ...names: string[]) => ({ [key]: { type: "string", enum: names, default: "none" } });
  const REASONING = { ...levels("reasoning_effort", "none", "low", "medium", "high", "xhigh"), max_completion_tokens: { type: "integer", nullable: true } };

  it("in the model's own word for it, for writing a film and more lightly for reading one over", () => {
    expect(input(REASONING, { effort: "plan" }).reasoning_effort).toBe("medium");
    expect(input(REASONING, { effort: "check" }).reasoning_effort).toBe("low");
    expect(input(levels("thinking_level", "none", "low", "high"), { effort: "plan" }).thinking_level).toBe("high");
    // A model with no such setting, or whose only words are strange, is sent none.
    expect(input({}, { effort: "plan" })).toEqual({ prompt: "Plan it." });
    expect(input(levels("reasoning_effort", "none", "auto"), { effort: "plan" })).not.toHaveProperty("reasoning_effort");
  });
  it("leaves every other call as it was: no thinking, and the model's own room", () => {
    expect(input(REASONING)).toEqual({ prompt: "Plan it." });
    expect(input({ max_tokens: { type: "integer", maximum: 64_000 } })).toEqual({ prompt: "Plan it.", max_tokens: PLAN_OUTPUT_TOKENS });
  });
  it("gives an answer room for every shot the film may have, within the model's own maximum, and an end to what thinking may cost", () => {
    expect(planOutputTokens(6)).toBe(PLAN_OUTPUT_TOKENS);
    expect(planOutputTokens(60)).toBeGreaterThan(60 * 500);
    expect(planOutputTokens(6, true)).toBeGreaterThan(planOutputTokens(6));
    expect(input({ max_tokens: { type: "integer", maximum: 64_000 } }, { effort: "plan", shots: 60 }).max_tokens).toBe(planOutputTokens(60));
    expect(input({ max_tokens: { type: "integer", maximum: 9000 } }, { effort: "plan", shots: 60 }).max_tokens).toBe(9000);
    expect(input(REASONING, { effort: "plan", shots: 60 }).max_completion_tokens).toBe(planOutputTokens(60, true));
  });
});
