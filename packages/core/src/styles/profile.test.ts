import { describe, expect, it } from "vitest";
import { genreCraft } from "../planner/genres.js";
import { planTemplate } from "../planner/templates.js";
import { OTHERS_ALIVE } from "../planner/as-if-there.js";
import { compileShot } from "../harness/compile.js";
import { MOTION_LINE } from "../harness/profiles/index.js";
import { STYLE_PACKS } from "./packs.js";
import { heldAngles, heldDrawings, photorealWithStyle, styleInAction, styleProfile, takesFastAction } from "./profile.js";

const KLING = "fal-ai/kling-video/o3/standard/reference-to-video";

describe("each style pack has one record the steps read (R)", () => {
  it("gives every built-in drawn or rendered pack its own record, and live action to the rest", () => {
    for (const pack of STYLE_PACKS) expect(styleProfile(pack.id).medium === "live", pack.id).toBe(pack.id === "realistic");
    for (const id of [null, undefined, "realistic", "style_custom_1"]) expect(styleProfile(id)).toMatchObject({ id: "live", medium: "live", photoreal: true, lensLooks: true, layoutMotion: MOTION_LINE, clipMotion: "", staging: "", checks: "" });
    expect(styleProfile(null).avoid).toEqual([]);
    expect(photorealWithStyle(true, "cel")).toBe(false);
    expect(photorealWithStyle(true, "realistic")).toBe(true);
  });

  it("keeps every style's layout line inside the room a planned shot keeps for it", () => {
    for (const pack of STYLE_PACKS) expect(styleProfile(pack.id).layoutMotion.length, pack.id).toBeLessThanOrEqual(MOTION_LINE.length);
  });

  it("gives every drawn or rendered pack its own staging, motion and check words, and never avoids what the pack asks for", () => {
    for (const pack of STYLE_PACKS.filter((row) => row.id !== "realistic")) {
      const style = styleProfile(pack.id);
      expect(style.photoreal || style.lensLooks, pack.id).toBe(false);
      for (const words of [style.staging, style.clipMotion, style.checks]) expect(words.length, pack.id).toBeGreaterThan(20);
      expect(style.layoutMotion).not.toMatch(/hips and feet|feet grip the ground/);
      const asks = pack.phrase.toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 3);
      for (const term of style.avoid) for (const word of asks) expect(term.toLowerCase(), `${pack.id}: ${term}`).not.toContain(word);
    }
  });
});

describe("the steps use the record", () => {
  const layout = { hasLayoutGuide: true, layoutCast: "people" as const, styled: true };
  it("sends a drawn layout the style's motion line, never the live one", () => {
    for (const id of ["cel", "clay", "pixel", "realistic-3d"]) {
      const style = styleProfile(id);
      const out = compileShot({ userText: "Volt punches the vault door off its hinges.", room: 6000, modelId: KLING, style, styleWords: STYLE_PACKS.find((p) => p.id === id)!.phrase, ...layout });
      expect(out.prompt, id).toContain(style.layoutMotion);
      expect(out.prompt, id).not.toContain(MOTION_LINE);
    }
  });

  it("sends a drawn take with no layout its own motion words and avoid list", () => {
    const style = styleProfile("clay");
    const out = compileShot({ userText: "Volt lifts the pearl.", room: 6000, modelId: KLING, features: { negativeField: true }, style, styleWords: "clay figures, soft studio light" });
    expect(out.prompt).toContain(style.clipMotion);
    expect(out.negative ?? "").toContain("smooth digital motion");
    expect(out.negative ?? "").not.toMatch(/clay/);
  });

  it("sends live action exactly what it sent with no record at all", () => {
    for (const extra of [{}, layout, { photoreal: true }, { ...layout, styled: false, photoreal: true }]) {
      const plain = compileShot({ userText: "Maya walks to the window and looks out.", room: 6000, modelId: KLING, ...extra });
      const live = compileShot({ userText: "Maya walks to the window and looks out.", room: 6000, modelId: KLING, ...extra, style: styleProfile(null) });
      expect(live.prompt).toBe(plain.prompt);
      expect(live.negative).toBe(plain.negative);
    }
  });
});

