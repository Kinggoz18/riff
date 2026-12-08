import { describe, expect, it } from "vitest";
import { FAL_SCHEMA_SNAPSHOT } from "../provider/fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../provider/replicate/snapshot.js";
import { uniquePresetPins } from "../provider/presets.js";
import { capabilitiesFromSchema, collectEnum, inputProps, requiredInputFields, roleMatches, withoutNull, type OpenApiSchema } from "../provider/schema.js";
import type { Json } from "../json.js";
import { assertEditPayload, buildEditInput, type EditOp } from "./edit.js";
import { voiceChoices } from "./speech.js";
import { parseFalResult } from "../provider/fal/parse.js";
import { outputUrls } from "../provider/models.js";

/**
 * The Editor's sound edits as each pinned model would receive them: the request built from the model's own pinned schema, for
 * every provider and tier. A request only names fields the schema lists, fills every field it requires, keeps listed choices
 * and limits, and asks for one sample.
 */
const OPS: Record<string, EditOp> = { lipSync: "lipsync", speech: "speech", sfx: "sfx", music: "music" };
const SNAPSHOTS: Record<string, Record<string, OpenApiSchema>> = { replicate: REPLICATE_SCHEMA_SNAPSHOT, fal: FAL_SCHEMA_SNAPSHOT };
const pins = uniquePresetPins().filter((pin) => pin.role in OPS);
const pinned = pins.filter((pin) => SNAPSHOTS[pin.provider]?.[pin.id]);

const urls: Record<EditOp, { video?: string; audio?: string }> = {
  lipsync: { video: "https://files.example/clip.mp4", audio: "https://files.example/voice.wav" },
  sfx: { video: "https://files.example/clip.mp4" },
  speech: {}, music: {}, fix: {}, extend: {}, bridge: {}, reframe: {}, upscale: {},
};

function payloadFor(op: EditOp, schema: OpenApiSchema, id: string) {
  const base = { op, durationSec: 6.4, consent: true };
  if (op === "speech") return assertEditPayload({ ...base, text: "We leave at dawn... then we run.", voiceId: voiceChoices(schema, id).voices[0]?.id, delivery: "quiet and slow", before: "Pack light." });
  if (op === "lipsync") return assertEditPayload({ ...base, assetId: "ast_clip", secondAssetId: "ast_voice" });
  if (op === "music") return assertEditPayload({ ...base, prompt: "a warm acoustic guitar bed" });
  return assertEditPayload({ ...base, assetId: "ast_clip", prompt: "footsteps on gravel" });
}

/** Every way a value can break the field it is sent in: a listed choice it is not, a limit it is outside, a fraction for a whole number. */
function faults(name: string, prop: ReturnType<typeof inputProps>[string] | undefined, value: Json): string[] {
  const field = withoutNull(prop);
  if (!field) return [`${name} is not in the schema`];
  const out: string[] = [];
  const listed = collectEnum(field);
  if (listed.length && !listed.includes(value)) out.push(`${name}=${JSON.stringify(value)} is not one of its choices`);
  if (typeof value === "number") {
    const { minimum, maximum, type } = field as { minimum?: number; maximum?: number; type?: string };
    if (typeof minimum === "number" && value < minimum) out.push(`${name}=${value} is under ${minimum}`);
    if (typeof maximum === "number" && value > maximum) out.push(`${name}=${value} is over ${maximum}`);
    if (type === "integer" && !Number.isInteger(value)) out.push(`${name}=${value} is not a whole number`);
  }
  if (typeof value === "string" && typeof (field as { maxLength?: number }).maxLength === "number" && value.length > (field as { maxLength: number }).maxLength) out.push(`${name} is too long`);
  return out;
}

describe("the Editor's sound edits on every pinned model", () => {
  it("covers each provider's lip sync, voiceover, sound effects and music pins", () => {
    for (const role of Object.keys(OPS)) for (const provider of ["replicate", "fal"]) expect(pinned.some((pin) => pin.role === role && pin.provider === provider), `${provider} ${role}`).toBe(true);
    // Replicate's ElevenLabs Music publishes no schema on its page, so Riff reads it live; every other pin is recorded.
    expect(pins.filter((pin) => !SNAPSHOTS[pin.provider]?.[pin.id]).map((pin) => `${pin.provider} ${pin.id}`)).toEqual(["replicate elevenlabs/music"]);
  });

  it.each(pinned.map((pin) => [`${pin.provider} ${pin.role} ${pin.id}`, pin] as const))("%s: its role check passes and its request fits its schema", (_name, pin) => {
    const schema = SNAPSHOTS[pin.provider]![pin.id]!;
    const op = OPS[pin.role]!;
    expect(roleMatches(pin.role, capabilitiesFromSchema(schema))).toBe(true);
    const props = inputProps(schema);
    const input = buildEditInput(schema, payloadFor(op, schema, pin.id), urls[op]) as Record<string, Json>;
    for (const field of requiredInputFields(schema)) expect(input, `${field} is required`).toHaveProperty(field);
    expect(Object.entries(input).flatMap(([name, value]) => faults(name, props[name], value))).toEqual([]);
    const count = Object.keys(props).find((name) => /^(?:num_samples|num_outputs|samples)$/.test(name));
    if (count && op === "sfx") expect(input[count]).toBe(1);
    if (op === "lipsync") expect(Object.values(input)).toContain("silence");
    if (op === "music") {
      const length = Object.keys(input).find((name) => /seconds|duration|length/i.test(name));
      expect(length, "the bed is asked for at the cut's length").toBeDefined();
      expect(input[length!]).toBe(/_ms$/.test(length!) ? 6400 : 7);
    }
    if (op === "speech") expect(Object.keys(input).some((name) => /voice/.test(name))).toBe(true);
  });
});

