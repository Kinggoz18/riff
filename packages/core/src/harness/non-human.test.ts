import { describe, expect, it } from "vitest";
import { notAPerson } from "../blocking/body-plan.js";
import { settlePeople } from "../planner/person-sex.js";
import { STYLE_PACKS } from "../styles/packs.js";
import { photorealWithStyle } from "../styles/profile.js";
import { compileShot, PHOTOREAL_PHRASE } from "./compile.js";
import { emptyMemory, type CastItem } from "./memory.js";
import { pickVoiceWords } from "./voice-words.js";

/** A cast of three: a robot, an animal joined to a person, and a sea being. None is a woman, a man or a person. */
const VOLT = "a towering matte-black combat robot, one amber visor slit, a shoulder cannon, scuffed plating. Flat, metallic voice";
const GRIM = "an anthropomorphic dog-man, lean, grey fur, a torn left ear, a long dark coat and flight goggles. Low, gravelly voice";
const MARELLA = "an Atlantean fishwoman: teal scaled skin, fin-crests at the forearms, gills at the neck, a teal-and-silver armour suit";
const item = (name: string, description: string, over: Partial<CastItem> = {}): CastItem => ({ id: `c_${name.toLowerCase()}`, name, kind: "creature", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description, pin: "named", identityAssets: [], ...over });

describe("rules written for people leave other beings alone", () => {
  it("knows a being from a person by what is written", () => {
    for (const look of [VOLT, GRIM, MARELLA, "a grey wolf", "a small dragon with torn wings", "a hovering drone"]) expect(notAPerson({ kind: "person", name: "X", description: look }), look).toBe(true);
    for (const look of ["woman, 30s, walking her dog", "man in a navy suit", "", "a tall elf with silver hair", "a girl holding a toy robot"]) expect(notAPerson({ kind: "person", name: "X", description: look }), look).toBe(false);
  });

  it("does not call a robot, a dog-man or a fishwoman a woman, a man or a person", () => {
    const shots = [{ prompt: "Volt lands first and cracks the plating. He turns." }, { prompt: "Marella lands lightly, her crests flaring." }];
    const settled = settlePeople([{ name: "Volt", look: VOLT }, { name: "Grim", look: GRIM }, { name: "Marella", look: MARELLA }, { name: "Ada", look: "30s, short black hair" }], shots);
    expect(settled.people.slice(0, 3).map((row) => row.look)).toEqual([VOLT, GRIM, MARELLA]);
    expect(settled.people[3]!.look).toMatch(/^person, /);
    expect(settled.shots).toEqual(shots);
  });

  it("gives no swimwear to a being, and still gives it to a person", () => {
    const memory = { ...emptyMemory(), cast: [item("Marella", MARELLA, { wardrobe: "a teal-and-silver armour suit" }), item("Ada", "woman, 30s", { kind: "person", wardrobe: "a grey coat" })] };
    const sent = compileShot({ userText: "Marella and Ada swim in the sea at dawn.", memory, room: 6000 }).prompt;
    expect(sent).not.toMatch(/Marella wears swimwear/);
    expect(sent).toMatch(/Ada wears swimwear/);
  });

  it("uses the voice a description gives, with no human age for a being", () => {
    expect(pickVoiceWords({ name: "Volt", description: VOLT })).toMatch(/^a flat, metallic voice, General American accent, \w+ pace$/);
    expect(pickVoiceWords({ name: "Grim", description: GRIM })).toMatch(/^a low, gravelly voice, /);
    expect(pickVoiceWords({ name: "Marella", description: MARELLA })).not.toMatch(/adult|woman's/);
    expect(pickVoiceWords({ name: "Ada", description: "woman, late 20s" })).toMatch(/woman's voice, late 20s/);
  });
});

describe("a drawn style is the look", () => {
  it("turns the photoreal words off for every built-in style but Realistic, and leaves a person's own pack alone", () => {
    for (const pack of STYLE_PACKS) expect(photorealWithStyle(true, pack.id), pack.id).toBe(pack.id === "realistic");
    expect(photorealWithStyle(true, null)).toBe(true);
    expect(photorealWithStyle(true, "style_custom_1")).toBe(true);
    expect(photorealWithStyle(false, "realistic")).toBe(false);
    expect(PHOTOREAL_PHRASE).toMatch(/real footage/);
  });

  it("never tells a model to avoid what the chosen style asks for", () => {
    const base = { userText: "Volt punches the vault door off its hinges.", room: 6000, hasLayoutGuide: true, styled: true, modelId: "fal-ai/kling-video/o3/standard/reference-to-video" } as const;
    for (const pack of STYLE_PACKS) {
      const out = compileShot({ ...base, styleWords: pack.phrase });
      const avoid = (out.negative ?? "").toLowerCase();
      for (const word of pack.phrase.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3)) expect(avoid, `${pack.id}: ${word}`).not.toContain(word);
      expect(out.prompt, pack.id).toContain("rendered in the chosen style");
      expect(out.prompt, pack.id).not.toContain("real materials");
    }
    expect((compileShot({ ...base, styled: false }).negative ?? "")).toContain("clay material");
  });
});
