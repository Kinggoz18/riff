import { describe, expect, it } from "vitest";
import type { PlannedShot } from "./parse.js";
import { asksForLook, namedOnce, peopleOf, personKey, samePerson, sayNames, withoutPicturedLooks } from "./people.js";
import { speakersOf } from "./coherence.js";
import { castEntries, castLine } from "./names.js";
import { withTreatmentWorld } from "./passes.js";
import type { ProjectMemory } from "../harness/memory.js";

const shot = (prompt: string, extra: Partial<PlannedShot> = {}): PlannedShot => ({ prompt, durationSec: 3, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], ...extra });

// A cast of two: a presenter the user gave a picture (the first picture of the request), and a person a plan invented.
const presenterUse = { source: { type: "asset", id: "ast_presenter" }, role: "identity", strength: 1, character: "The presenter" } as const;
const entries = castEntries([{ use: presenterUse, name: "The presenter" }]);
const people = peopleOf([
  { name: "The presenter", aliases: ["The presenter", ...entries[0]!.names], pictured: true },
  { name: "Tomi" },
]);

describe("one person, one name", () => {
  it("every name the plan may use for a person resolves to the cast's name", () => {
    for (const name of ["The presenter", "the presenter", "Presenter", "  presenter ", "@Presenter", "Image 1", "image 1", "@image1", "image_1"]) expect(people.resolve(name)).toBe("The presenter");
    expect(people.resolve("Tomi")).toBe("Tomi");
    expect(people.resolve("Image 2")).toBeNull();
    expect(people.resolve("the waiter")).toBeNull();
    expect(samePerson("A courier", "courier")).toBe(true);
    expect(personKey("The  Presenter")).toBe("presenter");
  });

  it("the first row to claim a name owns it, and rows sharing a name are one person", () => {
    const merged = peopleOf([{ name: "Maya", aliases: ["Maya"] }, { name: "Maya Okafor", aliases: ["Maya", "Image 2"], pictured: true }]);
    expect(merged.list).toHaveLength(1);
    expect(merged.resolve("Image 2")).toBe("Maya");
    expect(merged.isPictured("Maya")).toBe(true);
  });

  it("a plan's lines said by Image 1 are said by The presenter; its cast and words name her too", () => {
    const [fixed] = namedOnce([shot("Image 1 leans over the kitchen counter. Image 1 lifts the bottle toward @Image1.", {
      cast: ["Image 1", "The presenter", "presenter"],
      dialogue: [{ who: "Image 1", line: "I've been hiding something from you." }, { who: "Tomi", line: "Since when?" }, { who: "Narrator", line: "Since now." }],
      motion: "Image 1 tips her head back as she drinks.",
    })], people);
    expect(fixed!.cast).toEqual(["The presenter"]);
    expect(fixed!.dialogue!.map((row) => row.who)).toEqual(["The presenter", "Tomi", "Narrator"]);
    expect(fixed!.prompt).toBe("The presenter leans over the kitchen counter. The presenter lifts the bottle toward The presenter.");
    expect(fixed!.motion).toBe("The presenter tips her head back as she drinks.");
  });

  it("a name nobody has and a picture handle of nobody stay as written", () => {
    expect(sayNames("Image 3 sits on the shelf beside the waiter.", people)).toBe("Image 3 sits on the shelf beside the waiter.");
    const [same] = namedOnce([shot("A waiter passes.", { cast: ["the waiter"], dialogue: [{ who: "the waiter", line: "More?" }] })], people);
    expect(same!.cast).toEqual(["the waiter"]);
    expect(same!.dialogue![0]!.who).toBe("the waiter");
  });

  it("the planner is told names only, so it has no picture handle to use as a name", () => {
    const line = castLine(entries);
    expect(line).toContain("The presenter (from a picture)");
    expect(line).not.toMatch(/Image \d/);
  });

  it("a known speaker counts whatever the case of their name; an unknown role does not", () => {
    const talking = shot("The presenter speaks to camera.", { dialogue: [{ who: "The presenter", line: "Hi." }, { who: "the waiter", line: "More?" }] });
    expect(speakersOf(talking)).toEqual([]);
    expect(speakersOf(talking, ["The presenter"])).toEqual(["The presenter"]);
  });
});

