import { describe, expect, it } from "vitest";
import { effectiveTalking, picksForTier, type Project, type Shot } from "@riff/core";
import { projectSound, withFilmSpeech } from "./planner-sound.js";

const settings = { getModelRoles: () => picksForTier("medium") };
const project = (sound?: Project["world"]["sound"]): Project => ({ id: "prj", ownerId: "local", name: "Film", aspectRatio: "9:16", world: { ...(sound ? { sound } : {}) } as Project["world"], createdAt: "", updatedAt: "" } as unknown as Project);
const shot = (over: Partial<Shot> & { speaks?: boolean; talks?: boolean } = {}): Shot => ({ id: `shot_${Math.random()}`, projectId: "prj", index: 0, prompt: "Maya talks", durationSec: 4, latestGenerationId: null, ...over, spec: { ...(over.talks === false ? {} : { sound: { dialogue: [{ who: "Maya", line: "Hi." }] } }), ...(typeof over.speaks === "boolean" ? { route: { model: "fake:video", speaks: over.speaks } } : {}) } } as unknown as Shot);
const route = (p: Project) => effectiveTalking(p.world.sound ?? { talking: "model", music: null, narratorVoiceId: "" });

describe("one speech route for the whole film", () => {
  it("a new film takes its video model's own sound when the model speaks, else a voice track", () => {
    expect(route(withFilmSpeech(project(), [shot({ speaks: true })], settings))).toBe("native");
    expect(route(withFilmSpeech(project(), [shot({ speaks: false })], settings))).toBe("voice");
    // The talking shot's own model answers, not a silent shot's.
    expect(route(withFilmSpeech(project(), [shot({ talks: false, speaks: false }), shot({ speaks: true })], settings))).toBe("native");
  });
  it("is decided once: a film with a clip keeps its route when the model changes, so routes never mix", () => {
    const own = withFilmSpeech(project(), [shot({ speaks: true })], settings);
    const made = [shot({ speaks: false, latestGenerationId: "gen_1" }), shot({ speaks: false })];
    expect(withFilmSpeech(own, made, settings)).toBe(own);
    expect(route(withFilmSpeech(own, made, settings))).toBe("native");
    const track = withFilmSpeech(project(), [shot({ speaks: false })], settings);
    expect(route(withFilmSpeech(track, [shot({ speaks: true, latestGenerationId: "gen_1" })], settings))).toBe("voice");
  });
  it("before any clip is made the film follows the model as it is now", () => {
    const own = withFilmSpeech(project(), [shot({ speaks: true })], settings);
    expect(route(withFilmSpeech(own, [shot({ speaks: false })], settings))).toBe("voice");
  });
  it("a film saved while the route was a choice keeps it, whatever the model does", () => {
    for (const talking of ["voice", "native"] as const) {
      const fixed = project({ talking, music: null, narratorVoiceId: "" });
      for (const speaks of [true, false]) expect(withFilmSpeech(fixed, [shot({ speaks, latestGenerationId: "gen" })], settings)).toBe(fixed);
      expect(projectSound(fixed.world).talking).toBe(talking);
    }
  });
  it("every reader gets one answer for the film, never one per shot", () => {
    const mixed = [shot({ speaks: true, latestGenerationId: "gen_1" }), shot({ speaks: false }), shot({ speaks: true })];
    const film = withFilmSpeech(project(), mixed, settings);
    expect(projectSound(film.world).talking).toBe("native");
    expect(withFilmSpeech(film, [...mixed].reverse(), settings)).toBe(film);
  });
});

describe("whether a model speaks comes from its schema, then its family", () => {
  it("the families that make sound say so, and a read schema always wins", async () => {
    const { modelSpeech, playbookFor } = await import("@riff/core");
    for (const id of ["kwaivgi/kling-v4.0", "fal-ai/kling-video/o3/standard/reference-to-video", "bytedance/seedance-2.0", "alibaba/wan-3.0", "google/veo-3.1"]) expect(playbookFor(id).speech, id).toBe("native");
    // No schema read yet: the family answers. A schema read: it answers, whatever the family.
    expect(modelSpeech(undefined, "fal-ai/kling-video/o3/standard/reference-to-video")).toBe("native");
    expect(modelSpeech({ speaks: false }, "fal-ai/kling-video/o3/standard/reference-to-video")).toBe("voice-track");
    expect(modelSpeech({ speaks: true }, "minimax/video-01")).toBe("native");
    expect(modelSpeech(undefined, "minimax/video-01")).toBe("voice-track");
  });
});
