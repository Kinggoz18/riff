import { describe, expect, it } from "vitest";
import type { OpenApiSchema } from "../provider/schema.js";
import { applyVoices, describedSeconds, madeVoiceId, voiceMakerOf, voiceTakeOf, type ReadyVoice } from "./send.js";

const schema = (props: Record<string, unknown>, extra: Record<string, unknown> = {}): OpenApiSchema => ({ components: { schemas: { Input: { type: "object", properties: props }, ...extra } } } as OpenApiSchema);

/** As the schemas on record list them: no model is told apart by its name. */
const BINDS_A_VOICE = schema({
  prompt: { type: "string" },
  generate_audio: { type: "boolean", default: false },
  elements: { anyOf: [{ type: "array", items: { $ref: "#/components/schemas/Element" } }, { type: "null" }], description: "Elements (characters/objects) to include." },
}, { Element: { type: "object", properties: {
  frontal_image_url: { anyOf: [{ type: "string" }, { type: "null" }] },
  reference_image_urls: { anyOf: [{ type: "array", items: { type: "string" } }, { type: "null" }] },
  voice_id: { anyOf: [{ type: "string" }, { type: "null" }], description: "The voice ID for this element. The voice will be binded to the element and references to this element will use the binded voice. Get voice IDs from the following endpoint: https://fal.ai/models/fal-ai/kling-video/create-voice" },
} } });
const TAKES_SAMPLES = schema({ prompt: { type: "string" }, generate_audio: { type: "boolean" }, reference_audio_urls: { type: "array", maxItems: 5, items: { type: "string" }, description: "Up to 5 reference audio URLs totaling at most 15 seconds." } });
const TAKES_SAMPLES_TOO = schema({ prompt: { type: "string" }, reference_audios: { type: "array", items: { type: "string", format: "uri" }, description: "Reference audio files (up to 3, total duration max 15s) for audio-driven generation and lip-sync." } });
const TAKES_NO_VOICE = schema({ prompt: { type: "string" }, generate_audio: { type: "boolean" } });
const MAKES_A_VOICE = schema({ voice_url: { type: "string", description: "URL of the voice audio file. Supports .mp3/.wav audio or .mp4/.mov video. Duration must be 5-30 seconds with clean, single-voice audio." }, enable_safety_checker: { type: "boolean" } });

const maya: ReadyVoice = { who: "Maya", key: "ref_maya", assetId: "ast_voice", durationMs: 9000, words: "a warm, low woman's voice", url: "https://files/voice-maya.wav", voiceId: "829877809978941442" };
const line = (who: string, words: string) => `${who} holds the bottle. ${who} (${words}) says, quietly: "It remembers."`;

describe("what a video model takes for a voice is read from its schema", () => {
  it("tells a bound voice, reference sounds and no voice apart", () => {
    expect(voiceTakeOf(BINDS_A_VOICE)).toEqual({ kind: "bound", field: "elements", idField: "voice_id", maker: "fal-ai/kling-video/create-voice" });
    expect(voiceTakeOf(TAKES_SAMPLES)).toEqual({ kind: "sample", field: "reference_audio_urls", maxItems: 5, maxTotalMs: 15_000 });
    expect(voiceTakeOf(TAKES_SAMPLES_TOO)).toEqual({ kind: "sample", field: "reference_audios", maxItems: 3, maxTotalMs: 15_000 });
    expect(voiceTakeOf(TAKES_NO_VOICE)).toEqual({ kind: "words" });
    // A switch for the model's own sound is not a place for a voice.
    expect(voiceTakeOf(schema({ prompt: { type: "string" }, audio: { type: "boolean" }, generate_audio: { type: "boolean" } }))).toEqual({ kind: "words" });
    expect(voiceTakeOf(null)).toEqual({ kind: "words" });
  });
  it("reads what a voice-making endpoint asks for and what it answers", () => {
    expect(voiceMakerOf(MAKES_A_VOICE)).toEqual({ field: "voice_url", minMs: 5000, maxMs: 30_000 });
    expect(voiceMakerOf(TAKES_NO_VOICE)).toBeNull();
    expect(madeVoiceId({ voice_id: "829877809978941442" })).toBe("829877809978941442");
    expect(madeVoiceId({ video: { url: "x" } })).toBeNull();
    expect(describedSeconds("Up to 5 reference audio URLs totaling at most 15 seconds.")).toEqual({ min: null, max: 15 });
    expect(describedSeconds("Duration must be 5-30 seconds")).toEqual({ min: 5, max: 30 });
    expect(describedSeconds("A sound.")).toEqual({ min: null, max: null });
  });
  it("a model that takes reference sounds gets the sample, and the line loses its described voice", () => {
    const input = { prompt: line("Maya", maya.words) };
    expect(applyVoices(input, voiceTakeOf(TAKES_SAMPLES), [maya])).toEqual([{ who: "Maya", key: "ref_maya", how: "sample" }]);
    expect(input).toEqual({ prompt: 'Maya holds the bottle. Maya says, quietly: "It remembers."', reference_audio_urls: ["https://files/voice-maya.wav"] });
  });
  it("a model that binds a voice gets it on the speaker's own element, found by their Library person", () => {
    const input = { prompt: line("Maya", maya.words), elements: [{ frontal_image_url: "tomi.png" }, { frontal_image_url: "maya.png" }] };
    expect(applyVoices(input, voiceTakeOf(BINDS_A_VOICE), [maya], ["reference:ref_tomi", "reference:ref_maya"])).toEqual([{ who: "Maya", key: "ref_maya", how: "bound" }]);
    expect(input.elements).toEqual([{ frontal_image_url: "tomi.png" }, { frontal_image_url: "maya.png", voice_id: "829877809978941442" }]);
    expect(input.prompt).not.toContain("woman's voice");
  });
  it("a model that takes no voice keeps the fixed words on the line, word for word", () => {
    const input = { prompt: line("Maya", maya.words) };
    expect(applyVoices(input, voiceTakeOf(TAKES_NO_VOICE), [maya])).toEqual([{ who: "Maya", key: "ref_maya", how: "words" }]);
    expect(input.prompt).toBe(line("Maya", maya.words));
  });
  it("a voice that cannot go as a sound falls back to the words: no sample yet, no element, or over the model's limit", () => {
    const none = { prompt: line("Maya", maya.words) };
    expect(applyVoices(none, voiceTakeOf(TAKES_SAMPLES), [{ ...maya, url: undefined }])[0]!.how).toBe("words");
    expect(none.prompt).toContain("woman's voice");
    const noElement = { prompt: line("Maya", maya.words), elements: [{ frontal_image_url: "tomi.png" }] };
    expect(applyVoices(noElement, voiceTakeOf(BINDS_A_VOICE), [maya], ["reference:ref_tomi"])[0]!.how).toBe("words");
    expect(noElement.elements).toEqual([{ frontal_image_url: "tomi.png" }]);
    // Two speakers, 9 s each, on a model that takes 15 s in all: the first goes as a sample, the second keeps its words.
    const two = { prompt: `${line("Maya", "a warm voice")} ${line("Tomi", "a deep voice")}` };
    const sent = applyVoices(two, voiceTakeOf(TAKES_SAMPLES), [maya, { ...maya, who: "Tomi", key: "ref_tomi", url: "https://files/voice-tomi.wav" }]);
    expect(sent.map((row) => row.how)).toEqual(["sample", "words"]);
    expect(two.prompt).toContain("Tomi (a deep voice) says");
    expect(two.prompt).not.toContain("Maya (a warm voice) says");
  });
});
