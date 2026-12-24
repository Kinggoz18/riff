import { describe, expect, it } from "vitest";
import { compileShot, PHOTOREAL_PHRASE } from "./compile.js";
import { emptyMemory } from "./memory.js";
import { resolveProfile } from "./profiles/index.js";
import { parseShotSpec } from "./spec.js";

const spec = (over: Record<string, unknown> = {}) => parseShotSpec({ shotType: "medium", camera: { motion: "slow dolly back" }, userText: "x", ...over });
const MODELS = ["kwaivgi/kling-v4.0", "bytedance/seedance-2.0", "google/veo-3.1", "alibaba/wan-3.0/reference-to-video", "minimax/hailuo-02", "lightricks/ltx-2", "someone/new-model"];

describe("compile", () => {
  it("sends an authored lens and viewpoint once", () => {
    const result = compileShot({ userText: "Maya waves.", spec: spec({ camera: { motion: "static", lens: "35mm", viewpoint: "eye level" } }), modelId: "kwaivgi/kling-v4.0", room: 1000 });
    expect(result.prompt).toContain("35mm lens.");
    expect(result.prompt).toContain("Eye level view.");
    expect(result.additions.filter(item => item.id === "lens")).toHaveLength(1);
  });
  for (const id of MODELS) {
    it(`snapshot for ${id}, text-to-video and image-to-video`, () => {
      const t2v = compileShot({ userText: "A fox runs across a snowy field.", spec: spec(), modelId: id, room: 400 });
      const i2v = compileShot({ userText: "The fox runs forward.", spec: spec(), modelId: id, room: 400, hasStartFrame: true });
      expect({ profile: t2v.profileId, version: t2v.profileVersion, text: t2v.prompt, notes: t2v.notes }).toMatchSnapshot();
      expect({ text: i2v.prompt, notes: i2v.notes }).toMatchSnapshot();
      expect(i2v.prompt).not.toMatch(/medium shot/i);
    });
  }

  it("adds nothing for a prompt with no spec fields, so existing payloads are unchanged", () => {
    const r = compileShot({ userText: "A fox runs.", modelId: "kwaivgi/kling-v4.0", room: 400 });
    expect(r.prompt).toBe("A fox runs.");
    expect(r.additions).toEqual([]);
  });

  it("drops world rules first, then realism, then shot type, and never the user's words", () => {
    const memory = { ...emptyMemory(), rules: [{ id: "a", text: "No visible logos", pin: "always" as const }] };
    const args = { userText: "A fox runs across a snowy field.", spec: spec(), modelId: "kwaivgi/kling-v4.0", memory, photoreal: true };
    const all = compileShot({ ...args, room: 1000 });
    expect(all.additions.map((a) => a.id)).toEqual(["shot-type", "camera", "photoreal", "rule-a"]);
    const noRule = compileShot({ ...args, room: all.additions.reduce((n, a) => n + a.text.length + 1, 0) - 1 });
    expect(noRule.dropped.map((d) => d.id)).toEqual(["rule-a"]);
    const tight = compileShot({ ...args, room: 30 });
    expect(tight.dropped.map((d) => d.id)).toEqual(["rule-a", "photoreal", "camera"].slice(0, tight.dropped.length));
    expect(compileShot({ ...args, room: 0 }).prompt).toBe("A fox runs across a snowy field.");
  });

  it("sends a negative only where the model lists one", () => {
    const withNeg = compileShot({ userText: "A fox.", spec: spec({ avoid: ["logos"] }), modelId: "kwaivgi/kling-v4.0", room: 200 });
    expect(withNeg.negative).toBe("logos");
    expect(withNeg.prompt).not.toMatch(/logos/);
    const without = compileShot({ userText: "A fox.", spec: spec({ avoid: ["logos"] }), modelId: "bytedance/seedance-2.0", room: 200 });
    expect(without.negative).toBeUndefined();
    expect(without.prompt).not.toMatch(/logos/);
    expect(without.notes.join(" ")).toMatch(/no negative field/);
    expect(compileShot({ userText: "A fox.", spec: spec({ avoid: ["logos"] }), modelId: "someone/new-model", features: { negativeField: true }, room: 200 }).negative).toBe("logos");
  });

  it("moves dialogue to the Voice track for a model with no audio and keeps it for one with audio", () => {
    const dialogue = { sound: { dialogue: [{ who: "Mara", line: "Je suis prête." }] } };
    // What the model's own schema lists decides, whatever its family: here one with no field for sound.
    const mute = compileShot({ userText: "Mara looks up.", spec: spec(dialogue), modelId: "bytedance/seedance-2.0", features: { audioField: false }, room: 400 });
    expect(mute.prompt).not.toContain("prête");
    expect(mute.voiceLines).toEqual([{ who: "Mara", line: "Je suis prête." }]);
    const talk = compileShot({ userText: "Mara looks up.", spec: spec(dialogue), modelId: "google/veo-3.1", room: 400 });
    expect(talk.prompt).toMatch(/Mara \(a [a-z, ]+ voice, [A-Za-z0-9, ]+ pace\) says: "Je suis prête\."/);
    expect(talk.voiceLines).toEqual([]);
  });

  it("removes render-speak only for photoreal, reports it, and adds the realism phrase", () => {
    const text = "A woman by a window, 8k, ultra detailed, masterpiece.";
    const on = compileShot({ userText: text, modelId: "kwaivgi/kling-v4.0", photoreal: true, room: 400 });
    expect(on.prompt).not.toMatch(/8k|ultra detailed|masterpiece/i);
    expect(on.prompt).toContain(PHOTOREAL_PHRASE);
    expect(on.removed.map((r) => r.text.toLowerCase())).toEqual(["8k", "ultra detailed", "masterpiece"]);
    expect(on.negative).toMatch(/plastic skin/);
    expect(compileShot({ userText: text, modelId: "kwaivgi/kling-v4.0", room: 400 }).prompt).toBe(text);
  });

  it("flags real brand and person names without removing them", () => {
    const r = compileShot({ userText: "A runner in Nike shoes meets Taylor Swift.", modelId: "kwaivgi/kling-v4.0", room: 100 });
    expect(r.prompt).toContain("Nike");
    expect(r.prompt).toContain("Taylor Swift");
    expect(r.flags).toHaveLength(2);
  });

  it("Send my words as written skips every addition", () => {
    const r = compileShot({ userText: "A fox, 8k.", spec: spec(), modelId: "kwaivgi/kling-v4.0", photoreal: true, sendAsWritten: true, room: 400 });
    expect(r.prompt).toBe("A fox, 8k.");
    expect(r.asWritten).toBe(true);
    expect(r.negative).toBeUndefined();
  });

  it("gives an unknown model the generic profile", () => {
    expect(resolveProfile("someone/new-model").id).toBe("generic");
    expect(resolveProfile("kwaivgi/kling-v4.0").id).toBe("kling-4");
    expect(resolveProfile(null).id).toBe("generic");
  });
});

