import { describe, expect, it } from "vitest";
import { BEAT_SEC, beatSeconds, crowdedNote, motionLine, orderedMotion } from "./beats.js";
import { castEntries, castForShot } from "./names.js";
import { applyPlanEdits } from "./passes.js";
import { readScript } from "./script.js";
import { mergeScriptPlan } from "./script-plan.js";
import { statedLength } from "./film-length.js";
import { FIRST_MOMENT, stillWords } from "./still.js";

// The "Tidebreak" heist brief, as it was pasted: six numbered scenes and a closing note on the film's length.
const BRIEF = `Tidebreak. A high-intensity heist told as a cel-shaded 2D action animation, played straight. Three thieves steal the Abyss Pearl from a sky-fortress vault above a storm sea: Volt the combat robot, Grim the dog-man with the plasma blade, and Marella the Atlantean fishwoman.
1. Storm sea, night. A sky-fortress hangs over black waves, searchlights sweeping. Three figures drop onto its hull from an airship: Volt lands first and cracks the plating, Grim rolls out of the landing, Marella lands lightly, crests flaring. MARELLA: "Ninety seconds before the tide turns. Don't be late."
2. Vault corridor, a grid of red lasers. Marella flips through the beams in slow motion; Grim slices a gap with the plasma blade, sparks. GRIM: "Volt. The door is yours."
3. Corridor. Four guard drones swarm in. Volt's shoulder cannon fires and a drone explodes into the lens; Grim cuts one in two mid-air; Marella kicks a third into the wall. Fast cuts, speed lines. VOLT: "Calculating. No. Smashing."
4. The vault. Volt punches the door off its hinges. Inside, the Abyss Pearl glows blue on a pedestal. Marella lifts it and the room floods with light. MARELLA: "Got it. Everyone out."
5. Fortress, alarms. A huge guard mech drops from the ceiling and swings. Grim vaults its arm, Marella slides under it, Volt catches the next blow with both hands, sparks and screaming metal.
6. The hull at dawn. The fortress explodes behind them. The three leap from the hull as the airship swoops in; Marella dives off the edge toward the sea, the Pearl in her hand, a wide shot over the water.
About 30 seconds, 6 shots.`;

describe("a shot's beats: how long they need and how a clip is told them", () => {
  const beats = ["Volt lands first and cracks the plating", "Grim rolls out of the landing.", "Marella lands lightly, crests flaring"];
  it("each beat needs its time; one beat or none asks for nothing", () => {
    expect(BEAT_SEC).toBe(1.5);
    expect(beatSeconds(beats)).toBe(5);
    expect(beatSeconds([...beats, "They look to the fortress"])).toBe(6);
    expect(beatSeconds(["A woman pours tea"])).toBe(0);
    expect(beatSeconds(undefined)).toBe(0);
  });
  it("the beats are said in order, with no seconds on what anyone does", () => {
    expect(orderedMotion(beats)).toBe("First, Volt lands first and cracks the plating. Then, Grim rolls out of the landing. Finally, Marella lands lightly, crests flaring");
    expect(orderedMotion(beats)).not.toMatch(/\d\s*s\b/);
    expect(orderedMotion(["A woman pours tea"])).toBeNull();
    expect(orderedMotion(beats, 40)).toBeNull();
  });
  it("a shot with less time than its beats need is said so, in plain words", () => {
    expect(crowdedNote(beats, 4)).toBe("This shot holds 3 actions, which need about 5 s to read; it has 4 s. Make it longer, or move an action to its own shot.");
    expect(crowdedNote(beats, 5)).toBeNull();
    expect(crowdedNote(["one"], 2)).toBeNull();
  });
});

describe("the start picture is drawn from how the shot opens, never from everything that happens in it", () => {
  const scene = 'Storm sea, night. A sky-fortress hangs over black waves, searchlights sweeping. Three figures drop onto its hull from an airship: Volt lands first and cracks the plating, Grim rolls out of the landing, Marella lands lightly, crests flaring. MARELLA: "Ninety seconds before the tide turns. Don\'t be late."';
  const opens = "Storm sea at night: the empty hull of a sky-fortress under sweeping searchlights, an airship low overhead with three figures at its open hatch";
  const stored = `${scene} Lens: 35mm. Opens with: ${opens}. Motion: First, Volt lands first and cracks the plating. Then, Grim rolls out of the landing. Finally, Marella lands lightly. Blocking: Volt frame-right, Grim frame-left. Ends with: The three stand on the hull.\nPeople in frame are limited to Marella, Grim and Volt (at most three people). Setting: a sky-fortress above a storm sea.`;
  it("with an opening, the picture gets the opening in place of the scene's action and its moves, and keeps lens, cast and place", () => {
    const words = stillWords(stored);
    expect(words.startsWith(`${opens}. Lens: 35mm.`)).toBe(true);
    for (const gone of ["cracks the plating", "rolls out of the landing", "lands lightly", "Ninety seconds", "Motion:", "Ends with:", "Opens with:", "Blocking:", "The three stand"]) expect(words).not.toContain(gone);
    for (const kept of ["People in frame are limited to Marella, Grim and Volt (at most three people).", "Setting: a sky-fortress above a storm sea.", FIRST_MOMENT]) expect(words).toContain(kept);
  });
  it("without an opening, nothing changes: the words stay, less what happens over time", () => {
    const old = "A woman pours tea at a window. Lens: 50mm. Motion: she lifts the pot and pours. Ends with: the cup is full.\nPeople in frame are limited to Ada (at most one person).";
    expect(stillWords(old)).toBe(`A woman pours tea at a window. Lens: 50mm.\nPeople in frame are limited to Ada (at most one person). ${FIRST_MOMENT}`);
  });
});

