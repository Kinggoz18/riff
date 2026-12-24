import type { ModelRole } from "../roles.js";
import type { OpenApiSchema } from "../schema.js";

const uri = { type: "string", format: "uri" } as const;
const uriArr = (maxItems: number) => ({ type: "array", maxItems, items: uri });

export function schemaForRole(role: ModelRole): OpenApiSchema {
  switch (role) {
    case "planner":
      return {
        components: {
          schemas: {
            Input: {
              properties: { prompt: { type: "string" }, system_prompt: { type: "string" } },
              required: ["prompt"],
            },
            Output: { type: "string" },
          },
        },
      };
    case "qaVision":
    case "describe":
      return {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                images: uriArr(12),
                videos: uriArr(10),
              },
              required: ["prompt"],
            },
            Output: { type: "string" },
          },
        },
      };
    case "image":
    case "imageEdit":
      return {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                image_input: uriArr(14),
                style_reference_images: uriArr(7),
                image_weights: { type: "array", items: { type: "number" } },
                aspect_ratio: { type: "string" },
                n: { type: "integer", minimum: 1, maximum: 4 },
                resolution: { type: "string", enum: ["1K", "2K", "4K"] },
              },
              required: ["prompt"],
            },
            Output: uri,
          },
        },
      };
    case "videoPreview":
    case "videoFinal":
      return {
        components: {
          schemas: {
            Input: {
              properties: {
                prompt: { type: "string" },
                image: uri,
                last_frame: uri,
                seed: { type: "integer" },
                reference_video: uri,
                video: uri,
                audio_url: uri,
                reference_images: uriArr(7),
                style_reference_images: uriArr(7),
                image_weights: { type: "array", items: { type: "number" } },
                duration: { type: "number", minimum: 2, maximum: 30 },
                resolution: { type: "string", enum: ["480p", "720p", "1080p"] },
                generate_audio: { type: "boolean" },
              },
              required: ["prompt"],
            },
            Output: uri,
          },
        },
      };
    case "videoEdit":
      return { components: { schemas: { Input: { properties: { prompt: { type: "string" }, video: uri, mask: uri, first_frame: uri, last_frame: uri, aspect_ratio: { type: "string" }, duration: { type: "number", minimum: 2, maximum: 15 } }, required: ["prompt", "video"] }, Output: uri } } };
    case "sfx":
      // As the pinned model's own schema has it: the output is only a link, and the prompt says it describes a sound.
      return { components: { schemas: { Input: { properties: { video: uri, prompt: { type: "string", description: "Text prompt for generated audio" }, duration: { type: "number" } }, required: ["video"] }, Output: uri } } };
    case "speech":
      return { components: { schemas: { Input: { properties: { text: { type: "string", maxLength: 4000 }, voice_id: { type: "string" } }, required: ["text"] }, Output: uri } } };
    case "music":
      return { components: { schemas: { Input: { properties: { prompt: { type: "string" }, seconds_total: { type: "integer", default: 190, minimum: 1, maximum: 190 } }, required: ["prompt"] }, Output: uri } } };
    case "lipSync":
      return { components: { schemas: { Input: { properties: { video: uri, audio: uri }, required: ["video", "audio"] }, Output: uri } } };
    case "depth":
      return {
        components: {
          schemas: {
            Input: {
              properties: {
                video: uri,
                max_res: { type: "number" },
                process_length: { type: "number" },
              },
              required: ["video"],
            },
            Output: uri,
          },
        },
      };
    case "segment":
      return {
        components: {
          schemas: {
            Input: {
              properties: {
                video_url: uri,
                prompt: { type: "string" },
                apply_mask: { type: "boolean" },
                point_prompts: { type: "array" },
              },
              required: ["video_url"],
            },
            Output: uri,
          },
        },
      };
    case "stemSplit":
      return {
        components: {
          schemas: {
            Input: {
              properties: { audio: uri, stem: { type: "string" } },
              required: ["audio"],
            },
            Output: uri,
          },
        },
      };
    case "upscale":
      return {
        components: {
          schemas: {
            Input: {
              properties: {
                video: uri,
                target_resolution: { type: "string", enum: ["720p", "1080p", "4k"] },
              },
              required: ["video"],
            },
            Output: uri,
          },
        },
      };
  }
}

export function imageOnlyVisionSchema(): OpenApiSchema {
  return {
    components: {
      schemas: {
        Input: {
          properties: { prompt: { type: "string" }, images: uriArr(12) },
          required: ["prompt"],
        },
        Output: { type: "string" },
      },
    },
  };
}

export function mediaVisionSchema(): OpenApiSchema {
  return {
    components: {
      schemas: {
        Input: {
          properties: {
            prompt: { type: "string" },
            media: uri,
            video_fps: { type: "number", minimum: 0.1, maximum: 10 },
          },
          required: ["prompt"],
        },
        Output: { type: "string" },
      },
    },
  };
}

