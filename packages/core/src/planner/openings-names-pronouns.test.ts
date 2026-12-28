import { describe, expect, it } from "vitest";
import { namesThing, withoutLight } from "../harness/compile.js";
import { ARRIVE_LOOK, LATER_LOOK } from "./names.js";
import { openingCast, withoutFigures } from "./open.js";
import { agreeBeatPronouns } from "./person-sex.js";
import { pictureQuestions } from "./picture-check.js";

/** A heist cast and its kept things, as a saved plan has them. */
const CAST = [
  { name: "Marella", look: "Atlantean fishwoman: teal scaled skin, fin-crests at the forearms and a flowing dorsal crest, gills at the neck. Confident and glamorous." },
  { name: "Grim", look: "Anthropomorphic dog-man: lean, grey fur, a torn left ear." },
  { name: "Volt", look: "Towering matte-black combat robot: one amber visor slit, a shoulder cannon, scuffed plating." },
];
const THINGS = [{ name: "Sky-fortress" }, { name: "Airship" }, { name: "Abyss Pearl" }, { name: "Guard drones" }, { name: "Guard mech" }];
const OPENING_1 = "Storm hull at night, black waves far below, searchlights sweeping from turrets. The sky-fortress hull stretches wide. The airship hovers above, three small figures visible at its open bay.";
const OPENING_6 = "Edge of the fortress hull at dawn, orange sky over open water. The three stand together on the hull, the fortress structure intact behind them.";

describe("a first frame the plan lists nobody for shows nobody", () => {
  it("the opening that drew three strangers at the airship's bay loses that clause and nothing else", () => {
    expect(openingCast({ openState: OPENING_1, openPeople: [] }, CAST.map((row) => row.name))).toEqual([]);
    expect(withoutFigures(OPENING_1)).toBe("Storm hull at night, black waves far below, searchlights sweeping from turrets. The sky-fortress hull stretches wide. The airship hovers above.");
  });

  it("other ways an opening shows people go too, and an opening with none is unchanged", () => {
    expect(withoutFigures("The empty hull at night, an airship low overhead with three figures at its hatch.")).toBe("The empty hull at night, an airship low overhead.");
    expect(withoutFigures("A dock at dusk; two silhouettes wait by the crane; gulls circle.")).toBe("A dock at dusk, gulls circle.");
    expect(withoutFigures("Wide shot of the fortress, no figures on the hull yet.")).toBe("Wide shot of the fortress.");
    expect(withoutFigures("A kitchen at dawn, steam rising from a kettle.")).toBe("A kitchen at dawn, steam rising from a kettle.");
    // Never left with nothing.
    expect(withoutFigures("Three figures on a rooftop.")).toBe("Three figures on a rooftop.");
  });
});

describe("a kept thing is named by its short name too", () => {
  const named = (words: string) => THINGS.filter((thing) => namesThing(words, thing, THINGS)).map((thing) => thing.name);
  it("shot 6 says \"the fortress\": its look is carried, so the fortress is not drawn as a stone castle", () => {
    expect(named(OPENING_6)).toEqual(["Sky-fortress"]);
    expect(named("Marella steps to the pedestal and lifts the Pearl. A drone explodes. The mech swings its arm.")).toEqual(["Abyss Pearl", "Guard drones", "Guard mech"]);
    expect(named(OPENING_1)).toEqual(["Sky-fortress", "Airship"]);
  });

  it("a last word that is somebody in the cast is them: the baby tortoises are not wherever the Tortoise is", () => {
    const babies = { name: "baby tortoises" }, melon = { name: "split melon" }, cast = [{ name: "Tortoise" }, { name: "Barnaby", seen: { short: "old brown hare" } }];
    expect(namesThing("The Tortoise bites the melon.", babies, [babies, melon], cast)).toBe(false); expect(namesThing("The Tortoise bites the melon.", melon, [babies, melon], cast)).toBe(true);
    expect(namesThing("The Tortoise watches the baby tortoises.", babies, [babies, melon], cast)).toBe(true);
    expect(namesThing("The hare stops.", { name: "stone hares" }, [], cast)).toBe(false); expect(namesThing("The hare stops.", { name: "stone hares" }, [], [{ name: "Tortoise" }])).toBe(true);
  });

  it("a last word in another sense is not the thing: beams of light are no steel beam", () => {
    const beam = { name: "steel beam", look: "a long rusted girder" }, glass = { name: "magnifying glass", look: "brass, round" }, tractor = { name: "tractor beam", look: "a wide beam of green light" };
    for (const words of ["Two thin red beams of light cut through the steel.", "A beam of sunlight crosses the floor.", "A beam of pale blue light sweeps the water."]) expect(namesThing(words, beam, [beam]), words).toBe(false);
    expect(namesThing("He pours a glass of water.", glass, [glass])).toBe(false);
    for (const words of ["The beam falls across his back.", "A beam of steel sags.", "The steel beam glows in a beam of light.", "A beam of light finds the beam.", "The beam of the fire tower sags."]) expect(namesThing(words, beam, [beam]), words).toBe(true);
    // Unless that is what the thing is.
    expect(namesThing("The beam of green light takes hold of the ship.", tractor, [tractor])).toBe(true);
  });

  it("a last word two things share stands for neither, and a short or whole-name word is not a short name", () => {
    const two = [{ name: "Guard mech" }, { name: "Loader mech" }];
    expect(namesThing("The mech swings.", two[0]!, two)).toBe(false);
    expect(namesThing("The guard mech swings.", two[0]!, two)).toBe(true);
    expect(namesThing("He opens the box.", { name: "Red box" }, [{ name: "Red box" }])).toBe(false);
    expect(namesThing("A storm at sea.", { name: "Airship" }, THINGS)).toBe(false);
    // What is said of the light names nobody: a scene with a "hard shadow" in it is not one the "Limbo shadows" are in.
    const shadows = [{ name: "Limbo shadows" }], lit = "Two men cross a plain. Scene lighting: dim red sky with hard shadow. Mood: energetic. Lighting: hard.";
    expect(namesThing(withoutLight(lit), shadows[0]!, shadows)).toBe(false);
    expect(namesThing(withoutLight(`${lit} Four shadows rise behind him.`), shadows[0]!, shadows)).toBe(true);
  });
});