describe("a person with a picture looks like it", () => {
  const solo = (prompt: string, extra: Partial<PlannedShot> = {}) => withoutPicturedLooks(shot(prompt, { cast: ["The presenter"], ...extra }), people);

  it("a sentence that dresses the presenter goes, and nothing else changes", () => {
    const words = "The presenter leans forward over the kitchen counter at night, gripping the edge with both hands. They wear a rumpled shirt. The counter runs left to right with a dish rack frame-left and cutting board frame-right.";
    expect(solo(words)!.prompt).toBe("The presenter leans forward over the kitchen counter at night, gripping the edge with both hands. The counter runs left to right with a dish rack frame-left and cutting board frame-right.");
  });

  it("the same rule for any clothes, hair or look, said any way, by name, by role or by pronoun", () => {
    const cases: Array<[string, string]> = [
      ["The presenter wears a velvet tuxedo. She waves.", "She waves."],
      ["Presenter is wearing a hard hat and hi-vis vest. She points.", "She points."],
      ["She is dressed in a wetsuit. She grins.", "She grins."],
      ["They have long silver hair. They nod.", "They nod."],
      ["The presenter, wearing a chef's apron, lifts the pan.", "The presenter lifts the pan."],
      ["The presenter waves, dressed in a spacesuit, at the camera.", "The presenter waves at the camera."],
      ["The presenter, with her hair in braids, laughs.", "The presenter laughs."],
    ];
    for (const [words, want] of cases) expect(solo(words)?.prompt).toBe(want);
  });

  it("a person the plan invented keeps the clothes the words give them: they have no picture to look like", () => {
    expect(withoutPicturedLooks(shot("Tomi wears a striped apron. Tomi stirs the pot.", { cast: ["Tomi"] }), people)).toBeNull();
    expect(withoutPicturedLooks(shot("Tomi, wearing a striped apron, stirs as The presenter watches.", { cast: ["Tomi", "The presenter"] }), people)).toBeNull();
  });

  it("a pronoun stands for the pictured person only when everyone in the shot has a picture", () => {
    expect(withoutPicturedLooks(shot("The presenter and Tomi face each other. She wears a red coat.", { cast: ["The presenter", "Tomi"] }), people)).toBeNull();
  });

  it("spoken lines are never touched, and a sentence that only mentions clothes stays", () => {
    expect(solo('The presenter says "I wear my heart on my sleeve." The glow lights up her shirt.')).toBeNull();
  });

  it("a brief that asks for a look is read as asking, whatever it asks for", () => {
    for (const brief of ["the presenter dressed as a pirate", "she wears a tuxedo", "a makeover reveal", "in a superhero costume"]) expect(asksForLook(brief)).toBe(true);
    for (const brief of ["a breathless late-night infomercial for a water bottle that \"remembers your feelings\"", "a dancer in the rain"]) expect(asksForLook(brief)).toBe(false);
  });
});

describe("the treatment's wardrobe", () => {
  const memory = (): ProjectMemory => ({
    revision: 1,
    cast: [
      { id: "cast_p", name: "The presenter", kind: "person", sourceId: "ast_presenter", references: [presenterUse], sheetAssetId: "ast_presenter", viewAssetIds: [], description: "", pin: "named", identityAssets: [] },
      { id: "cast_t", name: "Tomi", kind: "person", sourceId: null, references: [], sheetAssetId: null, viewAssetIds: [], description: "", pin: "named", identityAssets: [], by: "plan" },
    ],
    look: { photoreal: false, stylePackId: null, lookPresetId: null, notes: "" }, rules: [], scene: null, sceneReferences: [], sceneNotes: {},
  } as unknown as ProjectMemory);
  const world = { places: [], props: [], wardrobe: [{ name: "Presenter", clothes: "rumpled shirt" }, { name: "tomi", clothes: "striped apron" }] };

  it("never dresses a person who has a picture; a person without one is dressed, matched by the one name rule", () => {
    const cast = withTreatmentWorld(memory(), world).cast;
    expect(cast.find((row) => row.name === "The presenter")!.wardrobe).toBeUndefined();
    expect(cast.find((row) => row.name === "Tomi")).toMatchObject({ wardrobe: "striped apron", wardrobeBy: "plan" });
  });

  it("a brief that asks for a look dresses the pictured person too, marked as the plan's", () => {
    const cast = withTreatmentWorld(memory(), world, { lookAsked: true }).cast;
    expect(cast.find((row) => row.name === "The presenter")).toMatchObject({ wardrobe: "rumpled shirt", wardrobeBy: "plan" });
  });
});