import { improveSystem, parseImprove } from "./improve.js";

describe("improve", () => {
  const original = "A fox runs across a snowy field.";
  it("returns the original when there is nothing to add", () => {
    expect(parseImprove(JSON.stringify({ prompt: original }), original)).toEqual({ prompt: original, changed: false });
  });
  it("reads an improved prompt, a fenced answer and a think prefix", () => {
    const better = "Wide shot. A fox runs across a snowy field. Camera: static.";
    expect(parseImprove("```json\n" + JSON.stringify({ prompt: better }) + "\n```", original)).toEqual({ prompt: better, changed: true });
    expect(parseImprove("<think>hmm</think>" + JSON.stringify({ prompt: better }), original).changed).toBe(true);
  });
  it("keeps the original on unreadable or empty output and when invented names appear", () => {
    expect(parseImprove("not json", original)).toMatchObject({ prompt: original, changed: false, error: "unreadable" });
    expect(parseImprove('{"prompt":""}', original)).toMatchObject({ error: "unreadable" });
    expect(parseImprove(JSON.stringify({ prompt: "Marcus and Helena meet Viktor near a fox." }), original)).toMatchObject({ prompt: original, error: "invented" });
    expect(parseImprove(JSON.stringify({ prompt: "Marcus and Helena meet a fox." }), original, ["Marcus", "Helena"]).changed).toBe(true);
  });
  it("tells the model the variant and the cast it may name", () => {
    const p = resolveProfile("kwaivgi/kling-v4.0");
    expect(improveSystem(p, { imageToVideo: true, castNames: ["Mara"] })).toMatch(/only motion and change[\s\S]*Mara/);
    expect(improveSystem(p, { imageToVideo: false, castNames: [] })).toMatch(/Start with the action[\s\S]*Do not name/);
  });
});

