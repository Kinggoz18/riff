import { describe, expect, it } from "vitest";
import { assertEditPayload, buildEditInput } from "./edit.js";
import { MUSIC_PLAYBOOKS, musicBrief, musicControls, musicFit, musicInput, musicMaxSeconds, musicPlaybook } from "./music.js";
import { falListedRates } from "../provider/listed-prices.js";
import { estimateVideoCall } from "../provider/rates.js";
import { providerPresets } from "../provider/presets.js";
import { capabilitiesFromSchema, rolesFor, type OpenApiSchema } from "../provider/schema.js";
import { listedRateFromRaw } from "../usage/estimate.js";

const schema = (properties: Record<string, unknown>, required: string[] = []): OpenApiSchema => ({ components: { schemas: { Input: { type: "object", properties, required }, Output: { type: "string", format: "uri" } } } }) as never;

/** The two music models' inputs as their public pages list them (read 12 November 2026). */
const FLAT = schema({ prompt: { type: "string" }, seconds_total: { type: "integer", default: 190 }, num_inference_steps: { type: "integer", default: 8 }, guidance_scale: { type: "number", default: 1 }, sync_mode: { type: "boolean" }, seed: { type: "integer" }, enable_safety_checker: { type: "boolean", default: true } }, ["prompt"]);
const PLANNED = schema({ prompt: { type: "string" }, enable_safety_checker: { type: "boolean", default: true }, composition_plan: { type: "object" }, music_length_ms: { type: "integer", minimum: 3000, maximum: 600000 }, force_instrumental: { type: "boolean" }, respect_sections_durations: { type: "boolean", default: true }, output_format: { type: "string", enum: ["mp3_44100_128", "pcm_44100"], default: "mp3_44100_128" } });
const BARE = schema({ prompt: { type: "string" } });

describe("a music bed is asked for in the model's own fields", () => {
  it("reads the words, the length and its unit, and the instrumental switch from each schema", () => {
    expect(musicControls(FLAT)).toEqual({ words: "prompt", length: { field: "seconds_total", unit: "s", min: null, max: null, integer: true }, instrumental: null });
    expect(musicControls(PLANNED)).toEqual({ words: "prompt", length: { field: "music_length_ms", unit: "ms", min: 3000, max: 600000, integer: true }, instrumental: "force_instrumental" });
    expect(musicControls(BARE)).toEqual({ words: "prompt", length: null, instrumental: null });
    expect(musicMaxSeconds(PLANNED)).toBe(600);
    expect(musicMaxSeconds(FLAT)).toBeNull();
  });
  it("sends the cut's length inside the model's limits, in its unit, and no vocals where it has the switch", () => {
    expect(musicInput(FLAT, { prompt: "Warm lo-fi bed", seconds: 31.4 })).toEqual({ prompt: "Warm lo-fi bed", seconds_total: 32 });
    expect(musicInput(PLANNED, { prompt: "Warm lo-fi bed", seconds: 31.4 })).toEqual({ prompt: "Warm lo-fi bed", music_length_ms: 31400, force_instrumental: true });
    expect(musicInput(PLANNED, { prompt: "x", seconds: 1 })).toMatchObject({ music_length_ms: 3000 });
    expect(musicInput(PLANNED, { prompt: "x", seconds: 900 })).toMatchObject({ music_length_ms: 600000 });
    // A model that lists no length is sent none, and makes its own.
    expect(musicInput(BARE, { prompt: "x", seconds: 30 })).toEqual({ prompt: "x" });
    // Never a step count, a seed or a plan.
    expect(Object.keys(musicInput(FLAT, { prompt: "x", seconds: 30 }))).toEqual(["prompt", "seconds_total"]);
  });
  it("the music step of an edit job builds that request", () => {
    const payload = assertEditPayload({ op: "music", prompt: "Warm lo-fi bed", durationSec: 26, provider: "fal", modelId: "m" });
    expect(buildEditInput(PLANNED, payload, {})).toEqual({ prompt: "Warm lo-fi bed", music_length_ms: 26000, force_instrumental: true });
    expect(() => assertEditPayload({ op: "music", prompt: "", provider: "fal", modelId: "m" })).toThrow("Say what the music should be.");
  });
  it("the words ask for a bed under a voice, from the format, genre and mood, and name no artist", () => {
    const brief = musicBrief({ format: "UGC ad", genre: "comedy", mood: "energetic" });
    expect(brief).toBe("Instrumental background music for a ugc ad, energetic, comedy. A steady bed that sits under a speaking voice: no vocals, no sudden hits, an even level from start to end.");
    expect(musicBrief({})).toMatch(/for a short film\./);
    expect(musicBrief({ own: "  Slow piano, rain.  " })).toBe("Slow piano, rain.");
  });
});

