import { describe, expect, it } from "vitest";
import { assertEditPayload, buildEditInput, wordsField } from "./edit.js";
import { assignVoices, deliveryInput, lineStartMs, LINE_BREATH_MS, LINE_GAP_MS, speakableParts, speechControls, voiceChoices, voicedMs, voicedSeconds, withPauseMarks } from "./speech.js";
import { modelSpeech } from "../harness/profiles/index.js";
import { speechSeconds } from "../planner/templates.js";
import type { OpenApiSchema } from "../provider/schema.js";

const schema = (properties: Record<string, unknown>): OpenApiSchema => ({ components: { schemas: { Input: { type: "object", properties } } } }) as never;

/** Three speech models as their schemas describe them: one with an emotion list, numbers and a pause mark; one that takes an instruction; one with the words alone. */
const LISTED = schema({
  text: { type: "string", description: "Text to speak. Use <#x#> between words for a pause of x seconds, such as <#0.5#>." },
  voice_id: { type: "string", default: "Calm_Narrator", description: "A system voice id, such as `Calm_Narrator` or `Bright_Girl`." },
  emotion: { type: "string", enum: ["auto", "happy", "sad", "angry", "fearful", "disgusted", "surprised", "calm", "neutral"], default: "auto" },
  speed: { type: "number", minimum: 0.5, maximum: 2, default: 1 },
  pitch: { type: "integer", minimum: -12, maximum: 12, default: 0 },
  volume: { type: "number", minimum: 0, maximum: 10, default: 1 },
});
const INSTRUCTED = schema({ input: { type: "string" }, voice: { type: "string", enum: ["alloy", "ember", "sage"] }, instructions: { type: "string", description: "How to speak." }, previous_text: { type: "string" } });
const BARE = schema({ text: { type: "string" } });

const speech = (over: Record<string, unknown> = {}) => assertEditPayload({ op: "speech", text: "It is still cold... at four pm.", voiceId: "Bright_Girl", consent: true, provider: "fake", modelId: "m", ...over });

