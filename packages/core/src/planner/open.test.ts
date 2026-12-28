import { describe, expect, it } from "vitest";
import { NOBODY_YET_LINE, openingCast, openingCastLine, sharedSpots, withSpotsApart } from "./open.js";

/** The six openings of a heist plan as it was saved, and the people each shot lists. */
const CAST = ["Marella", "Grim", "Volt"];
const OPENINGS: ReadonlyArray<{ opening: string; cast: readonly string[] }> = [
  { opening: "Storm sea at night, the sky-fortress hangs over black waves with searchlights sweeping, an airship hovers above, hull empty of figures", cast: CAST },
  { opening: "Narrow corridor, red laser grid fills the frame, Marella stands at the far left edge poised to move, Grim stands frame-right with plasma blade drawn", cast: CAST },
  { opening: "Wide corridor, emergency lights, Volt stands frame-left with shoulder cannon raised, Grim centre with blade ready, Marella frame-right in fighting stance, four guard drones descending from above", cast: CAST },
  { opening: "Circular vault, heavy sealed door intact, Volt stands frame-left with fist drawn back, Marella behind Volt, the blue glow of the Pearl visible through the door seam", cast: ["Marella", "Volt"] },
  { opening: "Large fortress bay, red alarm lights spinning, ceiling hatch closed, Grim stands frame-left, Marella frame-left, Volt frame-right, all looking up", cast: CAST },
  { opening: "Hull exterior at dawn, golden sky over the sea, the fortress intact behind, Volt and Grim stand frame-left at the hull edge, Marella frame-right, airship approaching in the distance", cast: CAST },
];

describe("who is in a shot's first frame", () => {
  it("read from the six saved openings: the corridor shot starts without Volt, and an opening that names nobody says nothing", () => {
    expect(OPENINGS.map((row) => openingCast({ openState: row.opening }, row.cast))).toEqual([
      null,
      ["Marella", "Grim"],
      ["Marella", "Grim", "Volt"],
      ["Marella", "Volt"],
      ["Marella", "Grim", "Volt"],
      ["Marella", "Grim", "Volt"],
    ]);
  });

  it("the planner's own list wins: an empty one says the hull is empty, and nobody the opening names is ever left out", () => {
    expect(openingCast({ openState: OPENINGS[0]!.opening, openPeople: [] }, CAST)).toEqual([]);
    expect(openingCast({ openState: OPENINGS[1]!.opening, openPeople: ["marella", "GRIM"] }, CAST)).toEqual(["Marella", "Grim"]);
    // A list that forgot someone the opening itself puts in frame.
    expect(openingCast({ openState: "Maya stands at the counter, bottle in hand", openPeople: [] }, ["Maya"])).toEqual(["Maya"]);
  });

  it("with no opening, or one that speaks of people as a group, everyone the shot lists is taken to be there, as before", () => {
    expect(openingCast({}, CAST)).toBeNull();
    expect(openingCast({ openState: "The hull at dawn, the three running toward its edge, Marella in front" }, CAST)).toBeNull();
    expect(openingCast({ openState: "A kitchen at dawn, she stands at the counter" }, ["Maya"])).toBeNull();
  });

  it("the picture's cast line names only who is there, or says nobody is yet", () => {
    expect(openingCastLine(["Marella", "Grim"])).toBe("People in frame are limited to Marella and Grim (at most two people).");
    expect(openingCastLine(["Maya"])).toBe("People in frame are limited to Maya (at most one person).");
    expect(openingCastLine([])).toBe(NOBODY_YET_LINE);
  });
});

describe("two people an opening puts on one spot", () => {
  it("found in the opening that came back as one fused figure, and in none of the four that stand apart or say how they stand", () => {
    expect(OPENINGS.map((row) => sharedSpots(row.opening, row.cast))).toEqual([[], [], [], [], [["Grim", "Marella"]], [["Volt", "Grim"]]]);
  });

  it("two people one clause puts in two places are apart already, so nothing is added", () => {
    for (const opening of [
      "Volt stands left, Grim center and Marella right at the hull edge; the damaged fortress rises intact behind them",
      "Volt crouches frame-left and Grim kneels center; Marella descends toward frame-right with feet together",
      "Marella stands center with her open hand beneath the Pearl; Volt waits left by the fallen door and Grim stands right",
      "On the left Grim and on the right Marella brace against the wind",
      "Just left of centre Grim gives ground in a crouch. Just right of centre Marella drives at him",
    ]) expect(withSpotsApart(opening, CAST), opening).toBe(opening);
    // One place for both, written after them or before them, is still one place.
    expect(sharedSpots("Grim and Marella wait frame-left", CAST)).toEqual([["Grim", "Marella"]]);
    expect(sharedSpots("At frame-left Marella and Grim wait", CAST)).toEqual([["Marella", "Grim"]]);
  });
  it("they are told apart, one nearer to us than the other and never in a row; the planner's own words stay, and an opening with no such pair is unchanged", () => {
    expect(withSpotsApart(OPENINGS[4]!.opening, CAST, true)).toBe(`${OPENINGS[4]!.opening}, Grim nearer to us and Marella further back, with clear space between them`);
    // In a photo of somebody's own, or an ad, people stand as people stand for a picture.
    expect(withSpotsApart(OPENINGS[4]!.opening, CAST)).toBe(`${OPENINGS[4]!.opening}, Grim and Marella side by side with clear space between them`);
    for (const row of OPENINGS.slice(0, 4)) expect(withSpotsApart(row.opening, row.cast)).toBe(row.opening);
    // Once told, the opening reads as related and is not told again.
    for (const inDepth of [true, false]) { const told = withSpotsApart(OPENINGS[4]!.opening, CAST, inDepth); expect(withSpotsApart(told, CAST, inDepth)).toBe(told); }
    // Three on one spot: the first of them nearest.
    expect(withSpotsApart("Grim, Marella and Volt frame-left", ["Marella", "Volt"], true)).toContain("Marella nearer to us and Volt further back");
  });
  it("words that say who is nearer, or that they hold each other, are never said over", () => {
    for (const opening of ["Far back at frame-left Grim crouches with his phone raised; Marella at frame-left, nearest, lands hard", "Grim frame-left, farther off, and Marella frame-left with her back to us", "Grim and Marella stand in the middle of the photo, arms round each other", "Grim and Marella walk frame-left, hand in hand"]) for (const inDepth of [true, false]) expect(withSpotsApart(opening, CAST, inDepth), opening).toBe(opening);
  });

  it("a pair the opening already relates is left alone, whatever the side", () => {
    expect(sharedSpots("Maya stands frame-left beside Tom", ["Maya", "Tom"])).toEqual([]);
    expect(sharedSpots("Maya frame-left. Tom frame-right", ["Maya", "Tom"])).toEqual([]);
    expect(sharedSpots("Maya in the foreground, Tom in the foreground", ["Maya", "Tom"])).toEqual([["Maya", "Tom"]]);
  });
});
