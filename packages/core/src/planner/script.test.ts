import { describe, expect, it } from "vitest";
import { partsText, readScript, scriptLines, scriptParts, slugWords } from "./script.js";

const RIVER = `Scene 1 (0:00–0:05)
OPEN: Fog sits on a wide brown river at dawn. Two fighters face each other on a fallen log.
CAMERA: slow push in from the far bank.
END: Both raise their staffs.
Copy

Scene 2 (0:05–0:09)
ACTION: The first strike lands on wood. Water sprays off the log.
CAMERA: low angle, handheld.

Scene 3 (0:09–0:12)
Hard cut to a close shot of a hand slipping on wet bark.
END: The hand catches the log.`;

describe("script reading", () => {
  it("timestamps become durations", () => {
    const read = readScript(RIVER);
    expect(read.kind).toBe("script");
    if (read.kind !== "script") return;
    expect(read.scenes.map((scene) => scene.durationSec)).toEqual([5, 4, 3]);
    expect(read.scenes[1]).toMatchObject({ startSec: 5, endSec: 9 });
    expect(read.scriptSec).toBe(12);
  });

  it("numbered scenes split", () => {
    const read = readScript("1. A kettle starts to whistle.\n2. Steam fogs the window.\n3) A cat leaves the room.");
    expect(read.kind).toBe("script");
    if (read.kind !== "script") return;
    expect(read.scenes.map((scene) => scene.text)).toEqual(["A kettle starts to whistle.", "Steam fogs the window.", "A cat leaves the room."]);
    expect(read.scenes.every((scene) => scene.durationSec === null)).toBe(true);
    expect(read.scriptSec).toBeNull();
  });

  it("OPEN ACTION CAMERA END map to prompt camera and end state", () => {
    const read = readScript(RIVER);
    if (read.kind !== "script") throw new Error("not a script");
    const [first, second, third] = read.scenes;
    expect(first?.camera).toBe("slow push in from the far bank.");
    expect(first?.endState).toBe("Both raise their staffs.");
    expect(first?.text).not.toContain("Both raise their staffs.");
    expect(second?.camera).toBe("low angle, handheld.");
    expect(second?.endState).toBe("");
    expect(third?.cut).toBe("hard");
    expect(first?.cut).toBeNull();
  });

  it("interface lines such as Copy are dropped", () => {
    const read = readScript(RIVER);
    if (read.kind !== "script") throw new Error("not a script");
    expect(read.scenes.some((scene) => /\bCopy\b/.test(scene.text))).toBe(false);
  });

  it("scene text is kept word for word", () => {
    const read = readScript(RIVER);
    if (read.kind !== "script") throw new Error("not a script");
    expect(read.scenes[0]?.text).toBe("OPEN: Fog sits on a wide brown river at dawn. Two fighters face each other on a fallen log.\nCAMERA: slow push in from the far bank.");
    expect(read.scenes[2]?.text).toBe("Hard cut to a close shot of a hand slipping on wet bark.");
  });

  it("labelled parts without numbers split at each OPEN", () => {
    const read = readScript("OPEN: A door creaks.\nEND: It stays ajar.\nOPEN: A hallway light flickers.\nACTION: Someone walks past.");
    if (read.kind !== "script") throw new Error("not a script");
    expect(read.scenes).toHaveLength(2);
    expect(read.scenes[1]?.text).toBe("OPEN: A hallway light flickers.\nACTION: Someone walks past.");
  });

  it("clock ranges and second ranges both read", () => {
    const read = readScript("00:00 - 00:06 A train leaves.\n00:06 - 00:10 The platform empties.\n");
    if (read.kind !== "script") throw new Error("not a script");
    expect(read.scenes.map((scene) => [scene.text, scene.durationSec])).toEqual([["A train leaves.", 6], ["The platform empties.", 4]]);
    const secs = readScript("Shot 1: 0-4s a bell rings\nShot 2: 4-10s pigeons scatter");
    if (secs.kind !== "script") throw new Error("not a script");
    expect(secs.scenes.map((scene) => scene.durationSec)).toEqual([4, 6]);
  });

  it("a film that never leaves its place is a script of one scene, with what stands above it as its note", () => {
    const TRAIN = "THE NIGHT TRAIN. Realistic, 30 seconds.\nEMIL is seventy-four, in a green coat.\n\nINT. NIGHT TRAIN CARRIAGE - NIGHT (30s)\nRainwater runs down the aisle, and a pair of black boots leaves no print.\nVERA (politely): Is that seat taken?\nEmil lifts the cello case on to his knees.\nEMIL: He was just leaving.\nEvery lamp goes out.";
    const read = readScript(TRAIN);
    if (read.kind !== "script") throw new Error("not read as a script");
    expect(read.scenes).toHaveLength(1); expect(read.scriptSec).toBe(30);
    expect(read.scenes[0]).toMatchObject({ durationSec: 30, cut: null }); expect(read.scenes[0]).not.toHaveProperty("single");
    expect(read.scenes[0]!.text).toBe("Interior, night train carriage, night.\nRainwater runs down the aisle, and a pair of black boots leaves no print.\nVERA (politely): Is that seat taken?\nEmil lifts the cello case on to his knees.\nEMIL: He was just leaving.\nEvery lamp goes out.");
    expect(read.note).toBe("THE NIGHT TRAIN. Realistic, 30 seconds.\nEMIL is seventy-four, in a green coat.");
    expect(scriptLines(read.scenes[0]!.text).map((row) => [row.who, row.line])).toEqual([["VERA", "Is that seat taken?"], ["EMIL", "He was just leaving."]]);
    for (const heading of ["EXT. ROOFTOP - NIGHT", "INT./EXT. CAR - DAWN (12s)", "**INT. KITCHEN - DAY [8 sec]**"]) expect(readScript(`${heading}\nTwo women carry a sofa up the stairs and drop it.`).kind, heading).toBe("script");
  });
  it("a heading with no scene under it, or one inside a sentence, makes no script", () => {
    for (const text of ["INT. KITCHEN - DAY", "INT. KITCHEN - DAY\nToast.", "A film set INT. KITCHEN - DAY\nabout a woman who bakes bread and burns every loaf of it.", "INT. a small kitchen where a woman bakes\nbread and burns every loaf of it, again and again."]) expect(readScript(text).kind, text).toBe("brief");
  });
  it("a brief is not treated as a script", () => {
    expect(readScript("A paper boat crosses a rainy city, then a close shot of the boat.")).toEqual({ kind: "brief" });
    expect(readScript("Make a 30s ad for running shoes. Three scenes, upbeat.\nShow a sunrise run.")).toEqual({ kind: "brief" });
  });

  const MARKDOWN = `# Scene-by-scene animation prompts

## 01 · The meeting
**00:00–00:04 · Tension before the start**

**OPEN:** A grey harbour at first light. A fisher's face fills the frame.

**ACTION:** Two figures step toward each other on the dock.

**CAMERA:** Water-level tracking, sudden hard cut to the boots on wet planks.

**END:** They stand face to face.

## 02 · The turn
**00:04–00:09 · Speed**

**OPEN:** The two remain still.

**ACTION:** One turns and walks away along the pier.

**CAMERA:** Slow pull back.

**END:** The pier is empty.

## 03 · The ending
**01:00–01:03 · Quiet**

**OPEN:** Mist settles on the water.

**END:** Hold on the water.`;

  it("reads a markdown script with bold labels, numbered headings and bold timestamps", () => {
    const read = readScript(MARKDOWN);
    expect(read.kind).toBe("script");
    if (read.kind !== "script") return;
    expect(read.scenes).toHaveLength(3);
    expect(read.scenes.map((scene) => scene.durationSec)).toEqual([4, 5, 3]);
    expect(read.scenes.map((scene) => scene.endState)).toEqual(["They stand face to face.", "The pier is empty.", "Hold on the water."]);
    expect(read.scenes[0]!.text.split("\n")).toEqual(["Tension before the start", "OPEN: A grey harbour at first light. A fisher's face fills the frame.", "ACTION: Two figures step toward each other on the dock.", "CAMERA: Water-level tracking, sudden hard cut to the boots on wet planks."]);
    expect(read.scenes[0]!.camera).toBe("Water-level tracking, sudden hard cut to the boots on wet planks.");
    expect(read.scenes[0]!.cut).toBe("hard");
    expect(read.scenes[2]!.text).toBe("Quiet\nOPEN: Mist settles on the water.");
    expect(read.scriptSec).toBe(63);
  });

  it("other layouts: lone timestamps, Part headings, bracketed numbers", () => {
    const stamps = readScript("0:00 A boat leaves the dock.\n0:05 It drifts past the buoys.\n0:12 Fog swallows it.");
    if (stamps.kind !== "script") throw new Error("not a script");
    expect(stamps.scenes.map((scene) => [scene.text, scene.durationSec])).toEqual([["A boat leaves the dock.", 5], ["It drifts past the buoys.", 7], ["Fog swallows it.", null]]);
    const parts = readScript("Part 1\nA boat leaves.\n\nPart 2\nIt drifts.\n");
    expect(parts.kind === "script" && parts.scenes.map((scene) => scene.text)).toEqual(["A boat leaves.", "It drifts."]);
    const bracketed = readScript("(1) A boat leaves.\n(2) It drifts.\n(3) Fog.");
    expect(bracketed.kind === "script" && bracketed.scenes).toHaveLength(3);
  });

  it("writing with no markers is split by paragraph when it is long, and stays a brief when short", () => {
    const paras = Array.from({ length: 5 }, (_, i) => `Paragraph ${i + 1} describes what the camera sees and does.`).join("\n\n");
    const read = readScript(paras);
    expect(read.kind).toBe("text");
    expect(read.kind === "text" && read.blocks).toHaveLength(5);
    expect(readScript("A boat crosses a harbour.\n\nThen it rains.").kind).toBe("brief");
    expect(readScript("Only labels but one scene:\nACTION: a boat.\nACTION: it sinks.").kind).toBe("brief");
  });

  it("keeps a scene's title and cut marker out of its text but still cuts", () => {
    const read = readScript("1. The chase (8s)\nNaruto sprints across the river, leaning forward.\nEND: they cross.\n\n2. Air strike (8s) hard cut\nLow angle against the clouds as he leaps and drops fast.\nEND: spray covers the water.\n\n3. Aftermath (6s)\n(hard cut)\nA slow wide aerial over the empty basin.");
    expect(read.kind).toBe("script");
    if (read.kind !== "script") return;
    expect(read.scenes.map((scene) => scene.text)).toEqual(["Naruto sprints across the river, leaning forward.", "Low angle against the clouds as he leaps and drops fast.", "A slow wide aerial over the empty basin."]);
    expect(read.scenes.map((scene) => scene.cut)).toEqual([null, "hard", "hard"]);
  });

  it("keeps a heading that carries the action, and a title with no body", () => {
    const read = readScript("1. Naruto sprints across the river.\nCamera: low tracking.\n\n2. The end");
    expect(read.kind).toBe("script");
    if (read.kind !== "script") return;
    expect(read.scenes[0]!.text.split("\n")[0]).toBe("Naruto sprints across the river.");
    expect(read.scenes[1]!.text).toBe("The end");
  });
  it("a scene heading stays as plain setting words, and a new heading is a hard cut", () => {
    const read = readScript("INT. KITCHEN - NIGHT\nMara pours tea by the window while steam rises slowly.\nEXT. CITY ROOFTOP - DAY\nMara steps out into the wind and squints at the skyline.");
    if (read.kind !== "script") throw new Error("not a script");
    expect(read.scenes.map((scene) => scene.text)).toEqual([
      "Interior, kitchen, night.\nMara pours tea by the window while steam rises slowly.",
      "Exterior, city rooftop, day.\nMara steps out into the wind and squints at the skyline.",
    ]);
    expect(read.scenes.map((scene) => scene.cut)).toEqual([null, "hard"]);
    expect(slugWords("INT./EXT. CAR - MOVING - DUSK")).toBe("Interior and exterior, car, moving, dusk.");
  });
});

