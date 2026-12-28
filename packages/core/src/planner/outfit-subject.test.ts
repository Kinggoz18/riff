import { describe, expect, it } from "vitest";
import { compileShot } from "../harness/compile.js";
import { emptyMemory, parseMemory } from "../harness/memory.js";
import { namesOwnOutfit, outfitNeed, outfitOf, withOwnOutfit } from "./outfit.js";
import { briefSubject, showsSubject, subjectProblem, subjectShots, withSubjectSeen } from "./subject.js";

const memory = parseMemory({ ...emptyMemory(), cast: [{ id: "c1", name: "Oksana", kind: "person", description: "woman, 50s, short grey-streaked hair", pin: "named", references: [], wardrobe: "sage-green utility jacket over simple top, dark jeans" }] });
const sent = (userText: string) => compileShot({ userText, memory, room: 2000 }).prompt;

describe("the cast outfit is the default, not an override", () => {
  it("tells a shot that calls for other clothes from one that only stands near the place", () => {
    expect(outfitNeed("Oksana swims front crawl across the pool, her strokes steady.")).toMatchObject({ kind: "swim", wear: "swimwear" });
    expect(outfitNeed("Oksana stands at the edge of an outdoor public pool at dawn, talking to camera.")).toBeNull();
    expect(outfitNeed("Maya is asleep under the covers as the alarm rings.")).toMatchObject({ kind: "sleep" });
    expect(outfitNeed("Tomi takes a shower, steam on the glass.")).toMatchObject({ kind: "wash" });
    expect(outfitNeed("Ada lifts weights at the gym.")).toMatchObject({ kind: "sport" });
    expect(outfitNeed("Kemi walks down the aisle at her wedding.")).toMatchObject({ kind: "formal" });
    // What someone says is not what they do.
    expect(outfitNeed('Oksana says: "I swim every morning."')).toBeNull();
    expect(outfitNeed("Oksana walks through a thrift shop.")).toBeNull();
  });
  it("the swim shot names its own outfit when the plan is made, and one that already does is left alone", () => {
    expect(withOwnOutfit("Oksana swims front crawl across the pool.", [{ name: "Oksana" }])).toBe("Oksana swims front crawl across the pool. Oksana wears swimwear in this shot, not the usual clothes.");
    const own = "Oksana swims front crawl across the pool in a navy swimsuit and cap.";
    expect(namesOwnOutfit(own, outfitNeed(own)!)).toBe(true);
    expect(withOwnOutfit(own, [{ name: "Oksana" }])).toBe(own);
    expect(withOwnOutfit("Oksana walks through a thrift shop.", [{ name: "Oksana" }])).toBe("Oksana walks through a thrift shop.");
  });
  it("what is sent: the saved outfit goes with an ordinary shot and never with a swim, old plan or new", () => {
    expect(sent("Oksana walks through a thrift shop.")).toContain("Oksana wears sage-green utility jacket over simple top, dark jeans.");
    // A plan saved before the rule: the shot names nothing, so the send does.
    const swim = sent("Oksana swims front crawl across the pool, her strokes steady.");
    expect(swim).not.toContain("utility jacket");
    expect(swim).toContain("Oksana wears swimwear in this shot, not the usual clothes.");
    // A shot that names its own: nothing is added.
    const own = sent("Oksana swims front crawl across the pool in a navy swimsuit.");
    expect(own).not.toContain("utility jacket");
    expect(own).not.toContain("wears swimwear");
  });
});

