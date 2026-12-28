import { describe, expect, it } from "vitest";
import { compileShot } from "./compile.js";
import { emptyMemory, memoryToJson, parseMemory, type ProjectMemory } from "./memory.js";
import { parseTreatment, withTreatmentWorld } from "../planner/passes.js";
import { NO_TEXT_LINE } from "../avatars/prompt.js";
import { ONE_FRAME, pictureRuleLines } from "../planner/picture-rules.js";
import { FAKE_TREATMENT } from "../provider/fake/scenarios.js";

const world = (over: Partial<ProjectMemory> = {}): ProjectMemory => parseMemory({
  ...emptyMemory(),
  cast: [{ id: "c1", name: "Mia", kind: "person", description: "30s, short dark hair", pin: "named", references: [], wardrobe: "yellow raincoat" }],
  look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "", bible: { palette: "wet greys, one red accent", lens: "24mm low", light: "street lamps in rain", texture: "", grade: "cool" } },
  places: [{ name: "Harbour", dressing: "moored fishing boats", time: "dusk", weather: "light rain" }],
  props: [{ name: "paper boat", look: "folded from red newspaper" }],
  ...over,
});

describe("look and world, written once", () => {
  it("keeps every place and thing of a long film, each name whole and each look cut at a whole phrase", () => {
    const many = Array.from({ length: 30 }, (_, i) => i + 1);
    const long = world({ places: many.map((n) => ({ name: `Deck ${n}`, dressing: "wet iron", time: "night", weather: "" })), props: many.map((n) => ({ name: `Crate ${n}`, look: "red pine" })) });
    expect(long.places).toHaveLength(30);
    expect(long.props).toHaveLength(30);
    const name = "The flooded lower deck of the old sky-fortress, lit by torches";
    const dressing = "Rows of iron columns stand in knee-deep black water under a low vaulted ceiling, with broken stained-glass panels along one wall and a toppled brass statue lying across the far stairway";
    const deck = world({ places: [{ name, dressing, time: "night", weather: "" }] }).places![0]!;
    expect(deck.name).toBe(name);
    expect(dressing.startsWith(deck.dressing)).toBe(true);
    expect(deck.dressing).toBe("Rows of iron columns stand in knee-deep black water under a low vaulted ceiling, with broken stained-glass panels along one wall");
  });
  it("tells of a thing where the picture's own words name it, and never for a word of the rules every picture holds to", () => {
    const things = [{ name: "poster", look: "a sun-faded portrait" }, { name: "sign", look: "a bent tin arrow" }, { name: "screen", look: "an old green monitor" }, { name: "label", look: "a torn paper strip" }];
    const film = world({ places: [], props: things }), rules = [ONE_FRAME, NO_TEXT_LINE, ...pictureRuleLines({ words: "", full: 2, backs: [], object: true, identity: true })].join(" ");
    const told = (words: string) => { const sent = compileShot({ userText: `${words}\n${rules}`, still: true, memory: film, room: 9000 }).prompt; return things.filter((thing) => sent.includes(thing.look)).map((thing) => thing.name); };
    expect(told("Inside an old bus a man in a grey hat lifts his bag off the seat.")).toEqual([]);
    expect(told("A long poster runs along the side of the bus, under a sign.")).toEqual(["poster", "sign"]);
  });
  it("keeps what was written, bounded, and leaves an old memory exactly as it was", () => {
    const m = world();
    expect(m.look.bible).toEqual({ palette: "wet greys, one red accent", lens: "24mm low", light: "street lamps in rain", texture: "", grade: "cool" });
    expect(m.places).toHaveLength(1);
    expect(m.cast[0]!.wardrobe).toBe("yellow raincoat");
    expect(parseMemory({ look: { bible: { palette: "x".repeat(500) } } }).look.bible!.palette).toHaveLength(160);
    const old = memoryToJson(parseMemory(emptyMemory())) as Record<string, unknown>;
    expect(old).not.toHaveProperty("places");
    expect((old.look as Record<string, unknown>)).not.toHaveProperty("bible");
  });

  it("two shots of one place carry the same look and place lines", () => {
    const m = world();
    const a = compileShot({ userText: "Mia sets the paper boat down at the Harbour.", memory: m, room: 1000 });
    const b = compileShot({ userText: "The boat drifts out.", spec: { setting: "Harbour at dusk" }, memory: m, room: 1000 });
    for (const r of [a, b]) {
      expect(r.prompt).toContain("Look: palette wet greys, one red accent; lens 24mm low; light street lamps in rain; grade cool.");
      expect(r.prompt).toContain("Harbour: moored fishing boats, dusk, light rain.");
    }
    expect(a.prompt).toContain("Mia wears yellow raincoat.");
    expect(a.prompt).toContain("paper boat: folded from red newspaper.");
    // A shot set elsewhere does not get the harbour's details.
    expect(compileShot({ userText: "A street at night.", memory: m, room: 1000 }).prompt).not.toContain("moored fishing boats");
  });

  it("a drawn film's planned look is sent as its colours and light; the person's own look is sent as they wrote it", () => {
    const look = (over: Partial<ProjectMemory["look"]>) => world({ look: { ...world().look, ...over } });
    const sent = (m: ProjectMemory) => compileShot({ userText: "The boat drifts out.", memory: m, room: 1000 }).prompt;
    // Saved by an earlier plan, or while the film was live action: what is stored stays, what is sent suits the film.
    expect(sent(look({ stylePackId: "clay", bibleBy: "plan" }))).toContain("Look: palette wet greys, one red accent; light street lamps in rain.");
    expect(sent(look({ bibleBy: "plan" }))).toContain("lens 24mm low");
    expect(sent(look({ stylePackId: "clay" }))).toContain("lens 24mm low");
  });

  it("an edit to the project changes the next compile", () => {
    const before = compileShot({ userText: "At the Harbour.", memory: world(), room: 1000 }).prompt;
    const edited = world({ places: [{ name: "Harbour", dressing: "empty quay", time: "dawn", weather: "fog" }] });
    const after = compileShot({ userText: "At the Harbour.", memory: edited, room: 1000 }).prompt;
    expect(before).toContain("dusk");
    expect(after).toContain("Harbour: empty quay, dawn, fog.");
  });

  it("drops world lines before the person's words when the model is short of room", () => {
    const r = compileShot({ userText: "Mia at the Harbour.", memory: world(), room: 30 });
    expect(r.prompt.startsWith("Mia at the Harbour.")).toBe(true);
    expect(r.dropped.length).toBeGreaterThan(0);
  });

  it("the treatment fills only what nothing is written for yet", () => {
    const t = parseTreatment(FAKE_TREATMENT)!;
    expect(t.world.look?.palette).toBe("wet greys with one red boat");
    const filled = withTreatmentWorld({ ...emptyMemory(), cast: world().cast.map((c) => ({ ...c, name: "Maya", wardrobe: undefined })) }, t.world);
    expect(filled.look.bible?.palette).toBe("wet greys with one red boat");
    expect(filled.places?.map((p) => p.name)).toEqual(["Harbour"]);
    expect(filled.cast[0]!.wardrobe).toBe("yellow raincoat");
    const mine = world();
    const kept = withTreatmentWorld(mine, t.world);
    expect(kept.look.bible?.palette).toBe("wet greys, one red accent");
    expect(kept.places?.[0]!.dressing).toBe("moored fishing boats");
    expect(withTreatmentWorld(kept, { places: [], wardrobe: [], props: [] })).toBe(kept);
  });
});

