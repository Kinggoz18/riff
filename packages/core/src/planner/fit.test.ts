import { describe, expect, it } from "vitest";
import { fitAngles, fitPrompt } from "./fit.js";

const scene = [
  "**STYLE:** Bold shadows. Sharp linework. Cyan and cobalt. Orange impact light. Dense particles. Water splashes. Keep it natural.",
  "**ACTION:** A lunges at B. They collide over the water.",
  "**CONTINUITY:** Continue from the last frame. Keep the costumes. Keep the geography. Keep the lighting. Keep the eyelines. Do not teleport anyone.",
  "**NEGATIVE:** " + Array.from({ length: 40 }, (_, i) => `flaw number ${i}`).join(", ") + ".",
  "Ends with: Both are locked in contact.",
  "People in frame are limited to Kai and Ren (at most two people).",
].join("\n");

describe("fitPrompt", () => {
  it("leaves a prompt that fits alone", () => {
    expect(fitPrompt("A short shot.", 500)).toBe("A short shot.");
  });

  it("shortens to fit and keeps the opening line, the ending and the cast line", () => {
    const out = fitPrompt(scene, 600);
    expect(out.length).toBeLessThanOrEqual(600);
    expect(out.startsWith("**STYLE:** Bold shadows.")).toBe(true);
    expect(out).toContain("Ends with: Both are locked in contact.");
    expect(out).toContain("People in frame are limited to Kai and Ren");
  });

  it("fits any layout, including plain text with no labels", () => {
    const plain = Array.from({ length: 80 }, (_, i) => `Sentence ${i} of a long paragraph.`).join(" ");
    const out = fitPrompt(plain, 300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.startsWith("Sentence 0")).toBe(true);
  });

  it("cuts style, continuity and avoid lines before it touches the action", () => {
    const action = "**ACTION:** Naruto sprints across the river. A long white wake follows each step. Sasuke leaps in from the left.";
    const out = fitPrompt([ "Opening line.", action, scene.split("\n")[0]!, scene.split("\n")[2]!, scene.split("\n")[3]!, "Ends with: They cross." ].join("\n"), 260);
    expect(out.length).toBeLessThanOrEqual(260);
    expect(out).toContain(action);
    expect(out).toContain("Ends with: They cross.");
    expect(out).not.toContain("flaw number 39");
  });

  it("keeps the Motion line", () => {
    const out = fitPrompt(["Opening.", scene.split("\n")[3]!, "Motion: He sprints left to right, wake behind each step.", "Ends with: They cross."].join("\n"), 200);
    expect(out).toContain("Motion: He sprints left to right");
  });
});

import { fitDurationToModel } from "./fit.js";

describe("fitDurationToModel", () => {
  it("raises a short shot to the model's floor and caps a long one", () => {
    expect(fitDurationToModel(2, { min: 4, max: 15, durations: [] })).toBe(4);
    expect(fitDurationToModel(20, { min: 4, max: 15, durations: [] })).toBe(15);
    expect(fitDurationToModel(6, { min: 4, max: 15, durations: [] })).toBe(6);
  });

  it("moves onto a listed length and leaves a wanted length alone when nothing is listed", () => {
    expect(fitDurationToModel(5, { min: null, max: null, durations: [4, 6, 8] })).toBe(6);
    expect(fitDurationToModel(9, { min: null, max: null, durations: [4, 6, 8] })).toBe(8);
    expect(fitDurationToModel(3, { min: null, max: null, durations: [] })).toBe(3);
  });
});

