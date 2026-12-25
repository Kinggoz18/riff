import { describe, expect, it } from "vitest";
import { compileShot } from "./compile.js";
import { emptyMemory, parseMemory } from "./memory.js";
import { pickVoiceWords } from "./voice-words.js";

describe("compile and sound", () => {
  const talk = { sound: { dialogue: [{ who: "Mara", line: "We leave at dawn." }], sfx: ["rain on a tin roof", "distant thunder"] } };
  it("a model that makes sound gets the spoken line, what else is heard, and no captions", () => {
    const r = compileShot({ userText: "Mara looks up at the sky.", spec: talk, modelId: "google/veo-3.1", features: { negativeField: true, audioField: true }, audioOn: true, room: 1000 });
    expect(r.prompt).toContain(`Mara (${pickVoiceWords({ name: "Mara" })}) says: "We leave at dawn."`);
    expect(r.prompt).toContain("Sound: rain on a tin roof, distant thunder.");
    expect(r.negative).toBe("subtitles, captions");
  });
  it("a line saved with nobody to say it is said by whoever the words name", () => {
    const words = 'He knocks the rock aside. YHWACH (in Japanese, deep and cold): "苦しみなき世界だと？" The voice carries on over the next angle. He circles left. MADARA (in Japanese, low, amused): "面白い。"';
    const lines = ["苦しみなき世界だと？", "面白い。"], memory = parseMemory({ ...emptyMemory(), cast: ["Yhwach", "Madara"].map((name, i) => ({ id: `c${i}`, kind: "person", pin: "named", references: [], description: "", name, voice: `the voice of ${name}` })) });
    const sent = (who: readonly string[]) => compileShot({ userText: words, spec: { sound: { dialogue: lines.map((line, i) => ({ who: who[i]!, line })) } }, memory, modelId: "kwaivgi/kling-v4.5-preview", features: { audioField: true }, room: 4000 }).prompt;
    const right = sent(["YHWACH", "MADARA"]);
    expect(right).toContain('YHWACH (the voice of Yhwach) says, in Japanese, deep and cold: "苦しみなき世界だと？"');
    expect(right).toContain('MADARA (the voice of Madara) says, in Japanese, low, amused: "面白い。"');
    // As shots planned before were saved: both lines under "Speaker".
    expect(sent(["Speaker", "Speaker"])).toBe(right);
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
  it("a pasted script's line is sent like any other: whose voice, how it is said, and the writer's words in their own place", () => {
    const LINE = "Bread is just flour, water, salt and time.";
    const memory = parseMemory({ ...emptyMemory(), cast: [{ id: "c1", name: "Juno", kind: "person", description: "woman, 30s, rust apron", pin: "named", references: [], voice: "warm low pitch, measured pace" }] });
    const spec = { sound: { dialogue: [{ who: "Juno", line: LINE, delivery: "calm, matter-of-fact" }] } };
    const sent = (userText: string, over: Partial<Parameters<typeof compileShot>[0]> = {}) => compileShot({ userText, spec, memory, modelId: "kwaivgi/kling-v4.5-preview", features: { audioField: true }, audioOn: true, room: 3000, ...over }).prompt;
    const said = `Juno (warm low pitch, measured pace) says, calm, matter-of-fact: "${LINE}"`;
    for (const row of [`JUNO: ${LINE}`, `JUNO: "${LINE}"`, `JUNO\n${LINE}`]) {
      const prompt = sent(`Juno holds the empty jar.\n${row} Motion: Juno lowers the jar.`);
      expect(prompt).toContain(`Juno holds the empty jar.\n${said} Motion: Juno lowers the jar.`);
      expect(prompt.split(LINE)).toHaveLength(2);
    }
    // The writer's own note on the line comes first, and a voice off screen is said to be one.
    expect(sent(`Juno holds the jar.\nJUNO (quietly): ${LINE}`)).toContain(`says, quietly, calm, matter-of-fact: "${LINE}"`);
    expect(sent(`An empty kitchen.\nJUNO (V.O.): ${LINE}`)).toContain(`Juno's voice (warm low pitch, measured pace), heard off screen, says, calm, matter-of-fact: "${LINE}"`);
    // With no room for the voice and the manner, the line and its speaker still go.
    expect(sent(`Juno holds the empty jar.\nJUNO: ${LINE}`, { room: 10 })).toBe(`Juno holds the empty jar.\nJuno says: "${LINE}"`);
    // Words that already fill the model's limit are not made longer.
    expect(sent(`Juno holds the empty jar.\nJUNO: ${LINE}`, { room: 0 })).toBe(`Juno holds the empty jar.\nJUNO: ${LINE}`);
    // A model that does not speak is not shown words it would draw.
    const silent = compileShot({ userText: `Juno holds the empty jar.\nJUNO: ${LINE}`, spec, memory, modelId: "kwaivgi/kling-v2.1", features: { audioField: false }, room: 3000 });
    expect(silent.prompt).not.toContain(LINE);
    expect(silent.prompt).toContain("Juno talks, mouth moving with the words, calm, matter-of-fact.");
    expect(silent.voiceLines).toEqual([{ who: "Juno", line: LINE }]);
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
