import { describe, expect, it } from "vitest";
import { parseModelRoster } from "../provider/roster.js";
import type { Shot } from "../types.js";
import { filmPictureModel, parseFilmModels, shotClipModel } from "./film-models.js";
import { parseWorld, worldToJson } from "./world.js";

const KLING = { provider: "replicate", id: "kwaivgi/kling-v4.5-preview" } as const, VEO = { provider: "replicate", id: "google/veo-3.1" } as const;
const shot = (model?: object) => ({ spec: model ? { model } : {} }) as unknown as Shot;

describe("the models a film is made on", () => {
  it("are kept with the film as chosen, and nothing unreadable is", () => {
    expect(parseFilmModels({ tier: "high", clips: KLING, pictures: { provider: "nobody", id: "x" }, extra: 1 })).toEqual({ tier: "high", clips: KLING });
    expect(parseFilmModels({ tier: "best", clips: "kling" })).toBeNull();
    const world = parseWorld(worldToJson({ ...parseWorld({}), models: { tier: "high", clips: KLING } }));
    expect(world.models).toEqual({ tier: "high", clips: KLING });
    expect(parseWorld(worldToJson(parseWorld({}))).models).toBeUndefined();
  });

  it("a shot's own model comes before the film's, and with neither it follows the default", () => {
    expect(shotClipModel(shot(VEO), { models: { clips: KLING } })).toEqual(VEO);
    expect(shotClipModel(shot(), { models: { clips: KLING } })).toEqual(KLING);
    expect(shotClipModel(shot(), {})).toBeNull();
  });

  it("the picture model is the same one for making a picture and for changing one, whatever each is listed under", () => {
    const world = (id: string, provider: "fal" | "replicate" = "fal") => ({ models: { pictures: { provider, id } } });
    // One provider lists it twice, for words and for pictures; the other under one id.
    expect(filmPictureModel(world("alibaba/qwen-image-3/text-to-image"), "image", null)).toEqual({ provider: "fal", id: "alibaba/qwen-image-3/text-to-image" });
    expect(filmPictureModel(world("alibaba/qwen-image-3/text-to-image"), "imageEdit", null)).toEqual({ provider: "fal", id: "alibaba/qwen-image-3/edit" });
    expect(filmPictureModel(world("google/nano-banana-2.1", "replicate"), "imageEdit", null)).toEqual({ provider: "replicate", id: "google/nano-banana-2.1" });
    // A service that does not offer it for changing pictures: that work follows the default.
    const roster = parseModelRoster({ roles: { image: ["fal:alibaba/qwen-image-3/text-to-image"], imageEdit: ["fal:google/nano-banana-2.1/edit"] } });
    expect(filmPictureModel(world("alibaba/qwen-image-3/text-to-image"), "imageEdit", roster)).toBeNull();
    expect(filmPictureModel({}, "image", null)).toBeNull();
  });
});
