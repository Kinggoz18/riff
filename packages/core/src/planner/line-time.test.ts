import { describe, expect, it } from "vitest";
import { scriptLineSeconds } from "./line-time.js";
import { scriptLines } from "./script.js";

/** A scene as one shot, with the actions a planner counts in it. */
const shot = (prompt: string, beats: number, cast?: string[]) => ({ prompt, dialogue: scriptLines(prompt), beats: Array.from({ length: beats }, (_v, i) => `Beat ${i + 1}`), ...(cast ? { cast } : {}) });
const CLAY = { beatSec: 2 };

describe("the time a script's line needs", () => {
  it("someone on screen speaks once what is written before the line has happened", () => {
    const loaf = "Mara lifts a loaf out of the oven, as hard as a brick, and raps on it. It sounds like wood.\nMARA: I baked it a whole hour.";
    expect(scriptLineSeconds(shot(loaf, 2), CLAY)).toBe(7);
    // Only the knock is in this shot of it.
    expect(scriptLineSeconds(shot("It sounds like wood.\nMARA: I baked it a whole hour.", 1), CLAY)).toBe(5);
    // Said first, the line waits for nothing.
    expect(scriptLineSeconds(shot("MARA: I baked it a whole hour.\nMara raps on the loaf.", 1), CLAY)).toBe(3);
  });

  it("a voice that is only heard runs over the picture and needs its own length", () => {
    const words = "Mara opens the flour bin, then lifts it and tips it over the bowl. Nothing comes out.";
    expect(scriptLineSeconds(shot(`${words}\nNARRATOR: This morning, Mara ran out of flour.`, 3), CLAY)).toBe(3);
    expect(scriptLineSeconds(shot(`${words}\nMARA (V.O.): This morning, I ran out of flour.`, 3), CLAY)).toBe(3);
    // Someone the shot does not show is heard too.
    expect(scriptLineSeconds(shot(`${words}\nNEIGHBOUR: Mara, are you there?`, 3, ["Mara"]), CLAY)).toBe(2);
    expect(scriptLineSeconds(shot(`${words}\nNEIGHBOUR: Mara, are you there?`, 3, ["Mara", "Neighbour"]), CLAY)).toBe(6);
    expect(scriptLineSeconds(shot(`${words}\nNEIGHBOUR: Mara, are you there?`, 3, ["Mara", "The old Neighbour"]), CLAY)).toBe(6);
  });

  it("in a film whose whole length the writer gave, a line waits for one action and the others play under it", () => {
    const land = shot('Volt lands first and cracks the plating. Grim rolls out of the landing. Marella lands lightly. MARELLA: "Ninety seconds before the tide turns. Don\'t be late."', 3);
    expect(scriptLineSeconds(land)).toBe(8);
    expect(scriptLineSeconds(land, { held: true })).toBe(5);
  });

  it("fits what a finished clip was measured to take: two lines after five things happen, over by 10.8 of its 12 seconds", () => {
    const seat = "A small bar. Rain on the window. OTTO sits by the door with a parcel on the stool beside him. RUTH stops at the counter. She folds her umbrella.\nRUTH: Is this stool free?\nOTTO: He was just leaving.";
    const seconds = scriptLineSeconds(shot(seat, 5));
    expect(seconds).toBeGreaterThanOrEqual(11);
    expect(seconds).toBeLessThanOrEqual(12);
  });

  it("asks for nothing where nobody speaks, and follows the voice's own pace once it is known", () => {
    expect(scriptLineSeconds(shot("Mara smiles at the loaf.", 1))).toBe(0);
    const long = "NARRATOR: You can't hurry bread. You sit down, and it comes.";
    expect(scriptLineSeconds(shot(long, 0))).toBe(4);
    expect(scriptLineSeconds(shot(long, 0), { pace: 2 })).toBe(6);
  });
});