describe("a pasted heist brief is read as written", () => {
  const read = readScript(BRIEF);
  it("six scenes, and the closing note on the film's length is not part of the last one", () => {
    expect(read.kind).toBe("script");
    if (read.kind !== "script") return;
    expect(read.scenes).toHaveLength(6);
    expect(read.scenes[5]!.text).toBe("The hull at dawn. The fortress explodes behind them. The three leap from the hull as the airship swoops in; Marella dives off the edge toward the sea, the Pearl in her hand, a wide shot over the water.");
    for (const scene of read.scenes) expect(scene.text).not.toMatch(/30 seconds|6 shots/);
    // The note still sets the film's length.
    expect(statedLength(BRIEF)).toEqual({ seconds: 30, shots: 6 });
  });
  it("a last line that says something to film stays, whatever numbers it holds", () => {
    const kept = readScript("1. A man opens a door and walks down a long hall to a window.\n2. He waits at the window as rain falls on the glass outside.\nHe counts 30 seconds on his watch.");
    expect(kept.kind === "script" && kept.scenes[1]!.text).toContain("He counts 30 seconds on his watch.");
  });
  it("\"the three\" means the whole cast of three, though one of them is also named", () => {
    const cast = castEntries(["Marella", "Grim", "Volt"].map((name, i) => ({ use: { source: { type: "avatar" as const, id: `avt_${i}` }, role: "identity" as const, strength: 1 }, name })));
    const scene = read.kind === "script" ? read.scenes[5]!.text : "";
    expect(castForShot(scene, { cast: ["Marella"] }, cast).map((use) => use.source.id)).toEqual(["avt_0", "avt_1", "avt_2"]);
    // One person named and no group word: only that person, as before.
    expect(castForShot("Marella dives off the edge toward the sea.", { cast: ["Marella"] }, cast).map((use) => use.source.id)).toEqual(["avt_0"]);
    // A quoted line is what someone says, not who is in frame.
    expect(castForShot('Marella dives. MARELLA: "The three of us made it."', {}, cast).map((use) => use.source.id)).toEqual(["avt_0"]);
  });
  it("a script's scenes keep the beats and the opening the planner read from them, and a review may add them where missing", () => {
    if (read.kind !== "script") return;
    const reply = read.scenes.map((_, i) => ({ prompt: String(i + 1), durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard" as const, references: [], ...(i === 0 ? { beats: ["Volt lands", "Grim rolls", "Marella lands"], openState: "The empty hull at night" } : {}) }));
    const merged = mergeScriptPlan(read.scenes, reply, null);
    expect(merged.shots[0]).toMatchObject({ beats: ["Volt lands", "Grim rolls", "Marella lands"], openState: "The empty hull at night", prompt: read.scenes[0]!.text });
    const edited = applyPlanEdits(merged.shots, [{ shot: 1, beats: ["other"], openState: "other" }, { shot: 2, beats: ["Marella flips", "Grim slices"], openState: "The laser grid, untouched", motion: "changed" }], { words: null, motion: 240, keepWords: true, fit: (text) => text });
    expect(edited[0]).toMatchObject({ beats: ["Volt lands", "Grim rolls", "Marella lands"], openState: "The empty hull at night" });
    expect(edited[1]).toMatchObject({ beats: ["Marella flips", "Grim slices"], openState: "The laser grid, untouched", prompt: read.scenes[1]!.text });
    expect(edited[1]!.motion).toBeUndefined();
  });
});

describe("a clip is always told what happens in its shot", () => {
  const acts = ["Rook lands hard", "Pike rolls out of the landing", "Pike's cloak settles behind him"];
  it("an action takes the time it takes in the film's own style", () => {
    expect(beatSeconds(acts, 2.5)).toBe(8);
    expect(crowdedNote(acts, 6, 2.5)).toMatch(/3 actions, which need about 8 s/);
    expect(crowdedNote(acts, 6)).toBeNull();
  });
  it("a joining word never takes a name's capital, and never leaves one on a plain word", () => {
    expect(orderedMotion(["The searchlights sweep the sea", "Volt, Grim and Marella drop from the airship", "A plate cracks", "She looks up", "Red alarms flash"])).toBe("First, the searchlights sweep the sea. Then, Volt, Grim and Marella drop from the airship. Then, a plate cracks. Then, she looks up. Finally, Red alarms flash");
  });
  it("one action is the motion, and actions too long for the model lose their ends, never the whole line", () => {
    expect(motionLine(["Rook lands hard"], undefined)).toBe("Rook lands hard");
    expect(motionLine(["Rook lands hard"], "Rook comes down on one knee.")).toBe("Rook comes down on one knee.");
    expect(motionLine(acts, undefined)).toBe(orderedMotion(acts));
    const short = motionLine(acts, undefined, 60)!;
    expect(short.length).toBeLessThanOrEqual(60);
    expect(short).toBe("Rook lands hard. Pike rolls out of the landing.");
    expect(motionLine(undefined, undefined)).toBeNull();
  });
});