describe("the format rules follow the style", () => {
  it("sends live action each format's rules exactly, and a drawn film no footage, handheld kit or camera that films", async () => {
    const { PLAN_TEMPLATES, formatRulesFor } = await import("../planner/templates.js");
    for (const template of PLAN_TEMPLATES) {
      expect(formatRulesFor(template, true), template.id).toBe(template.rules);
      for (const [from] of template.styledWords ?? []) expect(template.rules, `${template.id}: ${from}`).toContain(from);
      const drawn = formatRulesFor(template, false);
      expect(drawn, template.id).not.toMatch(/\bfootage\b|\bhandheld\b|\bnatural light\b|a camera can show/i);
    }
    // A film whose shots are whole scenes is not told how one single view is cut to the next, and every other film is.
    for (const template of PLAN_TEMPLATES) for (const [from] of template.sceneWords ?? []) { expect(template.rules, `${template.id}: ${from}`).toContain(from); expect(formatRulesFor(template, true, { scenes: true })).not.toContain(from); }
    expect(formatRulesFor(PLAN_TEMPLATES.find((row) => row.id === "short-story")!, true, { scenes: true })).not.toMatch(/continue|one speaker per shot|cut between angles/);
    const ugc = PLAN_TEMPLATES.find((row) => row.id === "ugc-ad")!;
    expect(formatRulesFor(ugc, false)).toMatch(/^Format: UGC ad\. Vertical frame, staged as if the presenter holds the camera at arm's length\. The first shot is the hook/);
  });

  it("gives the action genre the motion gate and no other genre", async () => {
    const { GENRES } = await import("../planner/genres.js");
    expect(GENRES.filter((row) => row.motionGates).map((row) => row.id)).toEqual(["action"]);
  });
});

describe("each style moves the way that kind of animation moves", () => {
  const drawn = STYLE_PACKS.filter((pack) => pack.id !== "realistic").map((pack) => styleProfile(pack.id));
  it("tells the clip how it moves, in the words of its own craft", () => {
    const steps: Record<string, RegExp> = {
      cel: /about twelve drawings a second/, anime: /about twelve drawings a second, over detailed painted backgrounds, while light, weather and the camera move smoothly/, caricature: /about twelve drawings a second/, comic: /poses held like printed panels, with a hard snap/, painterly: /oil painting that has come to life: .* move fully/,
      watercolor: /watercolour painting that has come to life: .* move fully/, pixel: /about ten frames a second/, clay: /about twelve poses a second/, "realistic-3d": /smooth, with believable weight/,
    };
    expect(Object.keys(steps).sort()).toEqual(drawn.map((style) => style.id).sort());
    for (const style of drawn) expect(style.clipMotion, style.id).toMatch(steps[style.id]!);
  });
  it("a drawn clip is told, in so many words, not to move like a 3D film with a drawn surface", () => {
    for (const id of ["cel", "comic", "caricature"]) expect(styleProfile(id).clipMotion, id).toMatch(/No smooth 3D in-between motion, no parallax/);
    for (const style of drawn.filter((row) => row.flatCamera)) expect(style.clipMotion, style.id).toMatch(/depth blur/);
    // The render is the one that should move that way.
    expect(styleProfile("realistic-3d").clipMotion).not.toMatch(/drawings|held poses|flat/);
  });
  it("tells the planner what the style does well and what to plan around, each in its own words", () => {
    for (const style of drawn) {
      expect(style.staging, style.id).toMatch(/\bgood at\b|let weather, light and small details carry/);
      expect(style.staging, style.id).toMatch(/\bpoor at\b|looks wrong when/);
    }
    for (const key of ["clipMotion", "staging", "checks"] as const) expect(new Set(drawn.map((style) => style[key])).size, key).toBe(drawn.length);
  });
  it("gives a style that moves in small steps longer to read an action, and paint no longer than footage", () => {
    const sec = (id: string | null) => styleProfile(id).beatSec;
    expect([sec(null), sec("cel"), sec("comic"), sec("pixel"), sec("realistic-3d")]).toEqual([1.5, 1.5, 1.5, 1.5, 1.5]);
    for (const id of ["watercolor", "painterly"]) expect(sec(id), id).toBe(sec(null));
    expect(sec("clay")).toBeGreaterThan(sec(null));
  });
  it("asks for big moves only where the style's own words call them good", () => {
    for (const style of drawn) {
      const says = /good at (?:leaps|double takes, falls|strong angles|jumps and falls)|weight\. A body prepares/.test(style.staging);
      expect(style.bigMoves, style.id).toBe(says);
    }
    expect(styleProfile(null)).toMatchObject({ bigMoves: false, drawnFaces: false, cameras: null });
  });
  it("holds a finished clip at the style's own pace, for a still camera only", () => {
    expect(Object.fromEntries(STYLE_PACKS.map((pack) => [pack.id, heldDrawings(pack.id, "static")]))).toEqual({ cel: 12, anime: null, comic: 12, caricature: 12, watercolor: null, painterly: null, pixel: 10, clay: 12, realistic: null, "realistic-3d": null });
    // Live action is never touched, and neither is a shot whose camera moves or was left open.
    for (const pack of [null, undefined, "realistic", "my-own-pack"]) expect(heldDrawings(pack, "static")).toBeNull();
    for (const camera of ["pan-left", "push-in", "tilt-up", null, undefined]) expect(heldDrawings("cel", camera)).toBeNull();
  });
  it("holds only the angles whose camera is said to stand still, where a clip is cut between them", () => {
    const angles = [{ sec: 2, camera: "panning right with her" }, { sec: 2, camera: "held still, from straight above" }, { sec: 1, camera: "pushing in slowly" }, { sec: 3, camera: "still, level with the table" }, { sec: 2 }];
    expect(heldAngles("cel", angles, 10)).toEqual({ perSecond: 12, spans: [[2.1, 3.9], [5.1, 7.9]] });
    // Nothing is cut before the first or after the last, and a clip of one view is held from end to end.
    expect(heldAngles("cel", [{ sec: 2, camera: "held still" }, { sec: 2, camera: "panning" }, { sec: 2, camera: "still" }], 6)!.spans).toEqual([[0, 1.9], [4.1, 6]]);
    expect(heldAngles("cel", [{ sec: 5, camera: "held still" }], 6)).toEqual({ perSecond: 12, spans: [[0, 6]] });
    // The clip came back longer than it was planned, so every cut in it moved.
    expect(heldAngles("clay", angles, 20)!.spans).toEqual([[4.1, 7.9], [10.1, 15.9]]);
    for (const camera of ["a step nearer to her", "held at arm's length, tipping as she digs", "held for a beat, then a whip left", "scrolling right along with them", "held low, dropping with her", "static at first, then craning up", "still, until she turns", "locked on the door, leaning in", ""]) expect(heldAngles("cel", [{ sec: 2, camera }, { sec: 2, camera }], 4), camera).toBeNull();
    // What it looks at while it stands there may be doing anything.
    for (const camera of ["still, looking down at the landing", "held on the building", "locked, facing her", "held still on something small"]) expect(heldAngles("cel", [{ sec: 2, camera }], 2), camera).not.toBeNull();
    // A glance is over before a second drawing of it would come, and footage, a render and a fight keep every frame.
    expect(heldAngles("cel", [{ sec: 0.4, camera: "held still" }, { sec: 3, camera: "panning" }], 3.4)).toBeNull();
    for (const style of [null, "realistic", "realistic-3d"]) expect(heldAngles(style, angles, 10), String(style)).toBeNull();
    expect(heldAngles("cel", angles, 10, true)).toBeNull();
  });
  it("says how a scene is cut and looked at in it, where it is not moved through as a place is", () => {
    for (const style of drawn) {
      expect(Boolean(style.inAngles), style.id).toBe(style.id !== "realistic-3d");
      if (!style.inAngles) continue;
      const { rule, like, leastSec, lengths } = style.inAngles;
      expect(rule, style.id).toMatch(/^Each angle is/);
      // Its own examples are ones its camera can make, and one of them stands still.
      expect(like.some((camera) => /still|locked/.test(camera)), style.id).toBe(true);
      expect(like.join(" "), style.id).not.toMatch(/orbit|crane|circl|hand-?held|whip|\bround\b/);
      if (style.id === "pixel") expect(like.join(" ")).not.toMatch(/push|nearer/);
      expect(lengths.length > 0, style.id).toBe(leastSec > 0);
    }
    const least = (id: string) => styleProfile(id).inAngles!.leastSec;
    expect(least("clay")).toBeGreaterThan(least("cel")); for (const id of ["watercolor", "painterly"]) expect(least(id), id).toBe(least("cel"));
  });
  it("is asked to stir no further than it does: a held drawing is a good one, and a painting that hardly moves is not", () => {
    expect(styleProfile(null).stirs).toBe(1);
    for (const style of drawn) { expect(style.stirs, style.id).toBeGreaterThan(0); expect(style.stirs, style.id).toBeLessThanOrEqual(1); }
    for (const id of ["pixel", "clay"]) expect(styleProfile(id).stirs, id).toBeLessThan(styleProfile("cel").stirs);
    for (const id of ["watercolor", "painterly"]) expect(styleProfile(id).stirs, id).toBeGreaterThan(styleProfile("cel").stirs);
  });
  it("lets paint live: nothing tells it to hold still, and every frame the model draws is kept", () => {
    for (const id of ["watercolor", "painterly"]) {
      const style = styleProfile(id), said = `${style.clipMotion} ${style.staging} ${style.layoutMotion} ${style.inAngles!.rule} ${style.inAngles!.view}`;
      expect(said, id).not.toMatch(/moves gently|stays still|held poses?|unhurried|no sudden|few, |only holds|slowly/i);
      expect(said, id).toMatch(/move fully, with weight/);
      expect(style, id).toMatchObject({ flatCamera: false, cameras: null, drawings: 24, drawnFaces: true });
      for (const camera of ["static", "pan-left", null]) expect(heldDrawings(id, camera), id).toBeNull();
      expect(heldAngles(id, [{ sec: 4, camera: "held still" }], 4), id).toBeNull();
    }
  });
  it("tells the check that a held pose is the style and not a frozen take", () => {
    for (const style of drawn.filter((row) => row.flatCamera)) expect(style.checks, style.id).toMatch(/A pose that holds still .* not a frozen or broken take/);
    expect(styleProfile("clay").checks).toMatch(/hold completely still between moves are the style, not faults/);
  });
});

describe("a style in a fight", () => {
  const fighting = ["cel", "anime", "comic", "caricature", "watercolor", "painterly", "clay", "realistic-3d"], fight = genreCraft("action")!;
  it("keeps its line and colour, and drops its held poses and its flat camera", () => {
    for (const id of fighting) {
      const still = styleProfile(id), fast = styleInAction(id, fight);
      expect(takesFastAction(id), id).toBe(true);
      expect(fast, id).toMatchObject({ id, flatCamera: false, cameras: null, drawings: 24 });
      expect(fast.clipMotion, id).not.toMatch(/hold a clear key pose|poses held|held pose|only holds, pans/);
      expect(fast.clipMotion, id).toMatch(/camera (?:whips|races)/);
      expect(fast.staging, id).toMatch(/fight/);
      // Asked for nothing fast, it is the record every other film reads.
      expect(styleInAction(id, null), id).toEqual(still);
    }
    expect(styleInAction(null, fight).clipMotion).toMatch(/camera is in it/);
    expect(takesFastAction("pixel")).toBe(false);
  });
  it("is slowed only where the writer asks for it", () => {
    for (const id of [...fighting, null]) {
      expect(styleInAction(id, fight, "Mara flips through the beams.").clipMotion).toMatch(/ No slow motion\.$/);
      const slowed = styleInAction(id, fight, "Mara flips through the beams in slow motion.");
      expect(`${slowed.clipMotion} ${slowed.avoid.join(" ")}`).not.toMatch(/slow motion/);
    }
  });
  it("moves the same way in sport and in a chase, and calls each what it is", () => {
    for (const id of fighting) for (const genre of ["sport", "chase"]) {
      const { is, with: beside } = genreCraft(genre)!.fast!, { staging, clipMotion } = styleInAction(id, genreCraft(genre));
      expect(`${staging} ${clipMotion}`, `${id} ${genre}`).toContain(is);
      if (["cel", "anime", "comic", "painterly"].includes(id)) expect(clipMotion, `${id} ${genre}`).toContain(beside);
      expect(`${staging} ${clipMotion}`, `${id} ${genre}`).not.toMatch(/blows?\b/);
      expect(clipMotion).toMatch(/ No slow motion\.$/);
    }
  });
  it("is told how a kind with no fast action in it moves beside its own way, and may be slow where that kind is", () => {
    const ugc = planTemplate("ugc-ad")!.craft!, ad = genreCraft("commercial")!;
    expect(styleInAction(null, ugc).clipMotion).toBe(`${ugc.motion} No slow motion.`);
    expect(styleInAction(null, ad).clipMotion).toBe(ad.motion);
    // Told of busy hands, a model draws somebody: a shot with nobody in it is told what moves in it instead.
    const drama = genreCraft("drama")!;
    expect(styleInAction(null, drama, "", true).clipMotion).toBe(drama.motionAlone);
    expect(styleInAction("cel", drama, "", true).clipMotion).toBe(`${styleProfile("cel").clipMotion} ${drama.motionAlone}`);
    expect(drama.motionAlone).not.toMatch(/\b(?:hands?|heads?|whoever|people|speaks?)\b/);
    expect(styleInAction(null, ad, "", true).clipMotion).toBe(ad.motion);
    const render = styleInAction("realistic-3d", ad);
    expect(render.clipMotion).toBe(`${styleProfile("realistic-3d").clipMotion} ${ad.motion}`);
    expect(render.staging).toBe(styleProfile("realistic-3d").staging);
  });
  it("is told that whoever else is in it is alive, in footage and in a render that moves like it, and nowhere that nobody else is", () => {
    const drama = genreCraft("drama")!, fight = genreCraft("action")!, ugc = planTemplate("ugc-ad")!.craft!;
    for (const craft of [drama, ugc, fight]) {
      expect(styleInAction(null, craft, "", false, true).clipMotion, craft.id).toContain(`${craft.motion} ${OTHERS_ALIVE}`);
      expect(styleInAction(null, craft).clipMotion, craft.id).not.toContain(OTHERS_ALIVE);
    }
    for (const craft of [drama, fight]) expect(styleInAction("realistic-3d", craft, "", false, true).clipMotion, craft.id).toContain(OTHERS_ALIVE);
    // A drawn film's background stands as its own style says, and a view with nobody of the cast in it is told of no people at all.
    for (const id of ["cel", "watercolor", "pixel"]) expect(styleInAction(id, drama, "", false, true).clipMotion, id).not.toContain(OTHERS_ALIVE);
    expect(styleInAction(null, drama, "", true, true).clipMotion).toBe(drama.motionAlone);
  });
  it("goes with a camera that the shot's own words have travel, in a kind whose camera stands", () => {
    const drama = genreCraft("drama")!, comedy = genreCraft("comedy")!, romance = genreCraft("romance")!;
    for (const words of ["The camera slides round his side and down to his hands.", "She walks off, and the camera follows her to the bus."]) for (const craft of [drama, comedy]) {
      expect(styleInAction(null, craft, words).clipMotion, words).not.toMatch(/holds|stands still/);
      expect(styleInAction(null, craft, words).clipMotion, words).toMatch(/alive the whole time.*camera (?:moves|goes) with them/);
    }
    // A step nearer is what a quiet camera does, and words that say nothing of it leave it as it is.
    for (const words of ["", "The camera comes in on her hands.", "He goes to the door and slides the bolt."]) for (const craft of [drama, comedy]) expect(styleInAction(null, craft, words).clipMotion, words).toBe(craft.motion);
    expect(styleInAction(null, romance, "The camera slides round them.").clipMotion).toBe(romance.motion);
  });
});
