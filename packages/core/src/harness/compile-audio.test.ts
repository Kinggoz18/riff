import { describe, expect, it } from "vitest";
import { compileShot } from "./compile.js";
import { pickVoiceWords } from "./voice-words.js";

describe("compile and sound", () => {
  const talk = { sound: { dialogue: [{ who: "Mara", line: "We leave at dawn." }], sfx: ["rain on a tin roof", "distant thunder"] } };
  it("a model that makes sound gets the spoken line, what else is heard, and no captions", () => {
    const r = compileShot({ userText: "Mara looks up at the sky.", spec: talk, modelId: "google/veo-3.1", features: { negativeField: true, audioField: true }, audioOn: true, room: 1000 });
    expect(r.prompt).toContain(`Mara (${pickVoiceWords({ name: "Mara" })}) says: "We leave at dawn."`);
    expect(r.prompt).toContain("Sound: rain on a tin roof, distant thunder.");
    expect(r.negative).toBe("subtitles, captions");
  });
  it("with the model's sound off, the sound line is not sent", () => {
    const r = compileShot({ userText: "Mara looks up at the sky.", spec: talk, modelId: "google/veo-3.1", features: { negativeField: true, audioField: true }, audioOn: false, room: 1000 });
    expect(r.prompt).not.toContain("Sound:");
  });
  it("a silent model is told who talks, so the lip-synced voice has a speaking face; a narrator is not", () => {
    const r = compileShot({ userText: "Mara looks up at the sky.", spec: talk, modelId: "kwaivgi/kling-v2.1", features: { negativeField: true, audioField: false }, room: 1000 });
    expect(r.prompt).toContain("Mara talks, mouth moving with the words.");
    expect(r.voiceLines).toEqual([{ who: "Mara", line: "We leave at dawn." }]);
    const narrated = compileShot({ userText: "A city at dawn.", spec: { sound: { dialogue: [{ who: "Narrator", line: "It began here." }] } }, modelId: "kwaivgi/kling-v2.1", features: { audioField: false }, room: 1000 });
    expect(narrated.prompt).toBe("A city at dawn.");
    const said = compileShot({ userText: "Mara says goodbye at the door.", spec: talk, modelId: "kwaivgi/kling-v2.1", features: { audioField: false }, room: 1000 });
    expect(said.prompt).not.toContain("mouth moving");
  });
  it("what the cast and hold-the-look lines keep out goes to the negative field, in old and new wording", () => {
    const now = compileShot({ userText: "Kai turns.\nPeople in frame are limited to Kai (at most one person). Keep every person exactly as in the first frame: the same face, hair, outfit and colours from start to end.", modelId: "kwaivgi/kling-v2.1", features: { negativeField: true }, room: 1000 });
    expect(now.negative).toBe("extra people, crowd, bystanders, costume change, new clothing, added accessories");
    const before = compileShot({ userText: "Kai turns.\nAny people shown are only Kai (at most one person); show no one else.", modelId: "kwaivgi/kling-v2.1", features: { negativeField: true }, room: 1000 });
    expect(before.negative).toBe("extra people, crowd, bystanders");
  });
  it("a still gets no talking cue: it has no voice to sync", () => {
    const r = compileShot({ userText: "Mara looks up at the sky.", spec: { sound: { dialogue: [{ who: "Mara", line: "We leave at dawn." }] } }, modelId: "bytedance/seedream-4.5", still: true, room: 1000 });
    expect(r.prompt).toBe("Mara looks up at the sky.");
  });
  it("a narrator on a model that makes sound is a voice off screen, not someone on camera", () => {
    const r = compileShot({ userText: "A city wakes at dawn.", spec: { sound: { dialogue: [{ who: "Narrator", line: "It began here." }] } }, modelId: "google/veo-3.1", features: { audioField: true }, room: 1000 });
    expect(r.prompt).toContain(`A narrator's voice (${pickVoiceWords({ name: "narrator" })}), heard off screen, says: "It began here."`);
    expect(r.prompt).not.toContain("Narrator says");
  });
});