describe("a speech model is sent its own fields", () => {
  it("reads what each schema lists, by name and by what the field says it is for", () => {
    const listed = speechControls(LISTED);
    expect(listed.text).toBe("text");
    expect(listed.voice).toBe("voice_id");
    expect(listed.emotion?.field).toBe("emotion");
    expect(listed.speed).toMatchObject({ field: "speed", min: 0.5, max: 2, default: 1 });
    expect(listed.pitch).toMatchObject({ field: "pitch", integer: true });
    expect(listed.pause?.(0.5)).toBe("<#0.5#>");
    expect(listed.voicesFixed).toBe(false);
    expect(listed.voices).toEqual(["Calm_Narrator", "Bright_Girl"]);
    expect(listed.defaultVoice).toBe("Calm_Narrator");
    const instructed = speechControls(INSTRUCTED);
    expect(instructed).toMatchObject({ text: "input", voice: "voice", instruction: "instructions", previous: "previous_text", emotion: null, speed: null, pause: null, voicesFixed: true });
    expect(instructed.voices).toEqual(["alloy", "ember", "sage"]);
    expect(speechControls(BARE)).toMatchObject({ text: "text", voice: null, emotion: null, speed: null, pitch: null, instruction: null, pause: null, voices: [] });
  });
  it("a delivery becomes an emotion from the model's own list, a speed inside its own range, and its own pause mark", () => {
    const sent = buildEditInput(LISTED, speech({ delivery: "amused and quick, barely pausing" }), {}) as Record<string, unknown>;
    expect(sent).toEqual({ text: "It is still cold...<#0.4#> at four pm.", voice_id: "Bright_Girl", emotion: "happy", speed: 1.25 });
    const slow = buildEditInput(LISTED, speech({ delivery: "hushed and unhurried", text: "Wait." }), {}) as Record<string, unknown>;
    expect(slow).toMatchObject({ text: "Wait.", emotion: "calm", speed: 0.88 });
    // A delivery that names nothing the model lists sends nothing extra, and so does a line with no delivery.
    expect(buildEditInput(LISTED, speech({ delivery: "the way she always does", text: "Wait." }), {})).toEqual({ text: "Wait.", voice_id: "Bright_Girl" });
    expect(buildEditInput(LISTED, speech({ text: "Wait." }), {})).toEqual({ text: "Wait.", voice_id: "Bright_Girl" });
  });
  it("a model that takes an instruction gets how they sound and how the line is said, and the line before", () => {
    const sent = buildEditInput(INSTRUCTED, speech({ voiceId: "ember", delivery: "amused, quick", voiceNote: "Low and a little hoarse.", before: "Okay so I filled it at nine.", text: "Still cold." }), {});
    expect(sent).toEqual({ input: "Still cold.", voice: "ember", instructions: "Low and a little hoarse. amused, quick.", previous_text: "Okay so I filled it at nine." });
  });
  it("a model that lists none gets the words as written", () => {
    expect(buildEditInput(BARE, speech({ delivery: "amused, quick", voiceNote: "low" }), {})).toEqual({ text: "It is still cold... at four pm." });
  });
  it("never changes a word: only the model's own mark is added where the line already pauses", () => {
    const strip = (text: string) => text.replace(/<#[\d.]+#>/g, "");
    for (const line of ["Wait... what?", "I mean — it works.", "No pause here.", "One - two - three.", "Ends on a pause..."]) expect(strip(withPauseMarks(line, speechControls(LISTED).pause))).toBe(line);
    expect(withPauseMarks("Ends on a pause...", speechControls(LISTED).pause)).toBe("Ends on a pause...");
    expect(withPauseMarks("Wait... what?", null)).toBe("Wait... what?");
    expect(deliveryInput(speechControls(LISTED), {})).toEqual({});
  });
});

describe("a voice for every speaker, never the same twice", () => {
  it("offers the schema's own list first, then the family's named set, then nothing to pick from", () => {
    const fixed = voiceChoices(INSTRUCTED, "any/model");
    expect(fixed).toMatchObject({ typed: false, takesVoice: true });
    expect(fixed.voices.map((row) => row.id)).toEqual(["alloy", "ember", "sage"]);
    const named = voiceChoices(schema({ text: { type: "string" }, voice_id: { type: "string" } }), "minimax/speech-02-turbo");
    expect(named.typed).toBe(true);
    expect(named.voices.length).toBeGreaterThan(8);
    expect(new Set(named.voices.map((row) => row.id)).size).toBe(named.voices.length);
    const open = voiceChoices(schema({ text: { type: "string" }, voice_id: { type: "string" } }), "someone/new-speech");
    expect(open).toMatchObject({ voices: [], typed: true, takesVoice: true });
    expect(voiceChoices(BARE, "someone/new-speech")).toMatchObject({ voices: [], typed: false, takesVoice: false });
  });
  it("reads MiniMax's two example voices as examples: whole names, and the family's set first", () => {
    // MiniMax Speech 02 Turbo on Replicate names its voices only in its description, in brackets.
    const minimax = schema({ text: { type: "string" }, voice_id: { type: "string", default: "English_Wiselady", description: "Voice to synthesize. Pick any MiniMax system voice (e.g. English_Wiselady, English_Deep-VoicedGentleman) or a voice_id returned by https://replicate.com/minimax/voice-cloning. See the full list of voices in the README." } });
    expect(speechControls(minimax).voices).toContain("English_Deep-VoicedGentleman");
    expect(speechControls(minimax).voices.some((id) => id.endsWith(")"))).toBe(false);
    const offered = voiceChoices(minimax, "minimax/speech-02-turbo").voices.map((row) => row.id);
    expect(offered.length).toBeGreaterThan(8);
    expect(offered).toContain("English_CaptivatingStoryteller");
    expect(offered).toContain("English_Deep-VoicedGentleman");
    expect(new Set(offered).size).toBe(offered.length);
  });
  it("gives each speaker the voice that suits them, and no two the same", () => {
    const { voices } = voiceChoices(schema({ text: { type: "string" }, voice_id: { type: "string" } }), "minimax/speech-02-turbo");
    const speakers = [
      { key: "a", about: "Maya a young woman in a yellow raincoat, quick and bright" },
      { key: "b", about: "Dan a man in his forties with a beard, deep voice" },
      { key: "c", about: "Priya an older woman with grey hair, measured" },
      { key: "n", about: "narrator storyteller", narrator: true },
    ];
    const { voiceOf, shared, unset } = assignVoices(speakers, voices);
    expect(new Set(voiceOf.values()).size).toBe(4);
    expect(shared).toEqual([]);
    expect(unset).toEqual([]);
    const traits = (key: string) => voices.find((row) => row.id === voiceOf.get(key))!.traits;
    expect(traits("a")).toMatch(/woman/);
    expect(traits("b")).toMatch(/\bman\b/);
    expect(traits("c")).toMatch(/woman/);
    expect(traits("n")).toMatch(/narrator/);
    // The same speakers get the same voices every time.
    expect([...assignVoices(speakers, voices).voiceOf]).toEqual([...voiceOf]);
  });
  it("keeps a voice someone already has, says who shares when there are too few, and who has none when there are none", () => {
    const two = [{ id: "one", traits: "woman" }, { id: "two", traits: "man" }];
    const kept = assignVoices([{ key: "a", about: "a woman", voiceId: "mine" }, { key: "b", about: "a woman" }], two);
    expect(kept.voiceOf.get("a")).toBe("mine");
    expect(kept.voiceOf.get("b")).toBe("one");
    const crowded = assignVoices([{ key: "a", about: "a man" }, { key: "b", about: "a man" }, { key: "c", about: "a man" }], two);
    expect(crowded.shared).toEqual(["c"]);
    expect(new Set([crowded.voiceOf.get("a"), crowded.voiceOf.get("b")]).size).toBe(2);
    expect(assignVoices([{ key: "a", about: "a man" }], [])).toMatchObject({ unset: ["a"], shared: [] });
  });
});

describe("length follows the voice", () => {
  it("a line starts a breath into its shot when there is room either side, else centred, never before the clip", () => {
    expect(lineStartMs(6000, 3750)).toBe(LINE_BREATH_MS);
    expect(lineStartMs(4000, 3800)).toBe(100);
    expect(lineStartMs(3000, 3400)).toBe(0);
    expect(lineStartMs(0, 1000)).toBe(0);
  });
  it("a shot made after its voice is the speech plus a breath either side, in whole seconds", () => {
    expect(voicedSeconds([3750])).toBe(5);
    expect(voicedSeconds([3420])).toBe(5);
    expect(voicedSeconds([900])).toBe(2);
    expect(voicedSeconds([1500, 1200])).toBe(Math.ceil((2700 + LINE_GAP_MS + 2 * LINE_BREATH_MS) / 1000));
    expect(voicedSeconds([])).toBe(0);
    // Three recorded voices (3.75, 3.80, 3.42 s): the cut keeps each with a breath either side, well under half a second.
    for (const ms of [3750, 3800, 3420]) { expect((voicedMs([ms]) - ms) / 2).toBe(LINE_BREATH_MS); expect(voicedSeconds([ms]) * 1000).toBeGreaterThanOrEqual(voicedMs([ms])); }
  });
});

describe("a line is split only where a thought ends", () => {
  const fits = (max: number) => (text: string) => speechSeconds([{ line: text }]) <= max;
  it("splits at sentence ends first, then at clause ends, and never inside a clause", () => {
    const line = "Okay so I filled this at nine this morning, and it is still cold at four. I am never going back to the old one because it leaked.";
    const parts = speakableParts(line, fits(5));
    expect(parts.join(" ")).toBe(line);
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts.slice(0, -1)) {
      const next = parts[parts.indexOf(part) + 1]!;
      expect(/[.!?,;:—–]$/.test(part) || /^(?:and|but|because|so|which|while|although|then)\b/i.test(next), `${part} | ${next}`).toBe(true);
    }
  });
  it("leaves a line that fits alone, and keeps a clause that is too long whole", () => {
    expect(speakableParts("Still cold.", fits(5))).toEqual(["Still cold."]);
    const clause = "one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen";
    expect(speakableParts(clause, fits(3))).toEqual([clause]);
    expect(speakableParts("", fits(3))).toEqual([]);
    expect(speakableParts("Go.", fits(1))).toEqual(["Go."]);
  });
});

