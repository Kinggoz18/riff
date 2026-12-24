import { describe, expect, it } from "vitest";
import { blowsIn, readsAsFight } from "./fight.js";
import { GENRES, genreCraft } from "./genres.js";

const DUEL = `THE LAST GATE
A knight and a stone giant fight for the gate. Dark and heavy.
The KNIGHT is tall, in dented steel. The GIANT is grey rock with moss on its shoulders.

EXT. GATE - DUSK (10s)
The giant swings its fist.
The knight ducks under it and slashes the giant's knee.
KNIGHT: "You are slow."
The giant kicks him through a wall.

EXT. COURTYARD - CONTINUOUS (12s)
The knight climbs out of the rubble.
He charges.
The giant blocks the blade with its forearm.
The sword shatters. An explosion of splinters.
GIANT: "And you are small."`;

const DINNER = `INT. DINING ROOM - NIGHT
Two sisters sit at a long table. A ring lies between them.
ANNA: "Mother wanted me to have it."
Beth slams her glass down.
BETH: "You always say that."
Anna takes the ring and puts it in her pocket.
Rain runs down the window.
Beth laughs, then stops.
Nobody speaks.
The clock strikes nine.`;

describe("a film that is a fight, by its own words", () => {
  it("is read from a script that shows one, whatever it is called", () => {
    expect(readsAsFight(DUEL)).toBe(true);
    expect(readsAsFight(DUEL.replace(/fight for/, "meet at"))).toBe(true);
  });
  it("is read from an idea that says so", () => {
    for (const idea of ["Two samurai duel on a frozen lake at dawn.", "A ninja fights three masked guards on a rooftop in the rain.", "A knight battles a dragon inside a burning cathedral."]) expect(readsAsFight(idea), idea).toBe(true);
  });
  it("is not read into a quarrel, a figure of speech or one hard moment", () => {
    for (const idea of ["Two sisters fight over their mother's ring at dinner.", "A comic short about one man's battle with the flu.", "A food fight breaks out in a school canteen.", "Waves crash into the pier as an old man closes his shop.", "A dancer chases her dream in the big city.", "A 20 second ad for boxing gloves: a boxer trains alone and punches the bag.", "A couple's quiet last breakfast. She slams the door and he sits there.", "A car chase through a neon city, ending in a jump over the river."]) expect(readsAsFight(idea), idea).toBe(false);
    expect(readsAsFight(DINNER)).toBe(false);
  });
  it("is not read into a penalty shoot-out, or into words that say there is none", () => {
    for (const idea of ["Penalty shootout, last kick, rain.", "Zombies, but nobody fights: a family has to reach the van without a sound."]) expect(readsAsFight(idea), idea).toBe(false);
  });
  it("reads what happens and not what people say", () => {
    expect(blowsIn('She sits. MARA: "I will punch you, kick you and throw you out."').blows).toBe(0);
  });
});

describe("a genre", () => {
  it("is asked something of its own only for action and a commercial", () => {
    expect(GENRES.filter((row) => row.craft).map((row) => row.id)).toEqual(["action", "commercial"]);
    expect(genreCraft("drama")).toBeNull();
    expect(genreCraft(null)).toBeNull();
  });
});
