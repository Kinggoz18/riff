import { describe, expect, it } from "vitest";
import { shotIncoherence, type CoherenceContext } from "./coherence.js";
import { directShots, type DirectionContext } from "./direct.js";
import { parsePlan, type PlannedShot } from "./parse.js";
import { mirrored, parseLayout, propsInWords, showsCross, spatialFaults, spatialLine, spatialPlans, spatialRepair } from "./spatial.js";
import { SOAP_AFTER, SOAP_AFTER_PEOPLE, SOAP_BRIEF, SOAP_FIFTH, SOAP_FIFTH_PEOPLE, SOAP_FOURTH, SOAP_FOURTH_PEOPLE, SOAP_PLAN, SOAP_SCENES, SOAP_THIRD, SOAP_THIRD_PEOPLE } from "./direct.fixture.js";

const shot = (over: Partial<PlannedShot>): PlannedShot => ({ prompt: "Ada walks in.", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], purpose: "x", ...over });
type PlannedLayoutProps = Array<{ name: string; side: "left" | "right" }>;
const two = [{ name: "Ada", look: "30s, red coat" }, { name: "Ben", look: "40s, grey suit" }];
const spatial = (rows: ReturnType<typeof shotIncoherence>) => rows.filter((row) => ["side", "facing", "shoulder"].includes(row.invariant));

/** The fixes and the check, the way the plan worker runs them. */
function settle(shots: readonly PlannedShot[], ctx: DirectionContext) {
  const fixed = directShots(shots, ctx);
  const check: CoherenceContext = { keepWords: ctx.keepWords, keepLengths: ctx.keepLengths, limits: ctx.limits, layout: ctx.layout, scene: ctx.scene, ...(ctx.people ? { people: [...ctx.people, ...fixed.characters] } : {}) };
  return { ...fixed, left: shotIncoherence(fixed.shots, check) };
}
const plain = (shots: PlannedShot[], ctx: Partial<DirectionContext> = {}) => settle(shots, { brief: "x", hasScene: true, people: two, ...ctx });

