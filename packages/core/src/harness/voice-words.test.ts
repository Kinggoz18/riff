import { describe, expect, it } from "vitest";
import { compileShot } from "./compile.js";
import { emptyMemory, parseMemory, type ProjectMemory } from "./memory.js";
import { pickVoiceWords, voiceWordsFor, withVoiceWords, VOICE_TIMBRES } from "./voice-words.js";

const memory = (cast: Array<Record<string, unknown>>): ProjectMemory => parseMemory({ ...emptyMemory(), cast: cast.map((row, i) => ({ id: `c${i}`, kind: "person", pin: "named", references: [], description: "", ...row })) });
const say = (m: ProjectMemory | null, who: string, line: string, delivery?: string) =>
  compileShot({ userText: `${who} talks to the lens.`, spec: { sound: { dialogue: [{ who, line, ...(delivery ? { delivery } : {}) }] } }, memory: m, room: 2000, modelId: "google/veo-3.1", features: { audioField: true } }).prompt;

describe("a model that makes the speech is told whose voice it is", () => {
  it("the same name always gets the same words, and a description says whose voice", () => {
    expect(pickVoiceWords({ name: "Maya" })).toBe(pickVoiceWords({ name: "maya" }));
    expect(pickVoiceWords({ name: "Maya", description: "a woman in her 30s" })).toMatch(/^a \w+, \w+ woman's voice, 30s, General American accent, (unhurried|even|brisk) pace$/);
    // Fixed and detailed: pitch and texture, whose voice, age, accent, pace. What is written about the person is used.
    expect(pickVoiceWords({ name: "Ada", description: "woman, late 20s, Lagos accent" })).toMatch(/woman's voice, late 20s, Lagos accent, \w+ pace$/);
    expect(pickVoiceWords({ name: "Sam", description: "a 47-year-old man with a British accent" })).toMatch(/man's voice, 40s, British accent, \w+ pace$/);
    expect(pickVoiceWords({ name: "Tomi", description: "tall man, grey beard" })).toMatch(/man's voice, adult, General American accent, \w+ pace$/);
    expect(pickVoiceWords({ name: "The presenter" })).toMatch(/^a \w+, \w+ voice, adult, General American accent, \w+ pace$/);
  });
  it("no two speakers are given the same picked words while there are enough", () => {
    const names = ["Ada", "Tomi", "Kemi", "Dayo", "Maya", "Sam", "Lee", "Noor"];
    const saved = withVoiceWords(memory(names.map((name) => ({ name }))), names);
    const words = saved.cast.map((item) => item.voice);
    expect(new Set(words).size).toBe(VOICE_TIMBRES.length);
    // Saved once: the next plan changes nothing, and a new speaker never moves the others.
    expect(withVoiceWords(saved, names)).toBe(saved);
  });
  it("words the person wrote are kept, and only speakers get any", () => {
    const m = memory([{ name: "Ada", voice: "low and gravelly, slow" }, { name: "Tomi" }, { name: "Kemi" }]);
    const saved = withVoiceWords(m, ["Ada", "the Tomi"]);
    expect(saved.cast[0]!.voice).toBe("low and gravelly, slow");
    expect(saved.cast[1]!.voice).toBeTruthy();
    expect(saved.cast[2]!.voice).toBeUndefined();
    expect(voiceWordsFor(saved, "Ada")).toBe("low and gravelly, slow");
  });
  it("every talking shot of one person carries the same voice words, whatever the line or delivery", () => {
    const m = withVoiceWords(memory([{ name: "The presenter", description: "a woman in her late 20s" }]), ["The presenter"]);
    const words = voiceWordsFor(m, "The presenter");
    const shots = [say(m, "The presenter", "Okay, this changed my mornings."), say(m, "The presenter", "It remembers.", "excited, fast"), say(m, "the presenter", "You need this now.", "quiet")];
    for (const prompt of shots) expect(prompt).toContain(`The presenter (${words}) says`.replace("The presenter", prompt.includes("the presenter (") ? "the presenter" : "The presenter"));
    expect(shots[1]).toContain(`(${words}) says, excited, fast: "It remembers."`);
  });
  it("a project saved before the rule, a speaker outside the cast and a narrator still get one voice each", () => {
    const old = memory([{ name: "Maya" }]);
    expect(say(old, "Maya", "One.")).toContain(`Maya (${pickVoiceWords({ name: "Maya" })}) says: "One."`);
    expect(say(null, "Jo", "Two.")).toContain(`Jo (${pickVoiceWords({ name: "Jo" })}) says: "Two."`);
    expect(say(old, "Narrator", "Three.")).toContain(`A narrator's voice (${pickVoiceWords({ name: "narrator" })}), heard off screen, says: "Three."`);
  });
  it("two lines by one speaker in a shot say the voice once", () => {
    const prompt = compileShot({ userText: "Maya talks.", spec: { sound: { dialogue: [{ who: "Maya", line: "One." }, { who: "Maya", line: "Two." }] } }, memory: memory([{ name: "Maya" }]), room: 2000, modelId: "google/veo-3.1", features: { audioField: true } }).prompt;
    expect(prompt.match(/ pace\)/g)).toHaveLength(1);
    expect(prompt).toContain('Maya says: "Two."');
  });
  it("an accent nobody chose follows the language of the lines, and one somebody wrote stays", () => {
    const ja = "面白い。";
    expect(say(null, "Jo", ja)).toMatch(/^.*Jo \(a [^)]+ voice, adult, native Japanese speaker, \w+ pace\) says/);
    expect(say(null, "Jo", "你好。")).toMatch(/Jo \(a [^)]+ voice, adult, \w+ pace\) says/);
    expect(say(null, "Jo", "Hello.")).toContain("General American accent");
    // Saved in the language of the film it is planned for.
    const film = withVoiceWords(memory([{ name: "Jo" }]), ["JO"], [{ who: "JO", line: ja }]);
    expect(film.cast[0]!.voice).toContain("native Japanese speaker");
    // The same person in a film in the other language: the voice is the same and only the accent changes, both ways.
    const other = say(film, "Jo", "Hello.");
    expect(other).toContain(`(${film.cast[0]!.voice!.replace("native Japanese speaker", "General American accent")})`);
    expect(say(withVoiceWords(memory([{ name: "Jo" }]), ["Jo"]), "Jo", ja)).toContain(`(${film.cast[0]!.voice})`);
    for (const voice of ["low and gravelly, slow", "a soft voice, Lagos accent, even pace", "a deep voice with a General American accent, tired"]) expect(say(memory([{ name: "Jo", voice }]), "Jo", ja)).toContain(`Jo (${voice}) says`);
    expect(say(memory([{ name: "Jo", description: "woman, Kansai accent" }]), "Jo", ja)).toContain("Kansai accent");
  });
});
