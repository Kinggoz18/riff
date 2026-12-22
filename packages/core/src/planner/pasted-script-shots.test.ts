import { describe, expect, it } from "vitest";
import { clipText } from "./clip.js";
import { headCount, headCountLine, pictureRuleLines, PEOPLE_APART_LINE } from "./picture-rules.js";
import { pictureQuestions } from "./picture-check.js";
import { planFieldRoom, scriptFieldRoom, shotPromptRoom, PLAN_FIELD_FLOORS } from "./room.js";
import { FIRST_MOMENT, stillWords } from "./still.js";
import { extractDialogue, withoutSpokenLines } from "../harness/dialogue.js";

/**
 * The six shots of a pasted heist script exactly as a plan saved them, planned on a model with room for 2,500
 * characters. Five of the six carry a line cut inside a word, every picture was drawn from the opening and
 * the moves together, and nobody was counted. Each rule below is proved over all six.
 */
const SAVED: readonly string[] = [
  "Storm sea, night. A sky-fortress hangs over black waves, searchlights sweeping. Three figures drop onto its hull from an airship: Volt lands first and cracks the plating, Grim rolls out of the landing, Marella lands lightly, crests flaring. MARELLA: \"Ninety seconds before the tide turns. Don't be late.\" Lens: 24mm. Opens with: Storm sea at night, the sky-fortress hangs over black waves with searchlights sweeping, an airship hovers above, hull empty of figures. Motion: First, Volt drops from the airship and lands heavy on the hull, cracking the plating. Then, Grim drops and rolls out of the landing into a crouch. Then, Marella lands lightly, crests flaring bright. Finally, Marella speaks to the other two. Blocking: Three figures drop from airship above onto the fortress hull, landing in sequence left to right. Ends with: All three stand on the cracked hull, Marella frame-right with crests glowing, searchlights sweeping behind them.\nPeople in frame are limited to Marella, Grim and Volt (at most three people).",
  "Vault corridor, a grid of red lasers. Marella flips through the beams in slow motion; Grim slices a gap with the plasma blade, sparks. GRIM: \"Volt. The door is yours.\" Lens: 35mm. Opens with: Narrow corridor, red laser grid fills the frame, Marella stands at the far left edge poised to move, Grim stands frame-right with plasma blade drawn. Motion: First, Marella flips through the red laser beams in slow motion. Then, Grim swings the plasma blade and slices a gap in the grid, sparks flying. Finally, Grim speaks to Volt off-screen. Blocking: Marella flips through the laser grid from left, Grim slices a gap from right sending sparks across the frame. Ends with: Marella has cleared the beams in a crouch, Grim stands frame-right holding the blade with sparks falling around the seve.\nPeople in frame are limited to Marella, Grim and Volt (at most three people).",
  "Corridor. Four guard drones swarm in. Volt's shoulder cannon fires and a drone explodes into the lens; Grim cuts one in two mid-air; Marella kicks a third into the wall. Fast cuts, speed lines. VOLT: \"Calculating. No. Smashing.\" Lens: 35mm. Opens with: Wide corridor, emergency lights, Volt stands frame-left with shoulder cannon raised, Grim centre with blade ready, Marella frame-right in fighting stance, four guard drones descending from above. Motion: First, Four guard drones swarm in from above. Then, Volt's shoulder cannon fires and a drone explodes into the lens. Then, Grim cuts a drone in two mid-air with the plasma blade. Finally, Marella kicks a third drone into the wall. Blocking: Four drones swarm in from above, Volt fires left, Grim cuts centre, Marella kicks right, speed lines fill the frame. Ends with: Drone debris scattered on the floor, Volt standing left with cannon smoking, Grim landed centre, Marella in follow-throu.\nPeople in frame are limited to Marella, Grim and Volt (at most three people).",
  "The vault. Volt punches the door off its hinges. Inside, the Abyss Pearl glows blue on a pedestal. Marella lifts it and the room floods with light. MARELLA: \"Got it. Everyone out.\" Lens: 35mm. Opens with: Circular vault, heavy sealed door intact, Volt stands frame-left with fist drawn back, Marella behind Volt, the blue glow of the Pearl visible through the door seam. Motion: First, Volt punches the vault door off its hinges. Then, The Abyss Pearl is revealed glowing blue on its pedestal. Then, Marella steps forward and lifts the Pearl from the pedestal. Finally, The room floods with bright light from the Pearl. Blocking: Volt punches the vault door off its hinges frame-left, Marella walks to the pedestal frame-right and lifts the Pearl, li. Ends with: Marella holds the glowing Pearl at chest height, the entire vault washed in bright blue-white light, Volt silhouetted in.\nPeople in frame are limited to Marella and Volt (at most two people).",
  "Fortress, alarms. A huge guard mech drops from the ceiling and swings. Grim vaults its arm, Marella slides under it, Volt catches the next blow with both hands, sparks and screaming metal. Lens: 24mm. Opens with: Large fortress bay, red alarm lights spinning, ceiling hatch closed, Grim stands frame-left, Marella frame-left, Volt frame-right, all looking up. Motion: First, A huge guard mech drops from the ceiling. Then, The mech swings its arm at the team. Then, Grim vaults over the mech's arm. Finally, Marella slides under the mech. Blocking: Huge guard mech drops from ceiling centre, Grim vaults its arm left, Marella slides under it left-to-right, Volt catches. Ends with: Volt holds the mech's fist locked in both hands, sparks and screaming metal, Grim and Marella clear on either side.\nPeople in frame are limited to Marella, Grim and Volt (at most three people).",
  "The hull at dawn. The fortress explodes behind them. The three leap from the hull as the airship swoops in; Marella dives off the edge toward the sea, the Pearl in her hand, a wide shot over the water. Lens: 24mm. Opens with: Hull exterior at dawn, golden sky over the sea, the fortress intact behind, Volt and Grim stand frame-left at the hull edge, Marella frame-right, airship approaching in the distance. Motion: The fortress explodes behind the three figures in a fireball; Volt and Grim sprint along the hull edge and leap off to the left toward the approaching airship; Marella runs last, dives off the hull edge toward the open sea with the Pearl gl. Blocking: Fortress explodes behind, all three run left-to-right along the hull edge and leap off, Marella dives last holding the P. Ends with: Wide shot over dawn sea, fortress crumbling in fire behind, Marella mid-dive toward the water with the glowing Pearl, ai.\nPeople in frame are limited to Marella, Grim and Volt from the attached pictures (at most three people), whatever the text calls them, each with the look in their picture rather than a known character's."
];

