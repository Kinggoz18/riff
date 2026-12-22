import { describe, expect, it } from "vitest";
import { directionLints, directionLines, directShots } from "./direct.js";
import { applyPlanEdits, parseReview } from "./passes.js";
import { parsePlan, plannerSystem, type PlannedShot } from "./parse.js";
import { briefTone, PLAN_TEMPLATES, presenterFormat, selfFilmedFormat, speechRules, speechSeconds } from "./templates.js";
import { compileShot, onePlace, repeats } from "../harness/compile.js";
import { emptyMemory, type CastItem } from "../harness/memory.js";
import { referenceHandles, type ImageSlot } from "../provider/face.js";
import { hideCastNames } from "./names.js";

const shot = (over: Partial<PlannedShot>): PlannedShot => ({ prompt: "Maya walks in.", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], ...over });
const kinds = (shots: readonly PlannedShot[], ctx: Parameters<typeof directionLints>[1], kind: string) => directionLints(shots, ctx).filter((row) => row.kind === kind);

describe("how much is said comes from the format and the brief's tone", () => {
  it("no format rule fixes one short line a shot", () => {
    for (const format of PLAN_TEMPLATES) expect(format.rules).not.toMatch(/one short (?:spoken )?line|one or two short sentences/i);
    expect(directionLines({ format: "ugc-ad" }).join(" ")).not.toMatch(/short and plain/);
  });
  it("reads the pace the brief asks for from its own words", () => {
    expect(briefTone("A breathless infomercial for a water bottle")).toBe("fast");
    expect(briefTone("A calm morning by the lake")).toBe("calm");
    expect(briefTone("A man buys a taco")).toBeNull();
  });
  it("a presenter format is carried by the voice, with the hook as its first line", () => {
    const rules = speechRules("ugc-ad", "fast");
    expect(rules).toMatch(/speaks in most shots/);
    expect(rules).toMatch(/first shot/);
    expect(rules).toMatch(/nearly every shot/);
    expect(speechRules("influencer")).not.toMatch(/nearly every shot/);
  });
  it("a narrated format runs its narration through the cut, and a format with no speech gets nothing", () => {
    expect(speechRules("explainer")).toMatch(/narration runs through the cut/);
    expect(speechRules("music-video", "fast")).toBe("");
  });
  it("the planner is told the speech rules with the brief's tone", () => {
    const told = plannerSystem(["static"], { limits: null, format: "ugc-ad", tone: "fast" });
    expect(told).toContain(speechRules("ugc-ad", "fast"));
    expect(told).toContain('"delivery":""');
    expect(told).toContain('"voice":""');
  });
  it("flags a presenter format whose first shot is silent, and not one whose first shot speaks", () => {
    const silent = [shot({ prompt: "A bottle on a counter." }), shot({ dialogue: [{ who: "Maya", line: "Okay so this changed my mornings." }] })];
    expect(kinds(silent, { brief: "x", format: "ugc-ad" }, "hook")).toHaveLength(1);
    expect(kinds([...silent].reverse(), { brief: "x", format: "ugc-ad" }, "hook")).toHaveLength(0);
    expect(kinds(silent, { brief: "x", format: "short-story" }, "hook")).toHaveLength(0);
    // A pasted script opens the way its writer opened it.
    expect(kinds(silent, { brief: "x", format: "ugc-ad", keepWords: true }, "hook")).toHaveLength(0);
  });
  it("a shot's length follows the voice's measured pace once there is one", () => {
    const lines = [{ line: "one two three four five six seven eight nine ten eleven twelve thirteen" }];
    expect(speechSeconds(lines)).toBe(6);
    expect(speechSeconds(lines, 3.2)).toBe(5);
    expect(speechSeconds(lines, 1.8)).toBe(8);
  });
  it("the review may rewrite a line the planner wrote at about its length, never one the person wrote", () => {
    const shots = [shot({ dialogue: [{ who: "Maya", line: "This bottle keeps my water cold all day long." }] }), shot({ dialogue: [{ who: "Maya", line: "You need this now." }] })];
    const edits = parseReview('{"edits":[{"shot":1,"lines":[{"who":"Maya","line":"Okay so it is still cold. At four pm.","delivery":"amused, quick"}]},{"shot":2,"lines":[{"who":"Maya","line":"Honestly, just get one."}]}]}', 2)!;
    const opts = { words: null, motion: 200, fit: (text: string) => text };
    const free = applyPlanEdits(shots, edits, { ...opts, brief: "An ad that ends on the line: You need this now." });
    expect(free[0]!.dialogue).toEqual([{ who: "Maya", line: "Okay so it is still cold. At four pm.", delivery: "amused, quick" }]);
    expect(free[1]!.dialogue![0]!.line).toBe("You need this now.");
    const script = applyPlanEdits(shots, edits, { ...opts, keepWords: true });
    expect(script.map((row) => row.dialogue![0]!.line)).toEqual(shots.map((row) => row.dialogue![0]!.line));
    // A rewrite that is much longer, or gives the line to someone else, is not taken.
    const long = parseReview('{"edits":[{"shot":2,"lines":[{"who":"Maya","line":"Honestly you should go and get one of these today because it is great."}]},{"shot":1,"lines":[{"who":"Leo","line":"It is still cold at four."}]}]}', 2)!;
    expect(applyPlanEdits(shots, long, opts).map((row) => row.dialogue![0]!.line)).toEqual(shots.map((row) => row.dialogue![0]!.line));
  });
});