describe("the effects model is sent the sound line, the length and one take", () => {
  const sfx = (over: Record<string, unknown> = {}) => assertEditPayload({ op: "sfx", assetId: "ast_1", prompt: "A kettle clicks off, cups on a counter", durationSec: 3, provider: "fake", modelId: "m", ...over });
  const EFFECTS = schema({ video_url: { type: "string", format: "uri" }, text_prompt: { type: "string", description: "What should be heard." }, duration: { type: "number", default: 10, minimum: 1, maximum: 10 }, num_samples: { type: "integer", default: 2, minimum: 1 }, start_offset: { type: "number", default: 0 } });
  it("finds the words field by the schema, not by one fixed name", () => {
    expect(wordsField(EFFECTS)).toBe("text_prompt");
    expect(wordsField(schema({ video: { type: "string", format: "uri" }, prompt: { type: "string" } }))).toBe("prompt");
    expect(wordsField(schema({ clip: { type: "string", format: "uri" }, cue: { type: "string", description: "A text prompt for the sound." }, negative_prompt: { type: "string" } }))).toBe("cue");
    expect(wordsField(schema({ video: { type: "string", format: "uri" }, negative_prompt: { type: "string" } }))).toBeNull();
  });
  it("sends the shot's length inside the model's limits and asks for one take", () => {
    expect(buildEditInput(EFFECTS, sfx(), { video: "https://files.example/clip.mp4" })).toEqual({ video_url: "https://files.example/clip.mp4", text_prompt: "A kettle clicks off, cups on a counter", duration: 3, num_samples: 1 });
    expect((buildEditInput(EFFECTS, sfx({ durationSec: 14 }), { video: "https://files.example/clip.mp4" }) as Record<string, unknown>).duration).toBe(10);
    // A model that lists neither is sent neither.
    expect(buildEditInput(schema({ video: { type: "string", format: "uri" }, prompt: { type: "string" } }), sfx(), { video: "https://files.example/clip.mp4" })).toEqual({ video: "https://files.example/clip.mp4", prompt: "A kettle clicks off, cups on a counter" });
  });
});