const OPENING = (prompt: string) => /Opens with: ([^\n]*?)\. (?:Motion|Blocking|Ends with):/.exec(prompt)![1]!;
/** The stumps the saved plan carries: each is the end of a line cut at a count. */
const STUMPS = ["around the seve.", "follow-throu.", "lifts the Pearl, li.", "silhouetted in.", "Volt catches.", "the Pearl gl.", "holding the P.", "glowing Pearl, ai."];

describe("a start picture is drawn from the opening alone", () => {
  it("the saved plan carries the stumps this guards against", () => {
    for (const stump of STUMPS) expect(SAVED.some((prompt) => prompt.includes(stump))).toBe(true);
  });

  it("every one of the six: the opening in full, no moves, nothing that happens later", () => {
    for (const prompt of SAVED) {
      const words = stillWords(prompt);
      expect(words.startsWith(`${OPENING(prompt)}. Lens:`)).toBe(true);
      for (const gone of ["Blocking:", "Motion:", "Ends with:", "Opens with:", ...STUMPS]) expect(words).not.toContain(gone);
      expect(words).toContain("People in frame are limited to");
      expect(words.endsWith(FIRST_MOMENT)).toBe(true);
    }
    // The line that made a picture model draw a letter in her hand, and the one that drew her twice.
    expect(stillWords(SAVED[5]!)).not.toMatch(/holding the P\b|run left-to-right/);
    // The line that put three people in a picture whose opening has none.
    expect(stillWords(SAVED[0]!)).not.toContain("Three figures drop");
  });

  it("a shot with no opening keeps its blocking: it is the only line that says where anyone is", () => {
    const old = "Maya talks to camera. Lens: 35mm. Motion: she lifts the bottle. Blocking: Maya centre, the bottle on the counter frame-right. Ends with: she smiles.";
    expect(stillWords(old)).toBe(`Maya talks to camera. Lens: 35mm. Blocking: Maya centre, the bottle on the counter frame-right. ${FIRST_MOMENT}`);
  });
});