describe("only the person who does it changes clothes", () => {
  const emeka = { name: "Emeka", wears: "man, mid 30s, neat side parting, faded navy T-shirt and grey sleep trousers" };
  const maya = { name: "Maya", wears: "girl, 7, dark hair in two puff buns, yellow cotton pyjamas" };
  const BEDSIDE = "Emeka stands frame-left with a tall stack of bedtime books while Maya sits upright under the blanket frame-right, watching him.";
  const changes = (words: string, people: Array<{ name: string; wears?: string }>) => people.filter((person) => outfitOf(words, person, people)).map((person) => person.name);
  it("someone standing by the bed keeps their clothes, and so does someone already dressed for it", () => {
    expect(changes(BEDSIDE, [emeka, maya])).toEqual([]);
    expect(withOwnOutfit(BEDSIDE, [emeka, maya])).toBe(BEDSIDE);
    const daytime = [{ name: "Emeka", wears: "man, 30s, white shirt" }, { name: "Maya", wears: "girl, 7, red raincoat" }];
    expect(changes(BEDSIDE, daytime)).toEqual(["Maya"]);
    expect(withOwnOutfit(BEDSIDE, daytime)).toBe(`${BEDSIDE} Maya wears sleepwear in this shot, not the usual clothes.`);
  });
  it("reads who does it: joined names, a pronoun, the one it opens on; and everyone when nobody is named", () => {
    const ada = { name: "Ada", wears: "woman, 30s, yellow coat" }, tom = { name: "Tom", wears: "man, 40s, tweed jacket" };
    expect(changes("Ada and Tom swim to the ladder.", [ada, tom])).toEqual(["Ada", "Tom"]);
    expect(changes("Tom watches from the deck while Ada swims to the ladder.", [ada, tom])).toEqual(["Ada"]);
    expect(changes("Ada looks at Tom. She climbs into bed.", [ada, tom])).toEqual(["Ada"]);
    expect(changes("Ada looks at Tom as he takes a shower.", [ada, tom])).toEqual(["Tom"]);
    expect(changes("Asleep in the chair, Tom snores as Ada reads.", [ada, tom])).toEqual(["Tom"]);
    // One of two is named: the other is not in the water with her. With nobody named, it may be anyone.
    expect(changes("Ada swims front crawl across the pool.", [ada, tom])).toEqual(["Ada"]);
    expect(changes("Two people swim front crawl across the pool.", [ada, tom])).toEqual(["Ada", "Tom"]);
    expect(changes("Tom counts, Ada nods, and they both lift weights.", [ada, tom])).toEqual(["Ada", "Tom"]);
    // An occasion is everyone's.
    expect(changes("Ada takes Tom's arm at the wedding.", [ada, tom])).toEqual(["Ada", "Tom"]);
    expect(changes("Ada takes Tom's arm at the wedding.", [ada, { name: "Tom", wears: "man, 40s, navy suit" }])).toEqual(["Ada"]);
  });
  it("the same words said of a thing, or of someone in a hurry, change nobody's clothes", () => {
    for (const words of [
      "Grim swings the blade down through the laser grid, sparks showering from the cut beams.",
      "Marco and Lisa stand between the trucks, golden hour light bathing the entire scene.",
      "The blast showers the deck with glass as Ada ducks.",
      "Ada sprints across the rooftop as the tower falls.",
      "The three sprint toward the hull edge as debris flies past them.",
      "Tom jogs over to the counter.",
      "Tom carries two boxes into the hall.",
      "Volt hangs above the deck with fists tucked in.",
      "Tom stares at the ball on the pitch.",
      "The city sleeps as Ada walks home.",
      "A boat rocks in the water behind Ada.",
      "Ada works out the sum on the board.",
      "Tom hides the jar under the blanket.",
      "Ada walks down the aisle with a full trolley.",
      "Sleeping bags line the wall. Ada and Tom wait.",
    ]) expect(outfitNeed(words), words).toBeNull();
    // A person who really does it still changes.
    for (const [words, kind] of [["Ada showers, then dries her hair.", "wash"], ["Ada jogs along the river at dawn.", "sport"], ["She slowly wakes up.", "sleep"], ["Ada drops her bag and swims to the ladder.", "swim"], ["Tom floats in the lake.", "swim"], ["Tom stands waist-deep in the pool.", "swim"], ["The children play in the sea.", "swim"], ["Ada dances at the charity ball.", "formal"]] as const) expect(outfitNeed(words)?.kind, words).toBe(kind);
  });
  it("somebody who stands in the water keeps their clothes, and so does whoever is dressed for work or the weather", () => {
    const crew = { name: "Otto", wears: "elderly man, soaked dark turnout coat, battered helmet" }, ada = { name: "Ada", wears: "woman, 30, blue summer dress" };
    for (const words of ["Otto stands waist-deep in the water and lifts one end of a beam.", "Ada is knee-deep in the sea, her shoes in her hand.", "Otto, chest-deep in the river, holds the rope."]) { expect(changes(words, [crew, ada]), words).toEqual([]); expect(outfitNeed(words), words).toBeNull(); }
    // Told to swim, he swims in what he came in; she did not come to work.
    expect(changes("Otto swims to the car.", [crew, ada])).toEqual([]); expect(changes("Ada swims to the car.", [crew, ada])).toEqual(["Ada"]);
    expect(changes("Otto and Ada swim to the car.", [crew, ada])).toEqual(["Ada"]);
    // At a pool he is off duty, and in bed as well.
    expect(changes("Otto swims front crawl across the pool.", [crew, ada])).toEqual(["Otto"]); expect(changes("Otto lies in bed.", [crew, ada])).toEqual(["Otto"]);
  });
  it("a stranger who sleeps on the bus changes nobody's clothes, and neither does the one who spoke last", () => {
    const eli = { name: "Eli", wears: "man, 22, brown canvas jacket" }, mara = { name: "Mara", wears: "woman, 50s, green jacket" };
    for (const words of [
      "Eli waits by the door while a woman sleeps against the window.",
      "Mara pulls the brake. Behind her two boys sleep, and Eli looks down the road.",
      'Eli draws his hand back. ELI (quiet): "Not tonight."\n[6-8s] Inside the bus, an old man pats his coat, a woman sleeps against the window.',
      'MARA (tired): "You getting on?" [2-4s] Close: a small girl is asleep on the back seat.',
    ]) { expect(changes(words, [eli, mara]), words).toEqual([]); expect(withOwnOutfit(words, [eli, mara]), words).toBe(words); }
    // Told of them, or of them and somebody else, it is still theirs.
    expect(changes("Eli sleeps against the window while a woman reads.", [eli, mara])).toEqual(["Eli"]); expect(changes("Eli and a friend swim to the ladder.", [eli, mara])).toEqual(["Eli"]);
    expect(changes('Eli shouts "Wait!" and swims to the ladder.', [eli, mara])).toEqual(["Eli"]); expect(changes('ELI: "Not tonight." Mara gets out of bed.', [eli, mara])).toEqual(["Mara"]);
  });
  it("someone who wades keeps their clothes on, and a pronoun is never the wrong person's", () => {
    const grandpa = { name: "Ivo", wears: "the white-bearded man: white beard, blue cap, green jacket, brown trousers" };
    const words = "The Girl stands up to her knees in the pond. Behind her Ivo comes to the edge of the water. She wades out to him, laughing.";
    expect(changes(words, [grandpa, { name: "Girl" }])).toEqual([]);
    expect(withOwnOutfit(words, [grandpa, { name: "Girl" }])).toBe(words);
    // Nothing is said of how the girl looks, so "she" is read from her name, and never lands on the man beside her.
    expect(changes("The Girl looks at Ivo. She swims to the ladder.", [grandpa, { name: "Girl" }])).toEqual(["Girl"]);
    expect(changes("Sam looks at Ivo. She swims to the ladder.", [grandpa, { name: "Sam" }])).toEqual(["Sam"]);
    expect(changes("Ivo stands by the pool. She swims to the ladder.", [grandpa])).toEqual([]);
  });
  it("what is sent keeps each person's own clothes, and a plan saved with the old line still wears what it says", () => {
    const night = parseMemory({ ...emptyMemory(), cast: [
      { id: "c1", name: "Emeka", kind: "person", description: "man, mid 30s", pin: "named", references: [], wardrobe: "faded navy T-shirt and grey sleep trousers" },
      { id: "c2", name: "Maya", kind: "person", description: "girl, 7", pin: "named", references: [], wardrobe: "yellow cotton pyjamas" },
    ] });
    const prompt = (userText: string) => compileShot({ userText, memory: night, room: 2000 }).prompt;
    expect(prompt(BEDSIDE)).toContain("Emeka wears faded navy T-shirt and grey sleep trousers.");
    expect(prompt(BEDSIDE)).toContain("Maya wears yellow cotton pyjamas.");
    expect(prompt(BEDSIDE)).not.toContain("sleepwear");
    const saved = prompt(`${BEDSIDE} Emeka and Maya wear sleepwear in this shot, not their usual clothes.`);
    expect(saved).not.toContain("faded navy T-shirt");
    expect(saved).not.toContain("yellow cotton pyjamas");
  });
});

