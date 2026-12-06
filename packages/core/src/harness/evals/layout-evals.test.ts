import { describe, expect, it } from "vitest";
import { sceneFromShotSpec } from "../../blocking/camera-paths.js";
import { describeStandIns } from "../../blocking/describe.js";
import { parseSceneSpec } from "../../blocking/spec.js";
import { compileShot } from "../compile.js";
import { parseShotSpec } from "../spec.js";
import { LAYOUT_EVAL_PROMPTS } from "./prompts.js";

const MODELS = ["minimax/h3-max/3d-to-video", "alibaba/wan-3.0/reference-to-video", "bytedance/seedance-2.5/reference-to-video"];

describe("blocked-shot evals on the fake provider", () => {
  it("has four prompts with distinct ids", () => {
    expect(LAYOUT_EVAL_PROMPTS).toHaveLength(4);
    expect(new Set(LAYOUT_EVAL_PROMPTS.map((p) => p.id)).size).toBe(4);
  });
  for (const model of MODELS) {
    it(`compiles to a stable layout prompt for ${model}`, () => {
      const rows = LAYOUT_EVAL_PROMPTS.map((p) => {
        const spec = parseShotSpec({ subjects: p.subjects, camera: { motion: p.preset, presetId: p.preset }, shotType: "wide", durationSec: 6, aspect: "16:9", userText: p.text });
        const scene = sceneFromShotSpec(spec);
        expect(parseSceneSpec(scene).ok, p.id).toBe(true);
        const r = compileShot({ userText: p.text, spec, modelId: model, hasLayoutGuide: true, layoutSubjects: describeStandIns(scene), room: 1500 });
        // The words lead, the clip's job is stated, the stand-ins are named, and the clip's camera move is not repeated.
        expect(r.prompt.startsWith(p.text), p.id).toBe(true);
        expect(r.prompt, p.id).toMatch(/supplies only the camera, blocking, relative positions, timing and occlusion/);
        expect(r.prompt, p.id).toMatch(/Stand-ins: /);
        expect(r.prompt, p.id).not.toMatch(/Wide shot\.|Camera: /);
        return { id: p.id, prompt: r.prompt, negative: r.negative ?? null };
      });
      expect(rows).toMatchSnapshot();
    });
  }
});