describe("five recorded plans of one brief", () => {
  const story = { brief: SOAP_BRIEF, hasScene: true, genre: "comedy" };
  const plans: Array<[string, PlannedShot[], DirectionContext]> = [
    ["the first plan", SOAP_PLAN, { brief: SOAP_BRIEF, hasScene: true }],
    ["the second", SOAP_AFTER, { ...story, people: SOAP_AFTER_PEOPLE, scene: SOAP_SCENES.after }],
    ["the third", SOAP_THIRD, { ...story, people: SOAP_THIRD_PEOPLE, scene: SOAP_SCENES.third }],
    ["the fourth", SOAP_FOURTH, { ...story, people: SOAP_FOURTH_PEOPLE, scene: SOAP_SCENES.fourth }],
    ["the fifth", SOAP_FIFTH, { ...story, people: SOAP_FIFTH_PEOPLE, scene: SOAP_SCENES.fifth }],
  ];

  it.each(plans)("%s has nobody on the wrong side or facing the wrong way after the fixes, and no other invariant broken", (_name, shots, ctx) => {
    const { shots: fixed, left } = settle(shots, ctx);
    expect(left).toEqual([]);
    expect(fixed).toHaveLength(shots.length);
    expect(fixed.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line })))).toEqual(shots.map((row) => row.dialogue?.map(({ who, line }) => ({ who, line }))));
    // Fixing it again changes no side.
    expect(spatial(settle(fixed, ctx).left)).toEqual([]);
  });

  const fifth = plans[4]![2];
  const names = SOAP_FIFTH_PEOPLE.map((row) => row.name);

  it("the fifth plan's spatial plan comes from the trucks: each owner stands on their truck's side", () => {
    const plan = spatialPlans(SOAP_FIFTH, { names, scene: SOAP_SCENES.fifth }).get("")!;
    expect([...plan.sides]).toEqual([["Marco", "left"], ["Linda", "right"]]);
    expect([...plan.from.values()]).toEqual(["prop", "prop"]);
    expect(plan.props).toEqual([{ name: "red taco truck", side: "left" }, { name: "yellow taco truck", side: "right" }]);
    expect(spatialLine(plan)).toContain("Marco stands frame-left and faces camera-right");
  });

  it("the fifth plan, as saved, faces them away from each other in shots 2 and 3 and swaps their sides from shot 4 on", () => {
    const faults = spatialFaults(SOAP_FIFTH, { names, scene: SOAP_SCENES.fifth });
    expect(faults.filter((row) => row.kind === "facing").map((row) => row.shot).filter((n, i, all) => all.indexOf(n) === i)).toEqual([2, 3]);
    expect([...new Set(faults.filter((row) => row.kind === "side").map((row) => row.shot))]).toEqual([4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17]);
  });

  it("the repair turns each wrong shot round as one frame, and turns a look toward the other person", () => {
    const { shots } = settle(SOAP_FIFTH, fifth);
    expect(shots[1]!.prompt).toContain("steps down from red taco truck frame-left");
    expect(shots[1]!.prompt).toContain("turns to face camera-right toward yellow truck");
    expect(shots[2]!.prompt).toContain("Marco frame-left facing camera-right and Linda in yellow apron stepping down from yellow taco truck frame-right");
    expect(shots[2]!.prompt).toContain("turns to face camera-left toward Marco");
    expect(shots[3]!.prompt).toMatch(/^Marco frame-left faces camera-right, Linda visible over his right shoulder in background, Marco uncrosses arms and points camera-right/);
    expect(shots[5]!.prompt).toMatch(/^Linda frame-right faces camera-left, Marco visible in background frame-left/);
    expect(shots[7]!.prompt).toContain("takes two quick steps camera-left across asphalt toward Marco");
    expect(shots[13]!.prompt).toContain("turning counterclockwise to face camera-left again toward Marco");
    // The establishing wide and the last wide already agreed with the layout and are left alone.
    expect(shots[0]!.prompt).toBe(SOAP_FIFTH[0]!.prompt);
    expect(shots[17]!.prompt).toBe(SOAP_FIFTH[17]!.prompt);
    // A listener a fix adds stands on their own side.
    for (const row of shots) { const over = /Seen over (\w+)'s shoulder: \1 at the frame-(left|right) edge/.exec(row.blocking ?? ""); if (over) expect(over[2]).toBe(over[1] === "Marco" ? "left" : "right"); }
  });
});

describe("where a spatial plan comes from", () => {
  const wide = shot({ prompt: "Wide shot: Ada frame-left at the counter, Ben frame-right by the door.", shotType: "wide", cast: ["Ada", "Ben"] });

  it("the planner's own layout comes first, then the prop a person belongs to, then the first wide shot, then the first shot that places them", () => {
    const layout = parseLayout([{ place: "", people: [{ name: "Ada", side: "right" }, { name: "Ben", side: "frame-left" }], props: [] }]);
    expect([...spatialPlans([wide], { names: ["Ada", "Ben"], layout }).get("")!.sides]).toEqual([["Ada", "right"], ["Ben", "left"]]);
    const vans = { props: "Blue van frame-left, green van frame-right" };
    const owned = [shot({ prompt: "Medium shot of Ada frame-left.", cast: ["Ada"] }), shot({ prompt: "Ada climbs out of the green van and Ben leans against the blue van.", cast: ["Ada", "Ben"] })];
    const plan = spatialPlans(owned, { names: ["Ada", "Ben"], scene: vans }).get("")!;
    expect([[...plan.sides], [...plan.from.values()]]).toEqual([[["Ada", "right"], ["Ben", "left"]], ["prop", "prop"]]);
    const late = [shot({ prompt: "Close shot of Ada frame-right.", shotType: "close", cast: ["Ada"] }), wide];
    expect(spatialPlans(late, { names: ["Ada", "Ben"] }).get("")!.from.get("Ada")).toBe("wide");
    expect(spatialPlans([late[0]!], { names: ["Ada", "Ben"] }).get("")!.from.get("Ada")).toBe("first");
  });

  it("a layout the planner writes is read from the plan, and a person may be placed by their prop", () => {
    const plan = parsePlan(JSON.stringify({ shots: [{ prompt: "p", durationSec: 4 }], layout: [{ place: "", people: [{ name: "Ada", side: "", by: "green van" }], props: [{ name: "green van", side: "right" }, { name: "x", side: "middle" }] }] }));
    if ("error" in plan) throw new Error("unreadable");
    expect(plan.layout).toEqual([{ place: "", people: [{ name: "Ada", side: null, by: "green van" }], props: [{ name: "green van", side: "right" }] }]);
    expect(spatialPlans([shot({})], { names: ["Ada"], layout: plan.layout }).get("")!.sides.get("Ada")).toBe("right");
  });

  it("reads the fixed props from a scene's words", () => {
    expect(propsInWords("Red taco truck frame-left, yellow taco truck frame-right, white parking lines on asphalt")).toEqual([{ name: "red taco truck", side: "left" }, { name: "yellow taco truck", side: "right" }]);
    expect(mirrored("Ada frame-left looks camera-right over Ben's left shoulder, turning clockwise.")).toBe("Ada frame-right looks camera-left over Ben's right shoulder, turning counterclockwise.");
  });
});