describe("the people in a picture are counted, whatever Riff's own cast line says", () => {
  it("the cast line is not a crowd: five of the six pictures get their number, and a lone presenter gets one", () => {
    const counts = SAVED.map((prompt) => headCount(stillWords(prompt), prompt.includes("Marella and Volt (at most two people)") ? 2 : 3, 0));
    // Shot 3 brings in four guard drones the cast does not list, so it stays uncounted.
    expect(counts).toEqual([3, 3, null, 2, 3, 3]);
    expect(headCount("Maya holds the bottle.\nPeople in frame are limited to Maya (at most one person).", 1, 0)).toBe(1);
    expect(headCount("Maya walks through a crowd.\nPeople in frame are limited to Maya (at most one person).", 1, 0)).toBeNull();
  });

  it("so the picture is told the number, the check asks it, and two or more people are told to stay apart", () => {
    const words = stillWords(SAVED[5]!);
    const lines = pictureRuleLines({ words, full: 3, backs: [], object: false, identity: true });
    expect(lines[0]).toBe(headCountLine(3));
    expect(lines[0]).toContain("Exactly 3 people are in this picture");
    expect(lines[1]).toBe(PEOPLE_APART_LINE);
    expect(pictureRuleLines({ words: "Maya holds the bottle.", full: 1, backs: [], object: false, identity: true })).not.toContain(PEOPLE_APART_LINE);
    const asked = pictureQuestions({ kind: "shot", people: 3, castPictures: 3 });
    expect(asked.find((row) => row.id === "people")!.question).toContain("more or fewer than 3 people");
    expect(asked.find((row) => row.id === "fused")!.question).toContain("two people merged into one figure");
  });
});

describe("a line the planner wrote is never cut inside a word", () => {
  const BLOCKING = "Fortress explodes behind, all three run left-to-right along the hull edge and leap off, Marella dives last holding the Pearl out ahead of her";
  it("the line that became a letter P is cut at its last whole clause", () => {
    expect(BLOCKING.slice(0, 120).endsWith("holding the P")).toBe(true);
    expect(clipText(BLOCKING, 120)).toBe("Fortress explodes behind, all three run left-to-right along the hull edge and leap off");
  });

  it("whatever the text and the size: whole, or cut where a word, clause or sentence ends, and never ending on a joining word", () => {
    const texts = [BLOCKING, "Marella has cleared the beams in a crouch, Grim stands frame-right holding the blade with sparks falling around the severed emitters", "Wide shot over dawn sea, fortress crumbling in fire behind, Marella mid-dive toward the water with the glowing Pearl, airship banking in above her", "He turns left. Then he walks to the window and stops there for a long moment before he speaks again to the room", "One two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen"];
    for (const text of texts) for (let max = 20; max <= text.length + 5; max += 7) {
      const cut = clipText(text, max);
      expect(cut.length).toBeLessThanOrEqual(max);
      expect(text.startsWith(cut)).toBe(true);
      // What follows the cut in the original is the end, a space or a mark: never a letter.
      expect(text.slice(cut.length, cut.length + 1)).toMatch(/^$|[\s,;.!?]/);
      if (cut.length < text.length) expect(cut).not.toMatch(/\b(?:the|a|an|and|with|of|to|in|on|at|her|his)$/i);
    }
    // A phrase cut part-way goes whole. These two notes on how a line is said reached the video model without their ends.
    expect(clipText("He tugs the cloth away, then faces the camera with a restrained half-smile and brisk confidence before he starts to speak.", 88)).toBe("He tugs the cloth away, then faces the camera with a restrained half-smile");
    expect(clipText("She sets the jar down and turns to face the camera with a small tired smile", 66)).toBe("She sets the jar down and turns to face the camera");
    // One that ends right where the next opens is whole, and is kept.
    expect(clipText("She sets the jar down and turns to face the camera with a small tired smile", 51)).toBe("She sets the jar down and turns to face the camera");
    expect(clipText("short", 120)).toBe("short");
    expect(clipText(`He turns left. ${"x".repeat(400)}`, 240)).toBe("He turns left.");
  });
});

