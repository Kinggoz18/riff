import { describe, expect, it } from "vitest";
import { compileShot } from "../compile.js";
import { parseShotSpec } from "../spec.js";
import { EVAL_PROMPTS, PHOTOREAL_EVALS } from "./prompts.js";

const MODELS = ["kwaivgi/kling-v4.0", "google/veo-3.1", "bytedance/seedance-2.0"];

describe("eval set on the fake provider", () => {
  it("has 24 prompts and six photoreal ones", () => {
    expect(EVAL_PROMPTS).toHaveLength(24);
    expect(PHOTOREAL_EVALS).toHaveLength(6);
    expect(new Set(EVAL_PROMPTS.map((p) => p.id)).size).toBe(24);
  });
  for (const model of MODELS) {
    it(`compile output is stable for ${model}`, () => {
      const rows = EVAL_PROMPTS.map((p) => {
        const spec = parseShotSpec({ ...(p.shotType ? { shotType: p.shotType } : {}), ...(p.dialogue ? { sound: { dialogue: [p.dialogue] } } : {}) });
        const r = compileShot({ userText: p.text, spec, modelId: model, photoreal: p.photoreal, room: 600 });
        return { id: p.id, prompt: r.prompt, negative: r.negative ?? null, voice: r.voiceLines.length };
      });
      expect(rows).toMatchSnapshot();
    });
  }
  it("photoreal prompts lose their render-speak and gain the realism line; the others keep every word", () => {
    for (const p of EVAL_PROMPTS) {
      const r = compileShot({ userText: p.text, modelId: "kwaivgi/kling-v4.0", photoreal: p.photoreal, room: 600 });
      if (p.photoreal) {
        expect(r.prompt, p.id).not.toMatch(/\b(8k|4k|ultra detailed|hyperrealistic|masterpiece|highly detailed)\b/i);
        expect(r.prompt, p.id).toContain("Shot like real footage");
      } else expect(r.prompt, p.id).toBe(p.text);
    }
  });
  it("never cuts the user's words at a tight room", () => {
    for (const p of EVAL_PROMPTS.filter((x) => !x.photoreal)) expect(compileShot({ userText: p.text, modelId: "google/veo-3.1", room: 0 }).prompt).toBe(p.text);
  });
});
