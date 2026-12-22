import { describe, expect, it } from "vitest";
import { agreePronouns, pronounsDisagree, settlePeople, sexInShots, statedSex, withStatedSex } from "./person-sex.js";
import { drawPerson } from "./variety.js";

const OKSANA = "50s, fair skin with freckles, short grey-streaked hair, sage-green utility jacket over dark shirt, jeans";
const SHOTS = [
  'Oksana stands at the edge of an outdoor public pool at dawn, holding her phone as she speaks directly to camera. She gestures with her free hand.',
  "Oksana swims front crawl across the pool, her strokes steady and rhythmic. The camera follows alongside her from poolside.",
  "Oksana pushes through the glass door of a crowded thrift shop. She wears the same sage-green jacket, now dry.",
];

describe("a person in the cast always says what they read as, and the shots agree", () => {
  it("reads what a look states, and nothing where it states nothing", () => {
    expect(statedSex(OKSANA)).toBeNull();
    expect(statedSex("woman, 50s, fair skin")).toBe("woman");
    expect(statedSex("a tall man in his 30s with a beard")).toBe("man");
    expect(statedSex("teenage girl, braids, red hoodie")).toBe("woman");
    expect(statedSex("androgynous adult, shaved head, grey suit")).toBe("neutral");
    expect(statedSex("30s, short black hair, green bomber jacket")).toBeNull();
  });
  it("a look that says neither gains the word the shots already use for her, and nothing else changes", () => {
    expect(sexInShots("Oksana", ["Oksana"], SHOTS)).toBe("woman");
    const settled = settlePeople([{ name: "Oksana", look: OKSANA }], SHOTS.map((prompt) => ({ prompt })));
    expect(settled.people[0]!.look).toBe(`woman, ${OKSANA}`);
    expect(settled.stated).toEqual(["Oksana"]);
    expect(settled.agreed).toEqual([]);
    expect(settled.shots.map((shot) => shot.prompt)).toEqual(SHOTS);
  });
  it("with no evidence the look says person, an explicit neutral: never a guess from the name", () => {
    const settled = settlePeople([{ name: "Oksana", look: "50s, short grey hair" }], [{ prompt: "Oksana stands by a pool at dawn." }]);
    expect(settled.people[0]!.look).toBe("person, 50s, short grey hair");
    expect(statedSex(settled.people[0]!.look)).toBe("neutral");
    expect(withStatedSex("8-year-old, red raincoat", "woman")).toBe("girl, 8-year-old, red raincoat");
  });
  it("a shot that shows one person alone uses the pronouns their look calls for; spoken lines are never touched", () => {
    const shot = 'Marco lifts her cup and looks at herself in the window, then she says: "She told her mother."';
    expect(pronounsDisagree(shot, "man")).toBe(true);
    expect(agreePronouns(shot, "man")).toBe('Marco lifts his cup and looks at himself in the window, then he says: "She told her mother."');
    expect(agreePronouns("The crowd watches her as she bows; they cheer for her.", "man")).toBe("The crowd watches him as he bows; they cheer for him.");
    expect(agreePronouns("He wipes his hands and smiles to himself. The dog follows him.", "woman")).toBe("She wipes her hands and smiles to herself. The dog follows her.");
    expect(pronounsDisagree("Oksana waters her monstera.", "woman")).toBe(false);
    const settled = settlePeople([{ name: "Marco", look: "man, 40s, grey beard" }, { name: "Ada", look: "woman, 30s, yellow coat" }], [{ prompt: "Marco sets down her ladle." }, { prompt: "Ada hands Marco his ladle and she laughs." }]);
    expect(settled.shots[0]!.prompt).toBe("Marco sets down his ladle.");
    // Two people in the frame: whose pronoun it is cannot be told, so nothing is rewritten.
    expect(settled.shots[1]!.prompt).toBe("Ada hands Marco his ladle and she laughs.");
    expect(settled.agreed).toEqual([1]);
  });
  it("a shot that names one person and has another in it keeps its pronouns: they may be the other's", () => {
    const people = [{ name: "Tom", look: "man, 40s, grey beard" }, { name: "Ada", look: "woman, 30s, yellow coat" }];
    const shots = [
      { prompt: "Tom waits at the counter. She hands him the bag.", cast: ["Tom", "Ada"] },
      { prompt: "Tom buys a peach from an old woman, and she counts out his change.", cast: ["Tom"] },
      { prompt: "Tom sets down her ladle.", cast: ["Tom"] },
    ];
    const settled = settlePeople(people, shots);
    expect(settled.shots.map((shot) => shot.prompt)).toEqual([shots[0]!.prompt, shots[1]!.prompt, "Tom sets down his ladle."]);
    expect(settled.agreed).toEqual([3]);
  });
  it("someone the person added keeps their own words, and still sets the pronouns", () => {
    const settled = settlePeople([{ name: "The presenter", look: "", fixed: true }, { name: "Tomi", look: "a man in a red cap", fixed: true }], [{ prompt: "Tomi adjusts her cap." }, { prompt: "The presenter smiles." }]);
    expect(settled.people.map((row) => row.look)).toEqual(["", "a man in a red cap"]);
    expect(settled.stated).toEqual([]);
    expect(settled.shots[0]!.prompt).toBe("Tomi adjusts his cap.");
  });
  it("every person Riff draws for a plan says woman or man", () => {
    let seed = 1;
    const rand = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    for (let i = 0; i < 300; i += 1) { const drawn = drawPerson(rand); expect(statedSex(drawn.look), `${drawn.name}: ${drawn.look}`).toMatch(/^(woman|man)$/); }
  });
});

describe("an animal nobody listed is still not a person", () => {
  const settled = (look: string) => settlePeople([{ name: "Reed", look }], [{ prompt: "Reed waits by the water." }]).people[0]!.look;
  it("a beak, wings or a tail, and nothing human, say so", () => {
    for (const look of [
      "Grey heron standing on two long legs, with slate-grey wings, a white neck and a black crest",
      "heron, stands on two long legs with a narrow grey body and a yellow bill",
      "Barn owl, upright, cream feathers, round spectacles and a tweed waistcoat",
      "creature, a lonely grey sock with a hole in the toe",
      "A talking teapot with a chipped blue spout",
    ]) expect(settled(look), look).toBe(look);
  });
  it("a person stays one, in a feathered hat or a tailcoat", () => {
    for (const look of ["Late 20s, tan skin, feathered headdress, gold wings strapped to the back", "Tall and lean, white beard, a fur-lined coat with a long tail"]) expect(settled(look), look).toMatch(/^person/i);
    expect(settled("Tall and quiet, in a long grey coat")).toMatch(/^person/i);
  });
});