describe("a presenter keeps their delivery; a story keeps its rules", () => {
  const line = { who: "Maya", line: "It remembers so you do not have to." };
  const presenter = shot({ prompt: "Maya holds the bottle up, half-laughing at her own words as her eyes brighten.", motion: "She speaks warmly and sincerely, with genuine delight, then swallows and laughs with relief.", cast: ["Maya"], dialogue: [line], purpose: "The claim" });
  it("in a presenter format the delivery and small behaviour of a speaking shot stay as written", () => {
    for (const format of ["ugc-ad", "influencer", "talking-head"]) {
      expect(presenterFormat(format)).toBe(true);
      const { shots } = directShots([presenter], { brief: "An ad", format });
      expect(shots[0]!.prompt).toBe(presenter.prompt);
      expect(shots[0]!.motion).toBe(presenter.motion);
      expect(kinds([presenter], { brief: "An ad", format }, "feeling")).toHaveLength(0);
      expect(kinds([presenter], { brief: "An ad", format }, "micro")).toHaveLength(0);
    }
  });
  it("a silent shot of the same format, and any story shot, keep today's rules", () => {
    const silent = { ...presenter, dialogue: [] };
    expect(directShots([silent], { brief: "An ad", format: "ugc-ad" }).shots[0]!.motion).not.toMatch(/sincerely|swallows/);
    expect(directShots([presenter], { brief: "A story", format: "short-story" }).shots[0]!.motion ?? "").not.toMatch(/sincerely|swallows/);
    expect(directShots([{ ...presenter, dialogue: [{ who: "Narrator", line: "It remembers." }] }], { brief: "An ad", format: "ugc-ad" }).shots[0]!.motion ?? "").not.toMatch(/sincerely|swallows/);
  });
  it("a word taken out never leaves a joining word hanging", () => {
    const { shots } = directShots([shot({ prompt: "Ada sets the cup down.", motion: "She nods warmly and sincerely, with genuine delight, and turns to the door.", cast: ["Ada"] })], { brief: "A story", format: "short-story" });
    expect(shots[0]!.motion).not.toMatch(/\band,|\band\.|\bwith,|,\s*,/);
    expect(shots[0]!.motion).toMatch(/turns to the door/);
  });
  it("the planner of a presenter format is told the exception", () => {
    expect(directionLines({ format: "ugc-ad" }).join(" ")).toMatch(/speaks to the camera, say how the line is delivered as a process/);
    expect(directionLines({ format: "short-story" }).join(" ")).not.toMatch(/speaks to the camera, say how the line/);
  });
});

