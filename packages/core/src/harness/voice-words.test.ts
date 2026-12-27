import { describe, expect, it } from "vitest";
import { compileShot } from "./compile.js";
import { emptyMemory, parseMemory, type ProjectMemory } from "./memory.js";
import { pickVoiceWords, voiceWordsFor, withVoiceWords, writtenVoices, VOICE_TIMBRES } from "./voice-words.js";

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
  it("a child is given a child's voice, and nobody is one for what they carry", () => {
    expect(pickVoiceWords({ name: "Ada", description: "girl, 9, two plaits" })).toMatch(/^a \w+, \w+ girl's voice, child, /);
    expect(pickVoiceWords({ name: "Bo", description: "a small boy in a red coat" })).toMatch(/^a \w+, \w+ boy's voice, child, /);
    for (const name of ["A little one", "The child"]) expect(pickVoiceWords({ name }), name).toMatch(/^a \w+, \w+ voice, child, /);
    expect(pickVoiceWords({ name: "Pip", description: "baby tortoise, no bigger than a leaf" })).toMatch(/ voice, child, /);
    expect(pickVoiceWords({ name: "Kemi", description: "girl, 16, school blazer" })).toMatch(/woman's voice, young adult, /);
    expect(pickVoiceWords({ name: "Ines", description: "woman, holding a child's drawing" })).toMatch(/woman's voice, adult, /);
    expect(pickVoiceWords({ name: "Tom", description: "baby-faced man, green cap" })).toMatch(/man's voice, adult, /);
    expect(pickVoiceWords({ name: "Ngozi", description: "a mother with a boy on her hip" })).toMatch(/woman's voice, adult, /);
    expect(pickVoiceWords({ name: "Ada", description: "a girl in her twenties" })).toMatch(/woman's voice, adult, /);
    expect(pickVoiceWords({ name: "The delivery boy", description: "helmet, orange bag" })).toMatch(/man's voice, adult, /);
  });
  it("somebody nobody cast is heard in the voice the line itself gives them", () => {
    expect(say(null, "A little one", "Do we have to leave now?", "a tiny, high, clear voice")).toContain('A little one says, a tiny, high, clear voice: "Do we have to leave now?"');
    // Whichever of their lines says so, it holds for them all.
    const both = compileShot({ userText: "A little one looks up.", spec: { sound: { dialogue: [{ who: "A little one", line: "Is it far?" }, { who: "A little one", line: "I am tired.", delivery: "in a tiny voice" }] } }, memory: null, room: 2000, modelId: "google/veo-3.1", features: { audioField: true } }).prompt;
    expect(both).toContain('A little one says: "Is it far?"'); expect(both).toContain('A little one says, in a tiny voice: "I am tired."');
    expect(say(null, "A little one", "Do we have to leave now?", "worried")).toMatch(/A little one \(a [^)]+ voice, child, [^)]+\) says, worried: /);
    // The cast's own voice is told whatever the note says.
    expect(say(memory([{ name: "Ivo", voice: "an old, gravelly voice" }]), "Ivo", "He did not!", "in a cracked voice")).toContain('Ivo (an old, gravelly voice) says, in a cracked voice: "He did not!"');
  });
  it("says once that nobody sees who speaks", () => {
    const heron = memory([{ name: "Heron", voice: "a low, dry croak" }]), off = 'Heron\'s voice (a low, dry croak), heard off screen, says, flat and sure: "The last one was slow."';
    for (const note of ["voice-over, flat and sure", "flat and sure, off screen", "V.O., flat and sure", "in a voiceover, flat and sure"]) expect(say(heron, "Heron", "The last one was slow.", note), note).toContain(off);
    expect(say(heron, "Heron", "The last one was slow.", "voice-over")).toContain('heard off screen, says: "The last one was slow."');
    expect(say(heron, "Heron", "The last one was slow.", "He speaks softly from offscreen at an easy pace.")).toContain("Heron's voice (a low, dry croak), heard off screen, says, He speaks softly at an easy pace: ");
    // Somebody who only looks away from us is still seen.
    for (const note of ["flat and sure", "glancing off camera", "to somebody off screen, low", "quick, looking off-camera"]) expect(say(heron, "Heron", "The last one was slow.", note), note).toContain(`Heron (a low, dry croak) says, ${note}: `);
    expect(say(heron, "Heron", "The last one was slow.", "a quiet voice-over with a smile")).toContain("Heron's voice (a low, dry croak), heard off screen, says, a quiet voice with a smile: ");
  });
  it("no two speakers are given the same picked words while there are enough", () => {
    const names = ["Ada", "Tomi", "Kemi", "Dayo", "Maya", "Sam", "Lee", "Noor"];
    const saved = withVoiceWords(memory(names.map((name) => ({ name }))), names);
    const words = saved.cast.map((item) => item.voice);
    expect(new Set(words).size).toBe(VOICE_TIMBRES.length);
    // Saved once: the next plan changes nothing, and a new speaker never moves the others.
    expect(withVoiceWords(saved, names)).toBe(saved);
  });
  it("a script says how its people sound, and somebody with pictures of their own sounds like it", () => {
    const note = `Two rivals on a frozen lake. Dark and quiet.
FRIDA is a small woman in a grey coat. She has a long scar.

How each character sounds, used as that character's voice in every shot:
FRIDA has a soft, high, silky and perfectly polite voice, quietly menacing, native Japanese speaker, unhurried.
- Tom's voice is low and dry.
MARK: a young, earnest man's voice, a little hoarse, out of breath.
GRETA has a heavy coat and a deep voice.
BO says: "She has a lovely voice."`;
    expect(writtenVoices(note)).toEqual([
      { who: "FRIDA", voice: "a soft, high, silky and perfectly polite voice, quietly menacing, native Japanese speaker, unhurried" },
      { who: "Tom", voice: "a low and dry voice" },
      { who: "MARK", voice: "a young, earnest man's voice, a little hoarse, out of breath" },
    ]);
    // The usual way: who they are, and then only "his voice".
    expect(writtenVoices("IVO is an old fisherman with a white beard. His voice is low, warm and slow.\nThe HERON is a grey heron. He stands very still. His voice is a low, dry croak, and he tells the story.\nHis voice is nobody's.\nVERA is in her late twenties. Her voice sounds clear and polite. \"His voice is awful,\" she says.")).toEqual([
      { who: "IVO", voice: "a low, warm and slow voice" }, { who: "HERON", voice: "a low, dry croak" }, { who: "VERA", voice: "a clear and polite voice" },
    ]);
    // After a second person, or a place, "his voice" could be anybody's.
    for (const unsure of ["IVO is an old fisherman. MARA is his daughter. His voice is low.", "IVO is an old fisherman. Lagos is hot. His voice is a dry croak.", "IVO is an old man. His voice is gone."]) expect(writtenVoices(unsure), unsure).toEqual([]);
    expect(writtenVoices("IVO is an old man. His voice is low, almost a whisper.")).toEqual([{ who: "IVO", voice: "low, almost a whisper" }]);
    expect(writtenVoices("Bo's voice is like gravel. Ida's voice is soft, with a lisp.").map((row) => row.voice)).toEqual(["like gravel", "soft, with a lisp"]);
    const m = memory([{ name: "Frida" }, { name: "Tom", voice: "gravel, slow" }, { name: "Mark", voice: "a crisp, lively man's voice, adult, General American accent, even pace" }, { name: "Greta" }]);
    const saved = withVoiceWords(m, ["Frida", "Tom", "Mark", "Greta"], [], writtenVoices(note)).cast.map((item) => item.voice);
    const long = " ".repeat(300_000), from = Date.now();
    expect(writtenVoices(`FRIDA has a low voice${long}x`)).toEqual([{ who: "FRIDA", voice: "a low voice x" }]);
    // Writing without spaces is one long run of letters, and is read at once too.
    for (const said of ["低沉而沙哑".repeat(20), "low, ".repeat(200), "low and ".repeat(200), "a".repeat(5000)]) writtenVoices(`IVO is an old man. His voice is ${said}!`);
    expect(Date.now() - from).toBeLessThan(1000);
    // In place of nothing, and of words Riff drew by lot; never in place of words somebody wrote on the cast.
    expect(saved.slice(0, 3)).toEqual(["a soft, high, silky and perfectly polite voice, quietly menacing, native Japanese speaker, unhurried", "gravel, slow", "a young, earnest man's voice, a little hoarse, out of breath"]);
    expect(saved[3]).toMatch(/voice, adult, General American accent/);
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