describe("a planned shot of one view on a model that cuts a clip by itself", () => {
  const one = (modelId: string, over: Partial<Parameters<typeof compileShot>[0]> = {}) => compileShot({ userText: "Maya pours the tea.", spec: {}, modelId, scope: "project", room: 2000, ...over }).prompt;
  it("is asked to stay in one, before anything else", () => {
    for (const id of ["kwaivgi/kling-v4.0", "kwaivgi/kling-v4-flash", "alibaba/wan-3.0/reference-to-video", "bytedance/seedance-2.5/reference-to-video"]) expect(one(id), id).toMatch(/^One continuous (?:shot|take)[^.]*\. Maya pours the tea\./);
    for (const id of ["kwaivgi/kling-v4.5-preview", "google/veo-3.1", "bytedance/seedance-2.0", "acme/other"]) expect(one(id), id).toBe("Maya pours the tea.");
  });
  it("is left alone where it is cut between angles, where its words ask for a cut, and outside a plan", () => {
    const id = "kwaivgi/kling-v4.0", angles = [{ sec: 1, action: "a" }, { sec: 2, action: "b" }];
    expect(one(id, { spec: { angles } })).toBe("Maya pours the tea.");
    expect(one(id, { spec: { angles: angles.slice(0, 1) } })).toMatch(/^One continuous shot/);
    for (const userText of ["Maya pours, then cut to the cup.", "[0-2s] Wide: she pours. [2-4s] Close: the cup.", "A montage of tea.", "Quick cuts between the kettle, the toast and her feet."]) expect(one(id, { userText })).toBe(userText);
    for (const scope of ["own", "tied"] as const) expect(one(id, { scope })).toBe("Maya pours the tea.");
    expect(one(id, { sendAsWritten: true })).toBe("Maya pours the tea.");
  });
});

it("a line somebody rewrote in a shot's words is told as they wrote it, in its speaker's own voice, and the plan's is gone", () => {
  const spec = { angles: [{ sec: 2, action: "Noor sprays her roots", says: ["This one. Two sprays."] }, { sec: 2, action: "Mist lands" }], sound: { dialogue: [{ who: "Noor", line: "This one. Two sprays.", delivery: "half laughing" }] } } as never;
  const told = (line: string) => compileShot({ spec, scope: "project", room: 4000, modelId: "kwaivgi/kling-v4.5-preview", userText: `Motion: [0-2s] Close-up: Noor sprays her roots. ${line} [2-4s] Close-up: Mist lands.` }).prompt;
  expect(told('NOOR: "This one. Three sprays."')).toMatch(/Noor sprays her roots\. Noor(?: \([^)]*\))? says, half laughing: "This one\. Three sprays\." \[2-4s\]/);
  expect(told('NOOR: "This one. Three sprays."')).not.toContain("Two sprays");
  expect(told('NOOR: "This one. Two sprays."').match(/Two sprays/g)).toHaveLength(1);
});

it("a clip on a model that does not speak is told neither a line nor that a voice carries on over its angles", () => {
  const userText = 'Opens with: Maya mid-word. Motion: [0-1.6s] Medium close-up: Maya drags socks up. MAYA: "Eleven of them." The voice carries on over the next 2 angles. [1.6-3.2s] Close-up: Her fingers snap a clip. [3.2-5s] Medium shot: She throws them.';
  const talk = { spec: { angles: [{ sec: 1.6, action: "Maya drags socks up", says: ["Eleven of them."] }, { sec: 1.6, action: "Her fingers snap a clip" }, { sec: 1.8, action: "She throws them" }], sound: { dialogue: [{ who: "Maya", line: "Eleven of them." }] } } as never, scope: "project" as const, room: 4000, userText };
  const mute = compileShot({ ...talk, modelId: "minimax/h3-max/reference-to-video", features: { audioField: false } });
  expect(mute.voiceLines).toEqual([{ who: "Maya", line: "Eleven of them." }]);
  expect(mute.prompt).toContain("[0-1.6s] Medium close-up: Maya drags socks up. [1.6-3.2s] Close-up: Her fingers snap a clip.");
  expect(mute.prompt).not.toMatch(/Eleven of them|voice carries on/);
  for (const modelId of ["kwaivgi/kling-v4.5-preview", "minimax/h3/reference-to-video", "minimax/h3-max/reference-to-video"]) expect(compileShot({ ...talk, modelId }).prompt, modelId).toMatch(/"Eleven of them\." The voice carries on over the next 2 angles\./);
});