describe("one answer to whether a model speaks", () => {
  it("the routed model's live schema decides; its family's playbook answers only when no schema was read", () => {
    for (const id of ["kwaivgi/kling-v4.0", "bytedance/seedance-2.0", "alibaba/wan-3.0/reference-to-video", "google/veo-3.1", "minimax/h3/reference-to-video", "someone/unknown"]) {
      expect(modelSpeech({ speaks: true }, id)).toBe("native");
      expect(modelSpeech({ speaks: false }, id)).toBe("voice-track");
    }
    for (const id of ["minimax/h3/reference-to-video", "minimax/h3-max/reference-to-video"]) expect(modelSpeech(null, id)).toBe("native");
    // The layout clip is all this one follows: its words only explain it, so nothing can be said in them.
    expect(modelSpeech(null, "minimax/h3-max/3d-to-video")).toBe("voice-track");
    expect(modelSpeech(undefined, "someone/unknown")).toBe("voice-track");
    expect(modelSpeech({}, "google/veo-3.1")).toBe("native");
  });
});

describe("a speech model that can match a sound is given the speaker's saved voice", () => {
  const model = (props: Record<string, unknown>) => ({ components: { schemas: { Input: { type: "object", properties: props } } } }) as never;
  it("finds the field for a sound to match by what the schema lists, and none where there is none", async () => {
    const { speechControls } = await import("./speech.js");
    expect(speechControls(model({ text: { type: "string" }, reference_audio_url: { type: "string" } })).sample).toBe("reference_audio_url");
    expect(speechControls(model({ text: { type: "string" }, speaker_wav: { type: "string", format: "uri" } })).sample).toBe("speaker_wav");
    expect(speechControls(model({ text: { type: "string" }, voice_clone_audio: { type: "string" } })).sample).toBe("voice_clone_audio");
    // A named voice, a speed and the words are not a sound to match.
    expect(speechControls(model({ text: { type: "string" }, voice_id: { type: "string" }, speed: { type: "number" } })).sample).toBeNull();
  });
  it("the sample is sent in place of a named voice; with no such field the person's named voice goes as before", async () => {
    const { buildEditInput } = await import("./edit.js");
    const line = { op: "speech", text: "You need this.", voiceId: "Rachel", voiceSampleAssetId: "ast_voice" } as never;
    expect(buildEditInput(model({ text: { type: "string" }, voice_id: { type: "string" }, reference_audio_url: { type: "string" } }), line, { voiceSample: "https://files/voice-maya.wav" }))
      .toEqual({ text: "You need this.", reference_audio_url: "https://files/voice-maya.wav" });
    expect(buildEditInput(model({ text: { type: "string" }, voice_id: { type: "string" } }), line, { voiceSample: "https://files/voice-maya.wav" })).toEqual({ text: "You need this.", voice_id: "Rachel" });
    // No saved voice yet: the named voice, never the model's stock default.
    expect(buildEditInput(model({ text: { type: "string" }, voice_id: { type: "string" }, reference_audio_url: { type: "string" } }), line, {})).toEqual({ text: "You need this.", voice_id: "Rachel" });
  });
});