describe("no clock on what a person does", () => {
  it("takes the seconds off an action and keeps the action", () => {
    const timed = shot({ prompt: "Maya holds the bottle up.", motion: "She holds the bottle steady at shoulder height for two seconds, then gestures with her free hand toward it for three seconds while speaking.", cast: ["Maya"] });
    expect(kinds([timed], { brief: "x" }, "clock")).toHaveLength(1);
    const { shots, fixes } = directShots([timed], { brief: "x" });
    expect(shots[0]!.motion).toBe("She holds the bottle steady at shoulder height, then gestures with her free hand toward it while speaking.");
    expect(fixes.some((row) => row.kind === "clock")).toBe(true);
    expect(kinds(shots, { brief: "x" }, "clock")).toHaveLength(0);
  });
  it("covers every way of writing it, for any action", () => {
    for (const motion of ["He waits for about 2 seconds, then pours.", "After three seconds she turns the page.", "The dog sits for a few seconds and barks.", "She lifts the lid at the 2-second mark.", "They wave for another 1.5 seconds."]) {
      const { shots } = directShots([shot({ motion })], { brief: "x" });
      expect(shots[0]!.motion).not.toMatch(/second/);
      expect(shots[0]!.motion!.length).toBeGreaterThan(8);
    }
  });
  it("the camera and the shot keep their timing, and so does a spoken line", () => {
    const camera = shot({ motion: "The camera pushes in for two seconds, then holds on her hands." });
    expect(directShots([camera], { brief: "x" }).shots[0]!.motion).toBe(camera.motion);
    const said = shot({ prompt: 'Maya says "Wait for two seconds" and points.', dialogue: [{ who: "Maya", line: "Wait for two seconds" }] });
    expect(directShots([said], { brief: "x" }).shots[0]!.prompt).toBe(said.prompt);
  });
  it("on a pasted script only the fields Riff filled are touched", () => {
    const script = shot({ prompt: "She holds it for two seconds.", motion: "She holds it for two seconds." });
    const { shots } = directShots([script], { brief: "", keepWords: true });
    expect(shots[0]!.prompt).toBe(script.prompt);
    expect(shots[0]!.motion).toBe("She holds it.");
  });
});

describe("every line says how it is said", () => {
  it("reads the planner's delivery and a character's voice line", () => {
    const parsed = parsePlan('{"story":"s","characters":[{"name":"Maya","look":"a woman in a yellow raincoat","voice":"low and quick, a little hoarse"}],"shots":[{"prompt":"Maya holds the bottle.","durationSec":4,"cameraPreset":"static","mood":"","lighting":"","cut":"hard","references":[],"dialogue":[{"who":"Maya","line":"Still cold.","delivery":"amused, stressing cold"}]}]}', ["static"]);
    if ("error" in parsed) throw new Error("unreadable");
    expect(parsed.shots[0]!.dialogue).toEqual([{ who: "Maya", line: "Still cold.", delivery: "amused, stressing cold" }]);
    expect(parsed.characters).toEqual([{ name: "Maya", look: "a woman in a yellow raincoat", voice: "low and quick, a little hoarse" }]);
  });
  it("fills a missing delivery from the brief's tone, then the shot's mood, and never touches the line or a delivery already written", () => {
    const lines = [{ who: "Maya", line: "Still cold." }, { who: "Maya", line: "At four.", delivery: "flat" }];
    const fast = directShots([shot({ dialogue: lines })], { brief: "A breathless ad" }).shots[0]!.dialogue!;
    expect(fast.map((row) => row.line)).toEqual(["Still cold.", "At four."]);
    expect(fast[0]!.delivery).toMatch(/quick/);
    expect(fast[1]!.delivery).toBe("flat");
    expect(directShots([shot({ mood: "tense", dialogue: [lines[0]!] })], { brief: "A story" }).shots[0]!.dialogue![0]!.delivery).toMatch(/tense/);
    expect(directShots([shot({ dialogue: [lines[0]!] })], { brief: "A story", keepWords: true }).shots[0]!.dialogue![0]!.delivery).toBeTruthy();
    expect(kinds(directShots([shot({ dialogue: lines })], { brief: "x" }).shots, { brief: "x" }, "delivery")).toHaveLength(0);
  });
});

const item = (over: Partial<CastItem>): CastItem => ({ id: "c1", name: "Maya", kind: "person", sourceId: null, sheetAssetId: "ast_1", viewAssetIds: [], description: "braids and a leather jacket", pin: "named", references: [{ source: { type: "asset", id: "ast_1" }, role: "identity", strength: 1 }], identityAssets: [], ...over });