describe("voices on offer", () => {
  it("MiniMax offers its published system voices, each spelled as its list spells it", () => {
    const { voices, typed, defaultVoice } = voiceChoices(REPLICATE_SCHEMA_SNAPSHOT["minimax/speech-02-turbo"], "minimax/speech-02-turbo");
    // Each id appears verbatim in the voice list of the model's README on its public page.
    expect(voices.map((voice) => voice.id).sort()).toEqual([
      "English_CalmWoman", "English_CaptivatingStoryteller", "English_ConfidentWoman", "English_DecentYoungMan", "English_Deep-VoicedGentleman", "English_FriendlyPerson",
      "English_Graceful_Lady", "English_Jovialman", "English_Kind-heartedGirl", "English_ManWithDeepVoice", "English_PatientMan", "English_PlayfulGirl",
      "English_ReservedYoungMan", "English_Steadymentor", "English_Trustworth_Man", "English_Wiselady",
    ]);
    expect(typed).toBe(true);
    expect(defaultVoice).toBe("English_Wiselady");
  });

  it("ElevenLabs on fal offers the voices its schema names, with its default", () => {
    const { voices, defaultVoice } = voiceChoices(FAL_SCHEMA_SNAPSHOT["fal-ai/elevenlabs/tts/turbo-v2.5"], "fal-ai/elevenlabs/tts/turbo-v2.5");
    expect(voices).toHaveLength(21);
    expect(voices.map((voice) => voice.id)).toEqual(expect.arrayContaining(["Aria", "Roger", "Rachel"]));
    expect(defaultVoice).toBe("Rachel");
  });

  it("a name a description gives in brackets loses the closing bracket", () => {
    const schema: OpenApiSchema = { components: { schemas: { Input: { properties: { text: { type: "string" }, voice_id: { type: "string", description: "Pick a voice (e.g. Alpha_One, Beta-Two)." } } } } } };
    expect(voiceChoices(schema, "some/tts").voices.map((voice) => voice.id)).toEqual(["Alpha_One", "Beta-Two"]);
  });
});

describe("what the fal models send back", () => {
  // Each body has the shape the model's own fal schema gives its result, with the file links its examples use.
  const cases: Array<[string, unknown, string]> = [
    ["fal-ai/sync-lipsync/v2", { video: { url: "https://v3.fal.media/files/kangaroo/output.mp4" } }, "https://v3.fal.media/files/kangaroo/output.mp4"],
    ["fal-ai/elevenlabs/tts/turbo-v2.5", { audio: { url: "https://v3.fal.media/files/zebra/output.mp3" }, timestamps: null }, "https://v3.fal.media/files/zebra/output.mp3"],
    ["mirelo-ai/sfx2.0/video-to-audio", { model: "sfx-2.0", audio: [{ url: "https://di3otfzjg1gxa.cloudfront.net/chase_output_1.wav", content_type: "audio/wav" }], speech: null }, "https://di3otfzjg1gxa.cloudfront.net/chase_output_1.wav"],
    ["fal-ai/stable-audio-25/text-to-audio", { audio: { url: "https://v3.fal.media/files/zebra/tmpabwhgi6n.wav" }, seed: 42 }, "https://v3.fal.media/files/zebra/tmpabwhgi6n.wav"],
    ["fal-ai/elevenlabs/music", { audio: { url: "https://storage.googleapis.com/falserverless/example_outputs/elevenlabs/music_generated.mp3", content_type: "audio/mpeg" } }, "https://storage.googleapis.com/falserverless/example_outputs/elevenlabs/music_generated.mp3"],
  ];
  it.each(cases)("%s: Riff reads the one file it made", (_id, body, url) => {
    expect(outputUrls(parseFalResult(body, "req_1").output)).toEqual([url]);
  });

  it("the fal results above are the shapes the pinned schemas give", () => {
    const output = (id: string) => JSON.stringify(FAL_SCHEMA_SNAPSHOT[id]);
    expect(output("fal-ai/sync-lipsync/v2")).toContain("LipSyncV2Output");
    expect(output("mirelo-ai/sfx2.0/video-to-audio")).toContain("VideoToAudioOutput");
    expect(output("fal-ai/elevenlabs/tts/turbo-v2.5")).toContain("TTSOutput");
    expect(output("fal-ai/stable-audio-25/text-to-audio")).toContain("TextToAudioOutput");
    expect(output("fal-ai/elevenlabs/music")).toContain("MusicOutput");
  });
});