describe("a pasted script's added fields are sized by the model", () => {
  const MODEL = "kwaivgi/kling-v3-omni-video";
  const longest = 313;
  it("on the model the saved plan used, the fields are longer than the smallest sizes that cut them", () => {
    const sizes = scriptFieldRoom(shotPromptRoom(2500, MODEL), longest);
    expect(sizes.words).toBeNull();
    expect(sizes.blocking).toBeGreaterThan(PLAN_FIELD_FLOORS.blocking);
    expect(sizes.motion).toBeGreaterThan(PLAN_FIELD_FLOORS.motion);
    expect(sizes).toMatchObject({ motion: planFieldRoom(shotPromptRoom(2500, MODEL)).motion, blocking: planFieldRoom(shotPromptRoom(2500, MODEL)).blocking });
  });

  it("the sizes follow the model's limit, give way to a long scene, and never fall below the smallest", () => {
    let last = 0;
    for (const max of [800, 1500, 2500, 5000, 10000]) {
      const sizes = scriptFieldRoom(shotPromptRoom(max, MODEL), longest);
      expect(sizes.motion).toBeGreaterThanOrEqual(last);
      expect(sizes.motion).toBeGreaterThanOrEqual(PLAN_FIELD_FLOORS.motion);
      expect(sizes.blocking).toBeGreaterThanOrEqual(PLAN_FIELD_FLOORS.blocking);
      last = sizes.motion;
    }
    expect(scriptFieldRoom(shotPromptRoom(10000, MODEL), longest).motion).toBeGreaterThan(scriptFieldRoom(shotPromptRoom(2500, MODEL), longest).motion);
    // A scene that takes most of the room leaves the directions less, down to the smallest sizes and no further.
    const room = shotPromptRoom(2500, MODEL);
    expect(scriptFieldRoom(room, room - 700).motion).toBeLessThan(scriptFieldRoom(room, longest).motion);
    expect(scriptFieldRoom(room, room)).toMatchObject({ motion: PLAN_FIELD_FLOORS.motion, blocking: PLAN_FIELD_FLOORS.blocking });
    expect(scriptFieldRoom(null, longest)).toEqual(planFieldRoom(null));
  });
});

describe("a line written after the action on the same row keeps its speaker", () => {
  const SCENE = (prompt: string) => prompt.slice(0, prompt.indexOf(" Lens:"));
  it("the four spoken lines of the saved plan are Marella's, Grim's, Volt's and Marella's, not a nameless speaker's", () => {
    const lines = SAVED.flatMap((prompt) => extractDialogue(SCENE(prompt)));
    expect(lines).toEqual([
      { who: "MARELLA", line: "Ninety seconds before the tide turns. Don't be late." },
      { who: "GRIM", line: "Volt. The door is yours." },
      { who: "VOLT", line: "Calculating. No. Smashing." },
      { who: "MARELLA", line: "Got it. Everyone out." },
    ]);
  });

  it("a picture's words lose the line, and a sentence that ends in a colon is not a speaker", () => {
    expect(withoutSpokenLines(SCENE(SAVED[1]!))).toBe("Vault corridor, a grid of red lasers. Marella flips through the beams in slow motion; Grim slices a gap with the plasma blade, sparks.");
    expect(extractDialogue('She stops at the door. The sign reads: "OPEN"')).toEqual([{ who: "", line: "OPEN" }]);
    expect(extractDialogue('DR. KANE (V.O.): "Begin."')).toEqual([{ who: "DR. KANE", line: "Begin." }]);
  });
});