export function klingO3Schema(): OpenApiSchema {
  return {
    components: {
      schemas: {
        Input: {
          properties: {
            prompt: {
              type: "string",
              maxLength: 2500,
              description: "Text prompt for video generation. Reference in prompt as @Element1, @Element2 and @Image1, @Image2.",
            },
            start_image_url: uri,
            end_image_url: uri,
            image_urls: uriArr(4),
            elements: { type: "array" },
            duration: { type: "string", enum: ["3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15"] },
            aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"] },
            generate_audio: { type: "boolean" },
            // The shots of a clip in place of its prompt, as the model's own schema has them: one of the two is sent, so neither is required.
            multi_prompt: { anyOf: [{ type: "array", items: { type: "object", properties: { prompt: { type: "string" }, duration: { type: "string", enum: Array.from({ length: 15 }, (_v, i) => String(i + 1)) } } } }, { type: "null" }], description: "List of prompts for multi-shot video generation." },
            shot_type: { type: "string", enum: ["customize", "intelligent"], default: "customize" },
          },
        },
        Output: { type: "object", properties: { video: uri } },
      },
    },
  };
}


export function veoSchema(): OpenApiSchema {
  return { components: { schemas: {
    Input: { properties: {
      prompt: { type: "string" }, duration: { type: "integer", enum: [4, 6, 8] },
      resolution: { type: "string", enum: ["720p", "1080p"] }, aspect_ratio: { type: "string", enum: ["16:9", "9:16"] },
      generate_audio: { type: "boolean" }, image: uri, last_frame: uri, seed: { type: "integer" },
      reference_images: { ...uriArr(3), description: "1 to 3 reference images for subject-consistent generation (reference-to-video, or R2V). Reference images only work with 8-second duration. Last frame is ignored if reference images are provided." },
    }, required: ["prompt"] }, Output: uri,
  } } };
}

const ASPECTS = ["adaptive", "21:9", "16:9", "4:3", "1:1", "3:4", "9:16"];

/** Shapes of the pins that live only in the routing policy (never in presets). Fake catalog only. */
export function routerPinSchema(id: string): OpenApiSchema | null {
  // Read from Fal's public OpenAPI (fetched 6 November 2026): the layout clip is the only required input, and the clip sets length and framing.
  if (id === "minimax/h3-max/3d-to-video") {
    return {
      components: { schemas: { Input: { properties: {
        video_url: { ...uri, description: "Blender video, up to 15 seconds and 32 shots, at a public HTTPS URL." },
        prompt: { type: "string", maxLength: 2000, description: "Scene Intent. Clarifies what the proxies represent or how they move." },
        reference_image_urls: uriArr(8),
        max_generated_reference_images: { type: "integer", minimum: 1, maximum: 8, default: 2 },
        resolution: { type: "string", enum: ["480P", "768P", "1080P"], default: "768P" },
        enable_safety_checker: { type: "boolean", default: true },
      }, required: ["video_url"] }, Output: uri } },
    };
  }
  // Read from Fal's public OpenAPI (fetched 24 December 2026): H3 makes sound with every clip and lists no switch for it.
  if (id === "minimax/h3/reference-to-video") {
    return {
      components: { schemas: { Input: { properties: {
        prompt: { type: "string", maxLength: 50_000 },
        duration: { type: "integer", minimum: 5, maximum: 15, default: 5 },
        resolution: { type: "string", enum: ["480P", "768P", "2K", "4K"], default: "2K" },
        aspect_ratio: { type: "string", enum: ASPECTS, default: "adaptive" },
        reference_image_urls: uriArr(9),
        reference_video_urls: uriArr(3),
        reference_audio_urls: uriArr(3),
        target_audio_url: uri,
        seed: { type: "integer" },
        enable_safety_checker: { type: "boolean", default: true },
        prompt_expansion_mode: { type: "string", enum: ["disabled", "fast", "balanced", "quality"], default: "balanced" },
      }, required: ["prompt"] }, Output: uri } },
    };
  }
  if (id === "minimax/h3-max/reference-to-video") {
    return {
      components: { schemas: { Input: { properties: {
        prompt: { type: "string", maxLength: 50_000 },
        image_url: uri,
        end_image_url: uri,
        duration: { type: "number", minimum: 0.92, maximum: 15, default: 5 },
        resolution: { type: "string", enum: ["480P", "768P", "1080P"], default: "768P" },
        aspect_ratio: { type: "string", enum: ASPECTS, default: "adaptive" },
        reference_image_urls: uriArr(9),
        reference_video_urls: uriArr(3),
        reference_audio_urls: uriArr(3),
        target_audio_url: uri,
        generate_audio: { type: "boolean", default: true, description: "Whether the video includes generated audio. When false, the video is returned without an audio track, at the same price." },
        seed: { type: "integer" },
        prompt_expansion_mode: { type: "string", enum: ["disabled", "balanced", "quality"], default: "balanced" },
      }, required: ["prompt"] }, Output: uri } },
    };
  }
  if (id === "bytedance/seedance-2.5/reference-to-video") {
    return {
      components: { schemas: { Input: { properties: {
        prompt: { type: "string", maxLength: 4000 },
        image_url: uri,
        end_image_url: uri,
        duration: { type: "integer", minimum: 4, maximum: 30 },
        resolution: { type: "string", enum: ["480p", "720p"], default: "720p" },
        aspect_ratio: { type: "string", enum: ASPECTS },
        reference_image_urls: uriArr(9),
        generate_audio: { type: "boolean" },
        seed: { type: "integer" },
      }, required: ["prompt"] }, Output: uri } },
    };
  }
  return null;
}
