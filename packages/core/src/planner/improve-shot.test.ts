import { describe, expect, it } from "vitest";
import { heldToShot, improveShotSystem, shotFacts, type ImprovableShot } from "./improve-shot.js";
import { shownRules, SHOT_MAKING } from "./storyboard.js";
import { PLAN_TEMPLATES } from "./templates.js";
import { STYLE_PACKS } from "../styles/packs.js";
import { styleProfile } from "../styles/profile.js";

const WORDS = "Tom stands frame-left at the bench in a lit bus shelter, a green glove in his hand, and turns to Rosa frame-right under her black umbrella.";
const shot = (over: Partial<ImprovableShot> = {}): ImprovableShot => ({
  prompt: `${WORDS} Opens with: Tom frame-left with the glove, his back half turned; Rosa frame-right. Motion: First, Tom turns and sees her bare hand. Finally, Tom holds out the glove. Ends with: Tom holds the glove out across the frame to Rosa.\nPeople in frame are limited to Tom and Rosa (at most two people).`,
  durationSec: 4, cameraPresetId: "static", framing: "medium", mood: "quiet", lighting: "golden-hour", cut: "hard",
  spec: { shotType: "medium", camera: { motion: "static", viewpoint: "eye level" }, subjects: [{ castId: "c1", label: "Tom", action: "" }, { castId: "c2", label: "Rosa", action: "" }], purpose: "The small kindness", sound: { dialogue: [{ who: "Tom", line: "Is this yours?" }] } },
  ...over,
});
const film = { brief: "A lost glove finds its owner.", format: "short-story", people: [{ name: "Tom", look: "man, 30s, red coat" }, { name: "Rosa", look: "old woman, grey hair" }, { name: "Ivo", look: "boy, 9" }] };
const held = (after: string, over: Partial<ImprovableShot> = {}, ctx: Partial<Parameters<typeof heldToShot>[4]> = {}) => heldToShot(shot(over), WORDS, after, ["Tom", "Rosa"], { ...film, ...ctx });

describe("what Improve is told about a shot of a storyboard", () => {
  it("everything the shot already says, each a line, with nothing it does not say", () => {
    expect(shotFacts(shot())).toEqual([
      "Size: medium, eye level.", "Length: 4 seconds, time for 2 actions.", "Camera: still.",
      "First frame: Tom frame-left with the glove, his back half turned; Rosa frame-right.",
      "What happens, in order: First, Tom turns and sees her bare hand. Finally, Tom holds out the glove.",
      "Last frame: Tom holds the glove out across the frame to Rosa.",
      'Said in it, by a voice of its own: Tom: "Is this yours?"',
      "Mood: quiet.", "Light: golden hour.", "Why it is in the film: The small kindness.",
    ]);
    expect(shotFacts({ prompt: "Rain.", durationSec: 3, cameraPresetId: "push-in", framing: "", mood: "", lighting: "", cut: "hard" }).join(" ")).toMatch(/^Length: 3 seconds, time for 2 actions\. Camera: .*push/i);
    // Who comes in later is not in the first frame, and clothes for this shot alone are said.
    const night = shotFacts(shot({ prompt: "Tom sits up in bed. Tom wears sleepwear in this shot, not the usual clothes.", spec: { ...shot().spec!, subjects: [{ label: "Tom", action: "" }, { label: "Rosa", action: "", enters: true }] } })).join(" ");
    expect(night).toContain("comes in during the shot: Rosa.");
    expect(night).toContain("Tom wears sleepwear in this shot, not the usual clothes.");
  });
  it("the storyboard's own account of a shot, its film's kind and style, and the size of the prompt", () => {
    for (const pack of [null, ...STYLE_PACKS.map((row) => row.id)]) for (const format of ["ugc-ad", "explainer", "music-video", "short-story"]) {
      const system = improveShotSystem({ film: shownRules({ format, stylePackId: pack }, false, true), facts: shotFacts(shot(), pack), context: "Tom: man, 30s.", modelId: "kwaivgi/kling-v4.0", maxChars: 640 });
      expect(system, `${pack} ${format}`).toContain(SHOT_MAKING);
      expect(system).toContain("Keep it under 640 characters.");
      expect(system).toContain(`time for ${Math.max(1, Math.floor(4 / styleProfile(pack).beatSec))} action`);
      if (styleProfile(pack).staging) expect(system).toContain(styleProfile(pack).staging);
      // The picture a clip starts from is drawn from these words too, so they are never cut down to motion, and one shot is not told to count the film's.
      expect(system).not.toMatch(/describe only motion|never what the picture already shows|one in six|every three shots/);
    }
    const live = improveShotSystem({ film: shownRules({ format: "short-story" }, false, true), facts: [], modelId: null });
    expect(live).not.toMatch(/cel animation|clay|watercolou?r/i);
  });
  it("a script's own speakers speak, whatever its kind", () => {
    const explainer = PLAN_TEMPLATES.find((row) => row.id === "explainer")!;
    expect(shownRules({ format: explainer.id }, false).join(" ")).toContain("Nobody on screen speaks");
    expect(shownRules({ format: explainer.id }, true).join(" ")).not.toContain("Nobody on screen speaks");
  });
});