describe("a film about a thing shows the thing", () => {
  const BRIEF = 'A "day in my life" vlog of a houseplant influencer who takes fame very seriously.';
  const SHOTS = [
    'Oksana stands at the edge of an outdoor public pool at dawn, holding her phone. Oksana says: "hydration routines are critical for my pothos collection"',
    'Oksana swims front crawl across the pool. Oksana says: "just like I water my monsteras every seven days"',
    "Oksana pushes through the glass door of a crowded thrift shop. Shelves packed with ceramics and glassware fill the background.",
    "Oksana stands at a crowded shelf, holding a ceramic planter in her right hand. She rotates the planter.",
    'Oksana sits in a red vinyl diner booth, a plate of food on the table. Oksana says: "I fertilize my snake plants every two weeks"',
    "Oksana pushes through the diner door and walks onto the dark sidewalk.",
  ];
  it("finds the thing a brief is about, and nothing in a brief about no thing", () => {
    expect(briefSubject(BRIEF)).toBe("houseplant");
    expect(briefSubject("A sneaker collector shows off the pair that got away")).toBe("sneaker");
    expect(briefSubject("A woman who collects vintage radios tidies her flat")).toBe("vintage radio");
    expect(briefSubject("A courier races a storm to deliver a ring")).toBeNull();
    expect(briefSubject("A fashion influencer walks through Lagos")).toBeNull();
    // Who owns or runs a place is a person in a place, not a film about a thing.
    expect(briefSubject("Two food truck owners fight over a recipe")).toBeNull();
    expect(briefSubject("Two rival houseplant influencers meet at a market")).toBe("houseplant");
  });
  it("a vlog plan: the plant is in what is said, and in one shot of six; that is named", () => {
    expect(showsSubject(SHOTS[0]!, "houseplant")).toBe(false);
    expect(subjectShots(SHOTS, "houseplant")).toEqual([4]);
    expect(subjectProblem(SHOTS, "houseplant")).toMatch(/about a houseplant, but only 1 of 6 shots show one/);
  });
  it("after the repair more than half the shots show it; the swim is passed over, and shots that show it are untouched", () => {
    const fixed = withSubjectSeen(SHOTS.map((prompt) => ({ prompt })), "houseplant", () => "Oksana");
    const now = fixed.shots.map((shot) => shot.prompt);
    expect(subjectShots(now, "houseplant").length).toBeGreaterThan(3);
    expect(subjectProblem(now, "houseplant")).toBeNull();
    expect(fixed.added).toEqual([1, 3, 5]);
    expect(now[1]).toBe(SHOTS[1]);
    expect(now[3]).toBe(SHOTS[3]);
    expect(now[0]).toBe(`${SHOTS[0]} A houseplant is with Oksana, clear in the frame.`);
    // Seen enough already, or no subject: the same shots come back.
    expect(withSubjectSeen(fixed.shots, "houseplant").added).toEqual([]);
    expect(withSubjectSeen(SHOTS.map((prompt) => ({ prompt })), null).added).toEqual([]);
  });
});
