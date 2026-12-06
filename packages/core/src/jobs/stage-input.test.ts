import { describe, expect, it } from "vitest";
import { buildDepthInput, buildSegmentInput, buildStemInput } from "./stage-input.js";
import { buildPlanInput } from "./plan.js";
import type { JsonSchema, OpenApiSchema } from "../provider/schema.js";

function schema(properties: Record<string, JsonSchema>, required: string[] = []): OpenApiSchema {
  return { components: { schemas: { Input: { properties, required } } } };
}

describe("stage and planner inputs", () => {
  it("maps depth clips onto video_url or video", () => {
    expect(buildDepthInput(schema({ video_url: { type: "string" } }), { videoUrl: "https://files.example/clip.mp4" })).toEqual({
      video_url: "https://files.example/clip.mp4",
    });
    expect(buildDepthInput(schema({ video: { type: "string" } }), { videoUrl: "https://files.example/clip.mp4" })).toEqual({
      video: "https://files.example/clip.mp4",
    });
  });

  it("maps segment clips onto listed video keys and omits click fields", () => {
    expect(
      buildSegmentInput(schema({ video_url: { type: "string" }, prompt: { type: "string" }, apply_mask: { type: "boolean" } }), {
        videoUrl: "https://files.example/clip.mp4",
      }),
    ).toEqual({ video_url: "https://files.example/clip.mp4", prompt: "person", apply_mask: false });
    expect(
      buildSegmentInput(schema({ video: { type: "string" }, prompt: { type: "string" }, mask_only: { type: "boolean" } }), {
        videoUrl: "https://files.example/clip.mp4",
      }),
    ).toEqual({ video: "https://files.example/clip.mp4", prompt: "person", mask_only: true });
    const sam2 = buildSegmentInput(
      schema({ input_video: { type: "string" }, click_coordinates: { type: "string" } }, ["input_video", "click_coordinates"]),
      { videoUrl: "https://files.example/clip.mp4" },
    );
    expect(sam2).toEqual({ input_video: "https://files.example/clip.mp4" });
    expect(sam2).not.toHaveProperty("click_coordinates");
    expect(sam2).not.toHaveProperty("video");
  });

  it("maps stem audio onto listed audio keys and required prompt", () => {
    expect(
      buildStemInput(schema({ audio_url: { type: "string" }, stems: { type: "array", items: { type: "string" } } }), {
        audioUrl: "https://files.example/mix.m4a",
      }),
    ).toEqual({ audio_url: "https://files.example/mix.m4a", stems: ["vocals"] });
    expect(
      buildStemInput(schema({ audio: { type: "string" }, stem: { type: "string" } }), { audioUrl: "https://files.example/mix.m4a" }),
    ).toEqual({ audio: "https://files.example/mix.m4a", stem: "vocals" });
    expect(
      buildStemInput(schema({ audio: { type: "string" }, isolate_stem: { type: "string" } }), {
        audioUrl: "https://files.example/mix.m4a",
      }),
    ).toEqual({ audio: "https://files.example/mix.m4a", isolate_stem: "vocals" });
    expect(
      buildStemInput(schema({ audio_url: { type: "string" }, prompt: { type: "string" } }, ["audio_url", "prompt"]), {
        audioUrl: "https://files.example/mix.m4a",
      }),
    ).toEqual({ audio_url: "https://files.example/mix.m4a", prompt: "vocals" });
  });

  it("maps planner text onto prompt, or messages when prompt is absent", () => {
    expect(buildPlanInput(schema({ prompt: { type: "string" } }), "Plan shots.")).toEqual({ prompt: "Plan shots." });
    expect(buildPlanInput(schema({ messages: { type: "array" } }), "Plan shots.")).toEqual({
      messages: [{ role: "user", content: "Plan shots." }],
    });
    expect(buildPlanInput(schema({}), "Plan shots.")).toEqual({ prompt: "Plan shots." });
  });

  it("asks for a long enough reply within the model's maximum", () => {
    expect(buildPlanInput(schema({ prompt: { type: "string" }, max_tokens: { type: "integer" } }), "Plan shots.")).toEqual({ prompt: "Plan shots.", max_tokens: 8192 });
    expect(buildPlanInput(schema({ prompt: { type: "string" }, max_new_tokens: { type: "integer", maximum: 4096 } }), "Plan shots.")).toEqual({ prompt: "Plan shots.", max_new_tokens: 4096 });
    expect(buildPlanInput(schema({
      prompt: { type: "string" },
      model: { type: "string", enum: ["deepseek/deepseek-v3.1-terminus", "google/gemini-2.5-flash"] },
      max_tokens: { anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] },
    }), "Plan shots.", "deepseek/deepseek-v3.1-terminus")).toEqual({
      prompt: "Plan shots.",
      model: "deepseek/deepseek-v3.1-terminus",
      max_tokens: 8192,
    });
    expect(buildPlanInput(schema({ prompt: { type: "string" }, model: { type: "string", enum: ["google/gemini-2.5-flash"] } }), "Plan shots.", "not-listed")).toEqual({ prompt: "Plan shots." });
  });
});