describe("edge cases", () => {
  const wide = shot({ prompt: "Wide shot: Ada frame-left at the counter, Ben frame-right by the door.", shotType: "wide", cast: ["Ada", "Ben"] });

  it("three people in a place: one misplaced person is put back, and a look goes to whoever it is aimed at", () => {
    const three = [...two, { name: "Cy", look: "20s, green cap" }];
    const start = shot({ prompt: "Wide shot: Ada frame-left, Ben frame-right, Cy frame-right behind Ben.", shotType: "wide", cast: ["Ada", "Ben", "Cy"] });
    const out = plain([start, shot({ prompt: "Medium shot: Ada frame-left, Ben frame-right, Cy frame-left between them.", cast: ["Ada", "Ben", "Cy"] }), shot({ prompt: "Medium shot of Cy frame-right, looking camera-right at Ada.", cast: ["Cy"] }), shot({ prompt: "Medium shot of Cy frame-right, looking camera-right.", cast: ["Cy"] })], { people: three });
    expect(out.left).toEqual([]);
    expect(out.shots[1]!.prompt).toBe("Medium shot: Ada frame-left, Ben frame-right, Cy frame-right between them.");
    expect(out.shots[2]!.prompt).toContain("looking camera-left at Ada");
    // With three people and nobody named, a look is not guessed.
    expect(out.shots[3]!.prompt).toContain("looking camera-right.");
  });

  it("a walk past each other is a real cross: the new sides hold from then on, and a later slip back is repaired", () => {
    const cross = shot({ prompt: "Wide shot: Ada walks past Ben to the door.", shotType: "wide", cast: ["Ada", "Ben"], endState: "Ada stands frame-right at the door, Ben frame-left." });
    expect(showsCross(cross, ["Ada", "Ben"])).toBe(true);
    expect(showsCross(shot({ prompt: "Ada clasps her hands in front of her, a shadow behind him." }), ["Ada", "Ben"])).toBe(false);
    const after = shot({ prompt: "Medium shot of Ada frame-right, looking camera-left at Ben.", cast: ["Ada"] });
    const slip = shot({ prompt: "Medium shot of Ada frame-left, looking camera-right at Ben.", cast: ["Ada"] });
    const out = plain([wide, cross, after, slip]);
    expect(out.left).toEqual([]);
    expect(out.shots[1]!.prompt).toBe(cross.prompt);
    expect(out.shots[2]!.prompt).toBe(after.prompt);
    expect(out.shots[3]!.prompt).toBe(after.prompt);
  });

  it("a reverse angle keeps the line: one that flips the sides is turned back, one that holds them is left", () => {
    const flipped = shot({ prompt: "Reverse angle, medium shot of Ben frame-left looking camera-right at Ada.", cast: ["Ben"] });
    const held = shot({ prompt: "Reverse angle, medium shot of Ben frame-right looking camera-left at Ada.", cast: ["Ben"] });
    const out = plain([wide, flipped, held]);
    expect(out.left).toEqual([]);
    expect(out.shots[1]!.prompt).toBe(held.prompt);
    expect(out.shots[2]!.prompt).toBe(held.prompt);
  });

  it("a person who enters from off screen takes the side they enter on", () => {
    const out = plain([shot({ prompt: "Medium shot of Ada frame-left at the counter.", cast: ["Ada"] }), shot({ prompt: "Wide shot: Ben enters from frame-right and stops at the door.", shotType: "wide", cast: ["Ben"] }), shot({ prompt: "Medium shot of Ben frame-right, looking camera-right at Ada.", cast: ["Ben"] })]);
    expect(out.left).toEqual([]);
    expect(out.shots[2]!.prompt).toContain("looking camera-left at Ada");
  });

  it("the side someone comes in by, leaves by or goes to is the way they go, not where they stand", () => {
    const pair = (prompt: string, over: Partial<PlannedShot> = {}) => plain([shot({ prompt: "Wide shot: Ada frame-left faces camera-right, Ben frame-right faces camera-left.", shotType: "wide", cast: ["Ada", "Ben"] }), shot({ prompt, cast: ["Ada", "Ben"], ...over })]).shots[1]!;
    for (const own of [
      "The gallery is empty. Ada swings in from frame-right on the rope, looking camera-right toward the lantern-room door.",
      "Ada runs in from frame-right and stops at the rail.",
      "Ben enters frame-left with a tray.",
      "Ada walks out of the shot frame-right.",
      "Ada exits frame-right.",
      "Ada crosses to frame-right and sits.",
      "Ada is thrown to frame-right by the blast.",
      "Ada steps frame-right and draws the blade.",
      "Ada waits as the camera slides to frame-right.",
    ]) expect(pair(own).prompt).toBe(own);
    // What someone does while they stand there is still a place, and is put right.
    expect(pair("Ada rides frame-right beside the stone wall.").prompt).toBe("Ada rides frame-left beside the stone wall.");
    expect(pair("Ada stands frame-right.").prompt).toBe("Ada stands frame-left.");
    expect(pair("Ben walks in and waits frame-left.").prompt).toBe("Ben walks in and waits frame-right.");
    expect(pair("Ada steps down from the cart frame-right.").prompt).toBe("Ada steps down from the cart frame-left.");
  });
  it("someone who is only near is not the one looking, and a part of someone is not their place", () => {
    const pair = (prompt: string) => plain([shot({ prompt: "Wide shot: Ada frame-left faces camera-right, Ben frame-right faces camera-left.", shotType: "wide", cast: ["Ada", "Ben"] }), shot({ prompt, cast: ["Ada", "Ben"] })]).shots[1]!.prompt;
    for (const own of [
      "Ada holds the card upright between herself and Ben, looking camera-right at him.",
      "Ada hangs beside Ben, legs tucked under her, looking camera-right.",
      "Ada drops onto Ben's broad back frame-left.",
      "Ada drops onto Ben\u2019s back frame-left.",
    ]) expect(pair(own)).toBe(own);
    // The same words are put right when they are wrong.
    expect(pair("Ada holds the card between herself and Ben, looking camera-left at him.")).toBe("Ada holds the card between herself and Ben, looking camera-right at him.");
    expect(pair("Ben waits beside Ada, looking camera-right.")).toBe("Ben waits beside Ada, looking camera-left.");
  });
  it("reads a side however its hyphen is written, and changes only the side", () => {
    const pair = (prompt: string) => plain([shot({ prompt: "Wide shot: Ada frame-left faces camera-right, Ben frame-right faces camera-left.", shotType: "wide", cast: ["Ada", "Ben"] }), shot({ prompt, cast: ["Ada", "Ben"] })]).shots[1]!.prompt;
    expect(pair("Ada stands frame\u2011left, Ben waits frame\u2011left.")).toBe("Ada stands frame\u2011left, Ben waits frame\u2011right.");
    expect(pair("Ada stands frame\u2011right, looking camera\u2011left at Ben.")).toBe("Ada stands frame\u2011left, looking camera\u2011right at Ben.");
  });
  it("someone who goes over to the other side is wherever the next words put them", () => {
    const out = plain([
      shot({ prompt: "Wide shot: Ada frame-left faces camera-right, Ben frame-right faces camera-left.", shotType: "wide", cast: ["Ada", "Ben"] }),
      shot({ prompt: "Medium shot: Ada crosses to frame-right and sits.", cast: ["Ada", "Ben"] }),
      shot({ prompt: "Close shot of Ada frame-right.", cast: ["Ada"] }),
      shot({ prompt: "Medium shot of Ada frame-left.", cast: ["Ada"] }),
    ]);
    expect(out.shots[2]!.prompt).toBe("Close shot of Ada frame-right.");
    expect(out.shots[3]!.prompt).toBe("Medium shot of Ada frame-right.");
  });

  it("a one-person short has no line to keep", () => {
    const alone = [shot({ prompt: "Medium shot of Ada frame-left at the window, looking camera-left.", cast: ["Ada"] }), shot({ prompt: "Medium shot of Ada frame-right at the stove.", cast: ["Ada"] })];
    const out = plain(alone, { people: [two[0]!] });
    expect(out.left).toEqual([]);
    expect(out.shots.map((row) => row.prompt)).toEqual(alone.map((row) => row.prompt));
  });

  it("a new place starts its own spatial plan", () => {
    const kitchen = shot({ prompt: "Wide shot: Ada frame-left, Ben frame-right in the kitchen.", shotType: "wide", cast: ["Ada", "Ben"], location: "kitchen" });
    const garden = shot({ prompt: "Wide shot: Ada frame-right, Ben frame-left in the garden.", shotType: "wide", cast: ["Ada", "Ben"], location: "garden" });
    const back = shot({ prompt: "Medium shot of Ada frame-right in the kitchen.", cast: ["Ada"], location: "kitchen" });
    const out = plain([kitchen, garden, back]);
    expect(out.left).toEqual([]);
    expect(out.shots[1]!.prompt).toBe(garden.prompt);
    expect(out.shots[2]!.prompt).toBe("Medium shot of Ada frame-left in the kitchen.");
  });

  it("an object insert has nobody to place", () => {
    const insert = shot({ prompt: "Close shot of a brass key on the table, a cup frame-right.", framing: "insert", shotType: "close", cast: [] });
    const out = plain([wide, insert]);
    expect(out.left).toEqual([]);
    expect(out.shots[1]!.prompt).toBe(insert.prompt);
  });

  it("a script's sides are reported and never rewritten", () => {
    const script = [wide, shot({ prompt: "Medium shot of Ada frame-right, looking camera-right at Ben.", cast: ["Ada"], durationSec: 7 })];
    const out = plain(script, { keepWords: true });
    expect(out.shots.map((row) => [row.prompt, row.durationSec])).toEqual(script.map((row) => [row.prompt, row.durationSec]));
    expect(spatial(out.left).map((row) => [row.shot, row.invariant])).toEqual([[2, "side"]]);
  });

  it("a music-video shot keeps its length and its performer's side", () => {
    const out = plain([wide, shot({ prompt: "Medium shot of Ada frame-right, singing camera-right toward Ben.", cast: ["Ada"], durationSec: 9 })], { format: "music-video", keepLengths: true });
    expect(out.left).toEqual([]);
    expect([out.shots[1]!.prompt, out.shots[1]!.durationSec]).toEqual(["Medium shot of Ada frame-left, singing camera-right toward Ben.", 9]);
  });

  describe("a look belongs to whoever is looking", () => {
    // Lines from two plans whose looks were all right as written: each was turned the wrong way for the reason beside it.
    const looksIn = (names: string[], sides: Array<[string, "left" | "right"]>, line: Partial<PlannedShot>) => {
      const layout = [{ place: "Here", people: sides.map(([name, side]) => ({ name, side })), props: [] }];
      const base = { prompt: "", durationSec: 5, location: "Here", shotType: "medium", cast: names } as unknown as PlannedShot;
      return spatialRepair([{ ...base, ...line }], { names, layout, scene: null }).shots[0]!;
    };
    const soap = (prompt: string) => looksIn(["Anselm", "Mira"], [["Anselm", "left"], ["Mira", "right"]], { prompt }).prompt;
    const whale = (prompt: string) => looksIn(["Elena", "Sky Whale"], [["Elena", "left"], ["Sky Whale", "right"]], { prompt }).prompt;
    it("a shoulder at the edge of the frame is not the person the next sentence is about", () => {
      const line = (way: string) => `Anselm stands beside the red truck, Mira's teal shoulder at the far right edge. He plants his free hand on the table and looks camera-${way} at Mira.`;
      expect(soap(line("right"))).toBe(line("right"));
      expect(soap(line("left"))).toBe(line("right"));
    });
    it("two looks in one sentence are each their own person's", () => {
      const both = "Wide shot of the table with Anselm frame-left hands on table looking camera-right and Mira frame-right standing at the table looking camera-left at Anselm.";
      expect(soap(both)).toBe(both);
    });
    it("a look after \"which\" is the one just named's, and nobody is turned from a thing on their own side", () => {
      const heron = (prompt: string, props: PlannedLayoutProps = []) => spatialRepair([{ prompt, durationSec: 5, location: "Here", shotType: "medium", cast: ["Ivo", "Heron"] } as unknown as PlannedShot], { names: ["Ivo", "Heron"], layout: [{ place: "Here", people: [{ name: "Ivo", side: "left" }, { name: "Heron", side: "right" }], props }], scene: null }).shots[0]!.prompt;
      const which = "Ivo sits frame-left looking camera-right toward the Heron, which stands frame-right with the silver fish and looks down camera-left.";
      expect(heron(which)).toBe(which);
      expect(heron(which.replace("camera-left", "camera-right"))).toBe(which);
      const float = "The Heron stands frame-right, looking down camera-left at the red float.";
      expect(heron(float, [{ name: "red float", side: "right" }])).toBe(float);
    });
    it("a long name is also known by its last word, and an eye that watches is its owner's", () => {
      for (const right of [
        "Elena crouches near the crowned head, facing the light while the whale looks camera-left at her.",
        "The whale's amber eye watches camera-left. Elena vaults across one high ridge.",
        "The Sky Whale's huge amber eye fills the edge, looking camera-left at her.",
      ]) { expect(whale(right)).toBe(right); expect(whale(right.replace("camera-left", "camera-right"))).toBe(right); }
    });
    it("a way two people share is not a look at each other, and neither is the way someone travels", () => {
      const race = (prompt: string) => looksIn(["Mina", "Sable"], [["Mina", "left"], ["Sable", "right"]], { prompt }).prompt;
      // A race to the right, as planned: each of these was turned to run left, while the shots between them still ran right.
      for (const way of [
        "Mina and Sable race level toward camera-right, each framed between separate pillars.",
        "Mina sits poised on the bicycle while Sable balances on the wall, both facing camera-right.",
        "Mina and Sable are stopped level before the entrance, each balanced on a bicycle and facing camera-right.",
        "Mina and Sable coast to a stop, facing camera-right.",
        "Sable rides camera-right along the wall.",
        "Sable pulls ahead and races toward camera-right.",
      ]) { expect(race(way)).toBe(way); expect(race(way.replace("camera-right", "camera-left"))).toBe(way.replace("camera-right", "camera-left")); }
      // One of them looking is still a look, and someone who goes to a person goes toward that person.
      expect(race("Mina and Sable brake. Sable looks camera-right.")).toBe("Mina and Sable brake. Sable looks camera-left.");
      expect(race("Sable rides hard, looking camera-right.")).toBe("Sable rides hard, looking camera-left.");
      expect(race("Sable rides camera-right toward Mina.")).toBe("Sable rides camera-left toward Mina.");
    });
    it("a look that says where it goes, and a side two people share, are the shot's own", () => {
      const pair = (prompt: string) => looksIn(["Ada", "Ben"], [["Ada", "left"], ["Ben", "right"]], { prompt }).prompt;
      for (const own of [
        "Ada stands frame-left and looks camera-left toward the harbour window.",
        "Ada stands frame-left and looks out camera-left over the water.",
        "Ben stands frame-right, looking ahead camera-right.",
        "Ada and Ben enter side by side from frame-left.",
        "Ada and Ben wait frame-right, under the clock.",
      ]) expect(pair(own)).toBe(own);
      expect(whale("Elena is frame-left looking camera-right at the Sky Whale frame-right, which looks ahead camera-right.")).toContain("looks ahead camera-right");
      // Aimed at the other person, by name or by pronoun, or at nothing at all, it is still a look between the two.
      expect(pair("Ada stands frame-left, looking camera-left at him.")).toBe("Ada stands frame-left, looking camera-right at him.");
      expect(pair("Ada stands frame-left, looking camera-left at Ben.")).toBe("Ada stands frame-left, looking camera-right at Ben.");
      expect(pair("Ada stands frame-left, looking camera-left.")).toBe("Ada stands frame-left, looking camera-right.");
      expect(pair("Ben stands frame-left.")).toBe("Ben stands frame-right.");
    });
    it("where someone kneels is not who looks, and a thing the plan does not know turns as it is written", () => {
      const kneels = "Elena kneels frame-left on the whale's crowned head, looking camera-right as she opens the lantern.";
      expect(whale(kneels)).toBe(kneels);
      const crane = "Elena waits at the rail while the crane turns camera-left over the deck.";
      expect(whale(crane)).toBe(crane);
    });
  });
  it("a turn away, a step back and a view from behind are the shot's own choice", () => {
    const away = [wide, shot({ prompt: "Medium shot of Ada frame-left, she turns away, facing camera-left.", cast: ["Ada"] }), shot({ prompt: "Medium shot of Ben frame-right, he steps back camera-right.", cast: ["Ben"] })];
    const out = plain(away);
    expect(out.left).toEqual([]);
    expect(out.shots.slice(1).map((row) => row.prompt)).toEqual(away.slice(1).map((row) => row.prompt));
  });

  it("a shot over a shoulder has that shoulder on its owner's side", () => {
    const over = shot({ prompt: "Medium shot of Ada frame-left, looking camera-right.", cast: ["Ada", "Ben"], blocking: "Seen over Ben's shoulder: Ben at the frame-left edge, back to the camera, not speaking.", dialogue: [{ who: "Ada", line: "Well?" }] });
    const out = plain([wide, over]);
    expect(out.left).toEqual([]);
    expect(out.shots[1]!.blocking).toContain("Ben at the frame-right edge");
  });

  it("a layout the planner wrote wins over the shots, which are turned to match it", () => {
    const layout = parseLayout([{ place: "", people: [{ name: "Ada", side: "right" }, { name: "Ben", side: "left" }], props: [] }]);
    const out = plain([wide], { layout });
    expect(out.left).toEqual([]);
    expect(out.shots[0]!.prompt).toBe("Wide shot: Ada frame-right at the counter, Ben frame-left by the door.");
  });
});

describe("a shot turned round", () => {
  it("turns the way people go as well as where they are", () => {
    expect(mirrored("Ada frame-right and nearest, flying toward the left; far ahead of her, frame-left, Bo; the tower far off at right")).toBe("Ada frame-left and nearest, flying toward the right; far ahead of her, frame-right, Bo; the tower far off at left");
    expect(mirrored("They cross from left to right, then swing back to the left.")).toBe("They cross from right to left, then swing back to the right.");
    expect(mirrored("The road runs from the left edge into the right half of the picture.")).toBe("The road runs from the right edge into the left half of the picture.");
  });
  it("leaves a body's own left and right alone, and what is no side at all", () => {
    for (const words of ["Ada swings her left, then her right.", "He puts the cup to the left hand and looks at the right one.", "pain goes to the left arm", "She has left. That is right.", "they left at noon"]) expect(mirrored(words), words).toBe(words);
  });
});