describe("the plan's look never names what films it", () => {
  const t1 = { palette: "warm neutrals", lens: "phone camera wide, slight distortion at edges", light: "soft window light", texture: "natural phone footage feel", grade: "" };
  it("is cleaned where the plan saves it", () => {
    const saved = withTreatmentWorld(emptyMemory(), { look: t1, places: [], wardrobe: [], props: [] });
    expect(saved.look.bibleBy).toBe("plan");
    expect(saved.look.bible).toEqual({ ...t1, lens: "wide, slight distortion at edges", texture: "natural handheld footage feel" });
  });
  it("a look the plan saved before the rule is cleaned on the next plan and when it is sent", () => {
    const old = world({ look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "", bible: t1, bibleBy: "plan" } });
    const sent = compileShot({ userText: "Mia talks to the lens.", memory: old, room: 1000 }).prompt;
    expect(sent).toContain("lens wide, slight distortion at edges");
    expect(sent).toContain("texture natural handheld footage feel");
    expect(sent).not.toMatch(/phone/i);
    expect(withTreatmentWorld(old, { places: [], wardrobe: [], props: [] }).look.bible?.lens).toBe("wide, slight distortion at edges");
  });
  it("the person's own look is sent as they wrote it", () => {
    const mine = world({ look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "", bible: t1 } });
    expect(compileShot({ userText: "Mia talks to the lens.", memory: mine, room: 1000 }).prompt).toContain("lens phone camera wide");
    expect(withTreatmentWorld(mine, { places: [], wardrobe: [], props: [] })).toBe(mine);
  });
});