describe("what comes back is held to the shot", () => {
  it("clearer words about the same moment pass as they are", () => {
    const better = "In a bus shelter's pool of lamplight, Tom stands frame-left at the wet bench with a small green knitted glove in his hand, and turns to Rosa, frame-right under a dripping black umbrella.";
    expect(held(better)).toEqual({ words: better, faults: [] });
    expect(held(WORDS)).toEqual({ words: WORDS, faults: [] });
  });
  it("a second camera, another size, the wrong side, somebody else's shot and a lost person are each said in plain words", () => {
    expect(held(`${WORDS} The camera pushes in fast.`).faults.join(" ")).toMatch(/camera|pick/i);
    expect(held(`Extreme wide shot of the street. ${WORDS}`).faults.join(" ")).toContain("extreme-wide");
    expect(held(WORDS.replace("frame-left", "frame-X").replace("frame-right", "frame-left").replace("frame-X", "frame-right")).faults).toContain("Tom is frame-left in this shot, not frame-right.");
    expect(held(`${WORDS} Ivo watches from the kerb.`).faults).toContain("Ivo is not in this shot.");
    expect(held(WORDS.replace("Rosa", "an old woman")).faults).toContain("The words no longer name Rosa.");
  });
  it("a line stays word for word, in quotation marks or after a name as a script sets it", () => {
    const script = "Tom holds up the glove.\nTOM: Is this yours?";
    const check = (after: string) => heldToShot(shot({ prompt: script }), script, after, ["Tom"], film).faults;
    expect(check("Tom lifts the glove into the light.\nTOM: Is this yours?")).toEqual([]);
    expect(check("Tom lifts the glove into the light and asks if it is hers.")).toEqual(['The words lost or changed a line that stays word for word: "Is this yours?"']);
    const quoted = 'Tom says "Is this yours?" and waits.';
    expect(heldToShot(shot({ prompt: quoted, spec: {} }), quoted, 'Tom says "Yours?" and waits.', ["Tom"], film).faults).toHaveLength(1);
  });
  it("a line the shot says by its own voice is not written into its words as well", () => {
    const better = "In a pool of lamplight Tom stands frame-left at the bench, a green glove in his hand, and turns to Rosa frame-right under her black umbrella";
    // Said in passing, it goes and the picture stays; said some other way, it is asked for again.
    expect(held(`${better} and says, "Is this yours," as the rain falls.`)).toEqual({ words: `${better} and speaks as the rain falls.`, faults: [] });
    expect(held(`${better}, "Is this yours?" on his lips.`).faults).toContain('"Is this yours?" is said by a voice of its own: leave it out of the words.');
  });
  it("the new words are corrected like a planned shot's, by the film's own style", () => {
    const acted = `${WORDS} Tears well in her eyes.`;
    expect(held(acted).words).not.toMatch(/tears/i);
    expect(held(acted, {}, { stylePackId: "cel" }).words).toMatch(/tears/i);
  });
  it("a fault the shot already had is not laid at the new words' door", () => {
    // Its words open wide and its size says medium: the person set it so.
    const wide = `Wide shot of the street. ${WORDS}`;
    expect(heldToShot(shot({ prompt: wide }), wide, `${wide.replace("the street", "the empty wet street")}`, ["Tom", "Rosa"], film).faults).toEqual([]);
  });
});