describe("a script is read whole, in pieces a shot can show", () => {
  const HEIST = `Low Tide. A heist played straight. Two thieves rob a sea fort: Rook the old robot and Pike the fox-man.
1. Night. A fort stands over black waves. Two figures drop onto the wall: Rook lands first and cracks the stone, Pike rolls out of the landing, cloak flaring. PIKE: "Quick now. Don't be late."
2. The vault. Rook's shoulder cannon fires and the door falls in; Pike grabs the pearl. Fast cuts, speed lines.
3. Dawn. They leap from the wall.
About 20 seconds, 3 shots.`;
  const read = readScript(HEIST);
  if (read.kind !== "script") throw new Error("not a script");

  it("keeps what the writer says about the whole film, above the scenes and below them", () => {
    expect(read.note).toBe("Low Tide. A heist played straight. Two thieves rob a sea fort: Rook the old robot and Pike the fox-man.\nAbout 20 seconds, 3 shots.");
    const plain = readScript("1. A gull lands.\n2. It takes off.");
    expect(plain.kind === "script" && plain.note).toBe("");
  });
  it("a script that counts its shots keeps one for each scene, but not for a scene that asks for cuts", () => {
    expect(read.scenes.map((scene) => scene.single ?? false)).toEqual([true, false, true]);
    const open = readScript(HEIST.replace("About 20 seconds, 3 shots.", "About 20 seconds."));
    expect(open.kind === "script" && open.scenes.some((scene) => scene.single)).toBe(false);
    const shots = readScript("Shot 1: a bell rings\nShot 2: pigeons scatter");
    expect(shots.kind === "script" && shots.scenes.every((scene) => scene.single)).toBe(true);
    const scenes = readScript("Scene 1\nA bell rings.\nScene 2\nPigeons scatter.");
    expect(scenes.kind === "script" && scenes.scenes.some((scene) => scene.single)).toBe(false);
  });
  it("splits a scene at its sentences, and inside one where someone new acts", () => {
    expect(scriptParts(read.scenes[0]!.text).map((part) => part.text)).toEqual([
      "Night.", "A fort stands over black waves.", "Two figures drop onto the wall:", "Rook lands first and cracks the stone,", "Pike rolls out of the landing, cloak flaring.", 'PIKE: "Quick now. Don\'t be late."',
    ]);
    expect(scriptParts(read.scenes[1]!.text).map((part) => part.text)).toEqual(["The vault.", "Rook's shoulder cannon fires and the door falls in;", "Pike grabs the pearl.", "Fast cuts, speed lines."]);
  });
  it("leaves alone what is one thought: a time before a clause, an abbreviation, a list, a quote", () => {
    for (const text of ["At dawn, Paris wakes.", "Dr. Moss opens the door.", "She packs bread, cheese and a map.", 'Mia says "Stop. Look." and points.', "CAMERA: slow push in. Then hold.", "JUNO: Leave it alone. That's the whole recipe."]) expect(scriptParts(text), text).toHaveLength(1);
  });
  it("loses nothing: the pieces put back together are the text", () => {
    for (const text of [...read.scenes.map((scene) => scene.text), "OPEN: Fog. Two fighters wait.\nCAMERA: low. Handheld.\nJUNO\nLeave it alone. Really."]) {
      const parts = scriptParts(text);
      expect(partsText(parts, parts.map((_part, i) => i + 1))).toBe(text);
    }
    const parts = scriptParts(read.scenes[0]!.text);
    expect(partsText(parts, [4])).toBe("Rook lands first and cracks the stone.");
    expect(partsText(parts, [1, 4, 5])).toBe("Night. Rook lands first and cracks the stone, Pike rolls out of the landing, cloak flaring.");
  });
  it("hears a line with or without quotation marks, and under a name alone on its line", () => {
    expect(scriptLines("Juno covers the bowl.\nJUNO: Leave it alone. That's the whole recipe.")).toEqual([{ who: "JUNO", line: "Leave it alone. That's the whole recipe." }]);
    expect(scriptLines('JUNO (softly): "Leave it alone." She smiles.')).toEqual([{ who: "JUNO", line: "Leave it alone." }]);
    expect(scriptLines("NARRATOR (V.O.): The time is the part everyone skips.")).toEqual([{ who: "NARRATOR", line: "The time is the part everyone skips." }]);
    // Somebody answers on the same row; a quotation that nobody is named for is something seen.
    expect(scriptLines('IVO: "Race you to the water." GIRL (flat): "No. You always win." She looks away.')).toEqual([{ who: "IVO", line: "Race you to the water." }, { who: "GIRL", line: "No. You always win." }]);
    expect(scriptLines('JUNO: "Leave it alone." She points at the sign: "OPEN".')).toEqual([{ who: "JUNO", line: "Leave it alone." }]);
    expect(scriptLines("She turns.\nMARA\n(quietly)\nIs this yours?")).toEqual([{ who: "MARA", line: "Is this yours?" }]);
    expect(scriptLines(read.scenes[0]!.text)).toEqual([{ who: "PIKE", line: "Quick now. Don't be late." }]);
    // Labels, titles and headings say how to film, not what is spoken.
    for (const text of ["CAMERA: slow push in.", "MUSIC: upbeat", "TITLE: The Bakery", "ACTION: One turns and walks away.", "INT. KITCHEN - DAY", "THE BAKERY\nWheat bends in the wind.\nA mill turns."]) expect(scriptLines(text).filter((row) => row.who !== "THE BAKERY"), text).toEqual([]);
  });
});