describe("an action line speaks of its subject with that person's own pronouns", () => {
  it("\"Grim rolls out of her landing\" is his landing; a line that is already right, or whose subject's look says nothing, is unchanged", () => {
    expect(agreeBeatPronouns("Grim rolls out of her landing on the hull beside Volt", CAST)).toBe("Grim rolls out of his landing on the hull beside Volt");
    expect(agreeBeatPronouns("Volt drops from the airship and lands hard on the hull, cracking the metal plating under his weight", CAST)).toBe("Volt drops from the airship and lands hard on the hull, cracking the metal plating under his weight");
    expect(agreeBeatPronouns("Marella flips through the laser grid in slow motion, her body threading between the red beams", CAST)).toBe("Marella flips through the laser grid in slow motion, her body threading between the red beams");
    expect(agreeBeatPronouns("The mech swings its massive arm and Grim vaults over it", CAST)).toBe("The mech swings its massive arm and Grim vaults over it");
  });

  it("a pronoun that could be somebody else's is left alone, whether the line names them or not", () => {
    const tom = { name: "Tom", look: "man, 40s" }, ada = { name: "Ada", look: "woman, 30s" }, maya = { name: "Maya", look: "girl, 7, yellow cotton pyjamas" };
    expect(agreeBeatPronouns("Tom hands Ada her coat", [tom, ada])).toBe("Tom hands Ada her coat");
    // The shot shows both, so "her" is Ada's coat and "him" is Tom: made to agree with the one named, each said the opposite.
    expect(agreeBeatPronouns("Tom picks up her coat", [tom, ada])).toBe("Tom picks up her coat");
    expect(agreeBeatPronouns("Maya keeps watching him from the bed as he turns to the camera", [tom, maya])).toBe("Maya keeps watching him from the bed as he turns to the camera");
    // Someone with a picture and no words about them may be anyone.
    expect(agreeBeatPronouns("Tom hands her the jar", [tom, { name: "The presenter", look: "" }])).toBe("Tom hands her the jar");
    // Someone the shot only describes.
    expect(agreeBeatPronouns("Maya drops the coin into his palm", [maya], "Maya pays an old man at a fruit stall.")).toBe("Maya drops the coin into his palm");
    // Nobody else is there: the pronoun is the subject's own.
    expect(agreeBeatPronouns("Tom picks up her coat", [tom])).toBe("Tom picks up his coat");
    expect(agreeBeatPronouns("Tom picks up her coat", [tom, maya], "Tom and Maya wait.")).toBe("Tom picks up her coat");
  });
});

describe("people who come into a clip come in once, and the check asks about traits that moved", () => {
  it("the clip's line for arrivals says each comes in once and nobody else is in the shot", () => {
    expect(ARRIVE_LOOK).toContain("Each comes in once and stays one figure: nobody has a double");
    expect(LATER_LOOK).toContain("comes in once and stays one figure");
  });
  it("the picture check's question on who is who names traits that can move between two people: goggles, fins, a tail", () => {
    const asked = pictureQuestions({ kind: "shot", people: 3, castPictures: 3 }).find((row) => row.id === "identity")!.question;
    for (const word of ["tail", "fins", "goggles", "weapon"]) expect(asked).toContain(word);
  });
});
