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

/** A fight with none of the usual verbs in it: each blow is its limb, its path and where it lands. */
const MOVE_BY_MOVE = `Two brothers settle it.

EXT. SCRAPYARD - DUSK (12s)
Kofi comes at Yaw low between the wrecks.
His shoulder goes into Yaw's stomach and carries him back onto a bonnet.
Yaw's elbow comes down on his neck.
He puts a knee into Kofi's ribs, and then another.
KOFI: "You sold it."
Kofi gets a hand in his collar and hurls him across the roof of a van.

EXT. SCRAPYARD - CONTINUOUS (12s)
Yaw's boot lands in his chest before he can follow.
Kofi hits him in the jaw, and Yaw sits down in the mud.
Rain starts. Kofi holds out a hand.`;

/** Limbs, falls and people thrown about, and nobody fighting. */
const NO_FIGHTS = {
  tango: `INT. DANCE HALL - NIGHT (14s)
He holds out a hand and she takes it.
Her heel goes between his feet and out again.
He turns her under his arm and her back lands on his chest.
Her knee goes along his side, and he drops her almost to the floor.
He lifts her off her feet and spins her once.
He throws her across the floor and she comes back along the same line.
She stops with her forehead on his shoulder.
The band stops. Neither of them lets go.`,
  storm: `EXT. FISHING BOAT - NIGHT (10s)
A wave as high as a house breaks over the bow.
It throws Marcus across the deck and his shoulder goes into the rail.
Ines crawls to him along a rope.
INES: "Give me your hand!"
The next wave hits her in the back and sends her sliding to the edge.
Marcus throws himself flat and catches her wrist.
He drags her inside.
Water is coming in through the floor.`,
  goal: `EXT. PITCH - DAY (12s)
Tunde takes the ball on his chest and turns the defender.
A tackle sends him sprawling across the touchline.
He gets up and wins it back with his heel.
It hits the keeper on the shoulder and spins into the air.
Bola leaps, and the ball lands on his forehead.
His header goes into the back of the net.
Two team mates knock him over, and everyone piles on.`,
};

describe("a film that is a fight, by its own words", () => {
  it("is read from a script that shows one, whatever it is called", () => {
    expect(readsAsFight(DUEL)).toBe(true);
    expect(readsAsFight(DUEL.replace(/fight for/, "meet at"))).toBe(true);
  });
  it("is read from one told move by move, with no verb for the blow", () => {
    expect(blowsIn(MOVE_BY_MOVE).blows).toBeGreaterThanOrEqual(5);
    expect(readsAsFight(MOVE_BY_MOVE)).toBe(true);
    for (const [name, text] of Object.entries(NO_FIGHTS)) expect(readsAsFight(text), name).toBe(false);
    // A landing on nobody is no blow.
    expect(blowsIn("The header goes into the back of the net. His boot lands in the side netting. He puts a hand on her shoulder.").blows).toBe(0);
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
  it("says of itself how it is shot, and a fight's way is a fight's alone", () => {
    expect(GENRES.filter((row) => !row.craft)).toEqual([]);
    expect(new Set(GENRES.map((row) => row.craft!.id)).size).toBe(GENRES.length);
    expect(GENRES.filter((row) => row.craft!.fast).map((row) => row.id)).toEqual(["action"]);
    expect(genreCraft(null)).toBeNull();
  });
});