describe("a pictured thing goes by its own picture; a thing without one keeps its name", () => {
  const person: ImageSlot = { url: "p", role: "identity", strength: 1, character: "Maya", characterSource: "cast:c1" };
  const things = ["The bottle", "The drill", "The scooter", "The jacket", "The tablet"];
  it("every handle style gives a person and a thing each their own label", () => {
    for (const name of things) {
      const slots: ImageSlot[] = [person, { url: "o", role: "object", strength: 1, character: name }];
      for (const schema of [null, { components: { schemas: { Input: { type: "object", properties: { prompt: { type: "string", description: "Refer to images as @image1, @image2" }, image_urls: { type: "array" } } } } } }] as const) {
        const handles = referenceHandles(schema as never, slots, "");
        expect(handles.get("maya")).toBeTruthy();
        expect(handles.get(name.toLowerCase())).toBeTruthy();
        expect(handles.get(name.toLowerCase())).not.toBe(handles.get("maya"));
        const sent = hideCastNames(`Maya lifts ${name.toLowerCase()} to her shoulder. Keep ${name.toLowerCase()} exactly as in its picture.`, handles, ["Maya"]);
        expect(sent).not.toMatch(/character/);
        expect(sent).toContain(handles.get(name.toLowerCase())!);
      }
    }
  });
  it("two different things keep two labels, and pictures of one thing share one", () => {
    const handles = referenceHandles(null, [{ url: "a", role: "object", strength: 1, character: "The drill" }, { url: "b", role: "object", strength: 1, character: "The drill" }, { url: "c", role: "object", strength: 1, character: "The jacket" }], "");
    expect(handles.get("the drill")).toBe("Image 1");
    expect(handles.get("the jacket")).toBe("Image 3");
  });
  it("only people with no picture here get a stand-in word", () => {
    expect(hideCastNames("Maya lifts the scooter.", new Map(), ["Maya"])).toBe("the first character lifts the scooter.");
  });
});

describe("one shot says one place, once", () => {
  const places = [{ name: "Kitchen", dressing: "white tiles, a kettle on the hob", time: "morning", weather: "", sound: "" }, { name: "Small kitchen", dressing: "white tiles, a kettle on the hob, a narrow window", time: "morning", weather: "", sound: "" }, { name: "Garden", dressing: "a wooden bench under an apple tree", time: "morning", weather: "", sound: "" }];
  it("a place named inside another matching name is the same place said less exactly", () => {
    expect(onePlace(places, "", "Maya stands in the small kitchen.").map((row) => row.name)).toEqual(["Small kitchen"]);
    expect(onePlace(places, "", "Maya stands in the kitchen.").map((row) => row.name)).toEqual(["Kitchen"]);
  });
  it("of two different places the shot's own setting wins, then the one named first", () => {
    expect(onePlace(places, "the garden", "Maya walks from the kitchen out to the garden.").map((row) => row.name)).toEqual(["Garden"]);
    expect(onePlace(places, "", "Maya walks from the kitchen out to the garden.").map((row) => row.name)).toEqual(["Kitchen"]);
    expect(onePlace(places, "", "A street at night.")).toEqual([]);
  });
  it("compile adds one place line for a shot, never two", () => {
    const memory = { ...emptyMemory(), places };
    const sent = compileShot({ modelId: "kwaivgi/kling-v4.0", room: 2000, userText: "Maya pours water in the small kitchen.", memory });
    expect(sent.additions.filter((row) => row.id.startsWith("place-")).map((row) => row.id)).toEqual(["place-small kitchen"]);
  });
  it("a place line that only repeats the shot goes before anything is dropped, so the realism line outlives it", () => {
    expect(repeats("Kitchen: white tiles, a kettle on the hob, morning.", "Scene: a kitchen with white tiles and a kettle on the hob in the morning.")).toBe(true);
    expect(repeats("Kitchen: white tiles, a kettle on the hob, morning.", "Maya pours water.")).toBe(false);
    const memory = { ...emptyMemory(), places: [places[0]!], cast: [item({})] };
    const words = "Maya pours water in the kitchen. Scene: a kitchen with white tiles and a kettle on the hob in the morning.";
    const full = compileShot({ modelId: "kwaivgi/kling-v4.0", room: 2000, userText: words, memory, photoreal: true });
    expect(full.additions.some((row) => row.id.startsWith("place-"))).toBe(false);
    expect(full.dropped.find((row) => row.id.startsWith("place-"))?.reason).toMatch(/already says this/);
    // With room for only one more line, the realism line is the one kept.
    const realism = full.additions.find((row) => row.id === "photoreal")!;
    const tight = compileShot({ modelId: "kwaivgi/kling-v4.0", room: realism.text.length + 2, userText: words, memory: { ...memory, cast: [] }, photoreal: true });
    expect(tight.additions.map((row) => row.id)).toEqual(["photoreal"]);
  });
});

describe("a self-filmed format says how the camera frames, never what films it", () => {
  it("names the formats by how they are filmed", () => {
    expect(selfFilmedFormat("ugc-ad")).toBe(true);
    expect(selfFilmedFormat("explainer")).toBe(false);
    expect(selfFilmedFormat(null)).toBe(false);
  });
});