describe("both music models are known by what they do, for choosing between them", () => {
  it("each preset model has its notes: what it makes, whether it sings, its longest piece and how it is billed", () => {
    const presets = providerPresets().filter((row) => row.role === "music");
    expect([...new Set(presets.map((row) => row.id))].sort()).toEqual(["elevenlabs/music", "fal-ai/elevenlabs/music", "fal-ai/stable-audio-25/text-to-audio", "stability-ai/stable-audio-2.5"]);
    for (const row of presets) {
      const book = musicPlaybook(row.id);
      expect(book, row.id).not.toBeNull();
      expect(book!.makes.length).toBeGreaterThan(10);
      expect(book!.billed).toMatch(/read 12 November 2026/);
      expect(book!.notes.length).toBeGreaterThan(1);
    }
    expect(MUSIC_PLAYBOOKS.map((row) => [row.label, row.vocals, row.maxSec])).toEqual([["Stable Audio 2.5", "never", 190], ["ElevenLabs Music", "switch", 600]]);
    expect(musicPlaybook("someone/unknown-music")).toBeNull();
  });
  it("says whether a model suits a bed: one that sings needs its switch, and a cut past its longest piece repeats", () => {
    expect(musicFit("fal-ai/stable-audio-25/text-to-audio", FLAT, 60)).toEqual({ ok: true, reason: null, loops: false });
    expect(musicFit("fal-ai/stable-audio-25/text-to-audio", FLAT, 240)).toEqual({ ok: true, reason: null, loops: true });
    expect(musicFit("fal-ai/elevenlabs/music", PLANNED, 60)).toEqual({ ok: true, reason: null, loops: false });
    expect(musicFit("fal-ai/elevenlabs/music", PLANNED, 700).loops).toBe(true);
    // The same family on a schema with no instrumental switch would sing over the voice.
    expect(musicFit("elevenlabs/music", BARE, 60)).toEqual({ ok: false, reason: "it sings, and has no switch to stop it", loops: false });
    // A model nobody has notes on is judged by its schema alone.
    expect(musicFit("someone/unknown-music", BARE, 60).ok).toBe(true);
  });
  it("a music model is told from a speech model by what its schema takes", () => {
    expect(rolesFor(capabilitiesFromSchema(FLAT, "x"))).toEqual(["music"]);
    expect(rolesFor(capabilitiesFromSchema(PLANNED, "x"))).toEqual(["music"]);
    const speech = schema({ text: { type: "string" }, voice_id: { type: "string" } }, ["text"]);
    expect(rolesFor(capabilitiesFromSchema(speech, "y"))).not.toContain("music");
  });
  it("each is priced the way it is billed: flat for a piece, or by the whole minute", () => {
    expect(listedRateFromRaw("fal-ai/stable-audio-25/text-to-audio", falListedRates("fal-ai/stable-audio-25/text-to-audio"))).toMatchObject({ unit: "run", microUsd: 200_000 });
    const minute = (seconds: number) => estimateVideoCall({ rates: falListedRates("fal-ai/elevenlabs/music") }, { durationSec: seconds, resolution: "model default", generateAudio: false, mode: "text", referenceImages: 0 });
    expect(minute(26)).toBe(600_000);
    expect(minute(60)).toBe(600_000);
    expect(minute(61)).toBe(1_200_000);
    // The other provider shows no price for either: their lines read "not listed".
    expect(falListedRates("stability-ai/stable-audio-2.5")).toEqual({});
  });
});
