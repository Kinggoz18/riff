import { describe, expect, it } from "vitest";
import { blowsIn, filmGenre, readsAsFight } from "./fight.js";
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
    for (const idea of ["Two samurai duel on a frozen lake at dawn.", "A ninja fights three masked guards on a rooftop in the rain.", "A knight battles a dragon inside a burning cathedral.", "A car chase through a neon city, ending in a jump over the river.", "A courier is chased through a market by a determined grandmother."]) expect(readsAsFight(idea), idea).toBe(true);
  });
  it("is not read into a quarrel, a figure of speech or one hard moment", () => {
    for (const idea of ["Two sisters fight over their mother's ring at dinner.", "A comic short about one man's battle with the flu.", "A food fight breaks out in a school canteen.", "Waves crash into the pier as an old man closes his shop.", "A dancer chases her dream in the big city.", "A 20 second ad for boxing gloves: a boxer trains alone and punches the bag.", "A couple's quiet last breakfast. She slams the door and he sits there."]) expect(readsAsFight(idea), idea).toBe(false);
    expect(readsAsFight(DINNER)).toBe(false);
  });
  it("reads what happens and not what people say", () => {
    expect(blowsIn('She sits. MARA: "I will punch you, kick you and throw you out."').blows).toBe(0);
  });
});

describe("the kind of story a film is made as", () => {
  it("is the person's own choice whenever they made one", () => {
    expect(filmGenre({ genre: "drama", script: { text: DUEL } })).toBe("drama");
    expect(filmGenre({ genre: "action", logline: "A quiet morning." })).toBe("action");
  });
  it("is action where the words plainly are, and left open everywhere else", () => {
    expect(filmGenre({ script: { text: DUEL }, logline: "" })).toBe("action");
    expect(filmGenre({ logline: "Two samurai duel on a frozen lake at dawn." })).toBe("action");
    expect(filmGenre({ logline: "A lighthouse keeper's daughter steals back the light from a sky whale." })).toBeNull();
    expect(filmGenre(null)).toBeNull();
  });
  it("is asked something of its own only for action", () => {
    expect(GENRES.filter((row) => row.craft).map((row) => row.id)).toEqual(["action"]);
    expect(genreCraft("drama")).toBeNull();
    expect(genreCraft(null)).toBeNull();
  });
});
