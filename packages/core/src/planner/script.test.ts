import { describe, expect, it } from "vitest";
import { readScript, slugWords } from "./script.js";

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