describe("a shot told angle by angle", () => {
  const WORDS = "What happens, in short: Maya digs odd socks out of a basket. She clips a pair together. She throws them in the machine.";
  const OPENS = "Opens with: Maya's face frame-left. One arm out of frame holding the camera.";
  const LIST = 'It is cut between these camera angles, each at its second: [0-2s] Medium close-up, held at arm\'s length: Maya drags socks into the frame. Her eyes go from them to the lens. MAYA: "Okay so these have no partner. Eleven." The voice carries on over the next angle. [2-3.3s] Close-up: Her fingers snap a clip over two socks. They fly at the drum. [3.3-6s] Medium shot: The drum turns and she elbows the light off.';
  const AFTER = "Setting: A utility room. Props: a basket. Mood: playful.";
  const shot = `${WORDS} ${OPENS} ${LIST}\n${AFTER}`;
  const angles = (text: string) => [...text.matchAll(/\[[\d.]+-[\d.]+s\]/g)].length;
  it("loses what it says twice first, then what its picture shows, and never an angle", () => {
    expect(fitPrompt(shot, shot.length)).toBe(shot);
    const shorter = fitPrompt(shot, shot.length - 20);
    expect(shorter).toContain("What happens, in short: Maya digs odd socks out of a basket. She clips a pair together. Opens with:");
    const list = fitPrompt(shot, LIST.length + AFTER.length + 1);
    expect(list).toBe(`${LIST}\n${AFTER}`);
    expect(fitPrompt(shot, LIST.length + 30)).toBe(`${LIST}\nSetting: A utility room.`);
  });
  it("shortens the longest angle when nothing else is left, and keeps every line and every angle's first sentence", () => {
    const tight = fitPrompt(shot, 330);
    expect(tight.length).toBeLessThanOrEqual(330);
    expect(angles(tight)).toBe(3);
    expect(tight).toContain('MAYA: "Okay so these have no partner. Eleven."');
    expect(tight).toContain("The drum turns and she elbows the light off.");
    expect(tight).not.toMatch(/The voice carries on|They fly at the drum|What happens, in short|Opens with/);
  });
  it("lets a long sentence give up its last clauses before any angle goes, so the clip still ends on its last one", () => {
    const play = (i: number) => `[${i}-${i + 1}s] Wide shot, racing along the sideline, half a step late and catching up: Player ${i} bursts past the guard, runs the ball down in three hard strides, flings it ahead, still off balance.`;
    const nine = `It is cut between these camera angles, each at its second: ${Array.from({ length: 8 }, (_row, i) => play(i)).join(" ")} [8-9s] Extreme close-up: The ball drops through the net. DEZ: "Yes, and that, my friends, is how it is done!"`;
    const tight = fitPrompt(nine, 1300);
    expect(tight.length).toBeLessThanOrEqual(1300);
    expect(angles(tight)).toBe(9);
    for (let i = 0; i < 8; i += 1) expect(tight).toContain(`Wide shot, racing along the sideline: Player ${i} bursts past the guard`);
    expect(tight).toContain('The ball drops through the net. DEZ: "Yes, and that, my friends, is how it is done!"');
  });
  it("never leaves an angle without what happens in it: an aside goes before the action does", () => {
    const hand = "Close-up, his own view, swinging down to the table: His hand, navy T-shirt at the edge of the frame, stands the lamp on the bare wood where the others were and nudges it straight.";
    expect(fitAngles([hand], 150)).toEqual(["Close-up, his own view: His hand stands the lamp on the bare wood where the others were and nudges it straight."]);
    const man = "Medium shot, propped on a shelf: The bearded man, the glass storm lamp hugged in one arm, grabs the moon globe off the crowded table, goes eye to eye with it and drops it in the basket.";
    expect(fitAngles([man], 150)).toEqual(["Medium shot, propped on a shelf: The bearded man grabs the moon globe off the crowded table, goes eye to eye with it and drops it in the basket."]);
    expect(fitAngles([man], 110)).toEqual(["Medium shot, propped on a shelf: The bearded man grabs the moon globe off the crowded table."]);
    // How big a body is in the frame is said once before where the camera is goes.
    expect(fitAngles(["Full shot, whole bodies filling the height of the frame, racing right beside her: Ada drives down the wing, the ball a stride ahead."], 120)).toEqual(["Full shot, racing right beside her: Ada drives down the wing, the ball a stride ahead."]);
    // Three things done one after the other are no aside.
    const lands = "Wide shot, low under the net: Dez drops, lands heavy with one hand on the boards, staggers up roaring, chest pumping hard.";
    expect(fitAngles([lands], 105)).toEqual(["Wide shot, low under the net: Dez drops, lands heavy with one hand on the boards, staggers up roaring."]);
  });
  it("takes inches for no quotation, and lets how a line is said go before anything that is said", () => {
    const desk = 'Medium shot: A hand swings the 27" screen out over the keyboard. It turns without a sound. A narrator\'s voice (dry, steady), heard off screen, says, close, with a smile: "Push it away. Pull it back. That is all of it."';
    expect(fitAngles([desk], 200)).toEqual(['Medium shot: A hand swings the 27" screen out over the keyboard. A narrator\'s voice (dry, steady), heard off screen, says, close, with a smile: "Push it away. Pull it back. That is all of it."']);
    expect(fitAngles([desk], 100)[0]).toMatch(/27" screen out over the keyboard\. A narrator's voice(?: \(dry, steady\))?, heard off screen, says: "Push it away\. Pull it back\. That is all of it\."$/);
  });
  it("shares a room between angles told apart, the longest giving way first", () => {
    expect(fitAngles(["Close-up: a hand.", "Close-up: a face."], 100)).toEqual(["Close-up: a hand.", "Close-up: a face."]);
    expect(fitAngles(["Close-up: a hand.", 'Close-up: a face. It turns to the light. MAYA: "Oh."'], 56)).toEqual(["Close-up: a hand.", 'Close-up: a face. MAYA: "Oh."']);
  });
});