describe("scripts people write for their own videos", () => {
  const scenesOf = (text: string) => { const read = readScript(text); if (read.kind !== "script") throw new Error(`read as a ${read.kind}`); return read; };
  it("the parts of an ad are its scenes, with their seconds, and what each part is called is no word of it", () => {
    const ad = scenesOf('[HOOK - 0-3s] Selfie, in the car.\n"Stop scrolling."\n[PROBLEM - 3-8s] Her hair falls flat.\n[SOLUTION - 8-16s] She sprays the roots.\n[CTA - 16-20s] She taps the bottle.\n"Link\'s down there."');
    expect(ad.scenes.map((scene) => [scene.part, scene.durationSec, scene.text])).toEqual([["hook", 3, 'Selfie, in the car.\n"Stop scrolling."'], ["problem", 5, "Her hair falls flat."], ["solution", 8, "She sprays the roots."], ["call to action", 4, 'She taps the bottle.\n"Link\'s down there."']]);
    expect(ad.scriptSec).toBe(20);
    for (const text of ["Hook (0-3s): She holds up the can.\nProblem (3-8s): It is empty.\nCTA (8-12s): She points down.", "**Hook 0-3s**\nShe holds up the can.\n**Problem 3-8s**\nIt is empty.\n**CTA 8-12s**\nShe points down."]) expect(scenesOf(text).scenes.map((scene) => [scene.part, scene.durationSec, scene.text]), text).toEqual([["hook", 3, "She holds up the can."], ["problem", 5, "It is empty."], ["call to action", 4, "She points down."]]);
    // With no seconds written, the planner gives each its time.
    expect(scenesOf("HOOK: She holds up the can.\nSOLUTION: One sheet.\nCTA: She points down.").scenes.map((scene) => scene.durationSec)).toEqual([null, null, null]);
    expect(scriptLines("PROBLEM: The can is empty.")).toEqual([]);
  });
  it("the same parts are notes in a request for an ad, and lines in a song, and no scenes in either", () => {
    const asked = "Write me a funny UGC ad for a posture strap.\n\nProblem: people slouch at their desk all day\nSolution: a strap that buzzes when you slouch\nHook: something about shrimp\nCTA: link in bio\nTone: dry, British";
    for (const text of [asked, asked.replace("Write me a funny", "A funny"), "Hook: something about shrimp\nProblem: people slouch\nCTA: link in bio", "[Verse 1]\nThe rain came down on Sunday.\n[Hook]\nOh, let it rain.\n[Outro]\nLet it rain."]) expect(readScript(text).kind, text).not.toBe("script");
    // Its seconds make it a script, whoever asked. A person of that name is only a person.
    expect(readScript("Make this ad.\nHook (0-3s): something about shrimp\nProblem (3-8s): people slouch").kind).toBe("script");
    const pirates = readScript("INT. CABIN - NIGHT\nHOOK: Bring me the boy.\nSMEE: Yes, Captain.\nEXT. DECK - NIGHT\nHOOK: Where is he?");
    expect(pirates.kind === "script" && pirates.scenes.map((scene) => scene.text)).toEqual(["Interior, cabin, night.\nHOOK: Bring me the boy.\nSMEE: Yes, Captain.", "Exterior, deck, night.\nHOOK: Where is he?"]);
  });
  it("a long run of spaces is read as quickly as one", () => {
    // Four times the spaces take about four times as long. Read backwards at each of them, they took sixty-four times as long.
    const quickest = (spaces: number) => Math.min(...[1, 2, 3, 4, 5].map(() => { const from = performance.now(); readScript(`Hook${" ".repeat(spaces)}x\n${" ".repeat(spaces)}CTA`); return performance.now() - from; }));
    expect(quickest(3_200) / Math.max(quickest(800), 0.05)).toBeLessThan(30);
  });
  it("a heading full of spaces or of open brackets is read at once", () => {
    for (const run of [" ".repeat(20_000), "(".repeat(20_000)]) { const from = performance.now(); expect(scenesOf(`EXT. PIER - DAY\nIvo runs at Mara.\n\nEXT. PIER ${run} - CONTINUOUS\nMara throws Ivo.`).scenes).toHaveLength(2); expect(performance.now() - from).toBeLessThan(500); }
  });
  it("a place in capitals at the start of a line opens a scene, and stays its place", () => {
    const vlog = scenesOf("GRWM for my first day, talking to camera\n\nBEDROOM, MORNING. Zee props the camera on the dresser.\nZEE: I have changed my mind four times.\nSTREET. She walks fast.\nZEE: Wish me luck.");
    expect(vlog.scenes.map((scene) => scene.text)).toEqual(["Bedroom, morning. Zee props the camera on the dresser.\nZEE: I have changed my mind four times.", "Street. She walks fast.\nZEE: Wish me luck."]);
    expect(vlog.note).toBe("GRWM for my first day, talking to camera");
    // A noise or a shout in capitals is not a place, and one place is no script.
    for (const text of ["BANG. The door goes.\nCRASH. The glass follows.", "KITCHEN. She pours coffee.\nShe misses."]) expect(readScript(text).kind, text).toBe("brief");
  });
});

describe("a year in a heading", () => {
  const read = (heading: string) => { const said = readScript(`${heading}\nA waitress wipes the counter while the radio plays and the rain comes down.`); if (said.kind !== "script") throw new Error("unread"); return said.scenes; };
  it("is when the scene is set and never how long it lasts", () => {
    for (const heading of ["INT. DINER - NIGHT (1950s)", "INT. DINER - NIGHT (1940s-1950s)", "INT. DINER, 1950s - NIGHT", "INT. DINER - NIGHT (1950-1960s)", "INT. ROLLER RINK - NIGHT (80s)"]) { const [scene, ...more] = read(heading); expect(more).toEqual([]); expect(scene!.durationSec ?? 0, heading).toBeLessThan(60); }
    expect(read("INT. DINER - NIGHT (30s)")[0]!.durationSec).toBe(30); expect(read("INT. DINER - NIGHT (80 seconds)")[0]!.durationSec).toBe(80); expect(read("INT. DINER - NIGHT (0-12s)")[0]!.durationSec).toBe(12);
  });
});
