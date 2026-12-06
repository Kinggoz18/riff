import { describe, expect, it } from "vitest";
import { compileShot } from "../harness/compile.js";
import { emptyMemory, parseMemory } from "../harness/memory.js";
import { namesOwnOutfit, outfitNeed, withOwnOutfit } from "./outfit.js";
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
    expect(withOwnOutfit("Oksana swims front crawl across the pool.", ["Oksana"])).toBe("Oksana swims front crawl across the pool. Oksana wears swimwear in this shot, not the usual clothes.");
    const own = "Oksana swims front crawl across the pool in a navy swimsuit and cap.";
    expect(namesOwnOutfit(own, outfitNeed(own)!)).toBe(true);
    expect(withOwnOutfit(own, ["Oksana"])).toBe(own);
    expect(withOwnOutfit("Oksana walks through a thrift shop.", ["Oksana"])).toBe("Oksana walks through a thrift shop.");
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
    expect(now[0]).toBe(`${SHOTS[0]} Oksana has a houseplant with them, clear in the frame.`);
    // Seen enough already, or no subject: the same shots come back.
    expect(withSubjectSeen(fixed.shots, "houseplant").added).toEqual([]);
    expect(withSubjectSeen(SHOTS.map((prompt) => ({ prompt })), null).added).toEqual([]);
  });
});
