import { describe, expect, it } from "vitest";
import { CAMERA_PRESETS } from "../cameras/presets.js";
import { STYLE_PACKS } from "../styles/packs.js";
import { styleProfile } from "../styles/profile.js";
import { parsePlan, plannerCameraIds, plannerSystem } from "./parse.js";
import { firstPlanPrompt } from "./repair.js";
import { planFieldRoom } from "./room.js";
import { directionLines } from "./direct.js";
import { filmRules, SHOT_MAKING, storyboardSystem, type StoryboardAsk } from "./storyboard.js";
import { PLAN_TEMPLATES } from "./templates.js";

const ask = (over: Partial<StoryboardAsk> = {}): StoryboardAsk => ({ source: "idea", cameras: plannerCameraIds(), fields: planFieldRoom(2500), limits: { min: 3, max: 15 }, ...over });
/** The same for an ad style that older projects still have: the one kind of film planned as single views. */
const views = (over: Partial<StoryboardAsk> = {}): StoryboardAsk => ask({ format: "talking-head", ...over });
const exampleShots = (text: string) => JSON.parse(`{${text.slice(text.indexOf('"shots":[', text.indexOf("AN EXAMPLE")))}}`) as { shots: Array<Record<string, unknown>> };

describe("the planner is told how a film is made before it is told what to avoid", () => {
  it("says how a shot becomes a clip, how a film is built of them, what suits this film, then what to send back", () => {
    for (const source of ["idea", "script", "text"] as const) for (const film of [ask({ source }), views({ source })]) {
      const text = storyboardSystem(film);
      const at = ["HOW A SHOT IS MADE", source === "idea" ? "HOW TO BUILD THE FILM" : "HOW TO SHOOT IT", "THIS FILM", "WHAT TO RETURN", "AN EXAMPLE OF THE SHAPE"].map((title) => text.indexOf(title));
      expect(at.every((n) => n > 0), source).toBe(true);
      expect(at, source).toEqual([...at].sort((a, b) => a - b));
      expect(text.includes(SHOT_MAKING), source).toBe(film.format === "talking-head");
    }
  });
  it("puts the person's own words last, set apart, and what the film already has before them", () => {
    const text = firstPlanPrompt("A fox steals a hat.", ["static"], null, {}, ["Cast: Rusty the fox"]);
    expect(text.trimEnd().endsWith("---\nA fox steals a hat.\n---")).toBe(true);
    expect(text.indexOf("Cast: Rusty the fox")).toBeLessThan(text.indexOf("THE BRIEF"));
    expect(text.indexOf("WHAT THIS FILM ALREADY HAS")).toBeGreaterThan(0);
    expect(firstPlanPrompt("A fox.", ["static"])).not.toContain("WHAT THIS FILM ALREADY HAS");
  });
  it("never names a number of shots no film can pass", () => {
    for (const template of [null, ...PLAN_TEMPLATES]) expect(plannerSystem(["static"], { limits: { min: 3, max: 15 }, format: template?.id ?? null }), template?.id ?? "none").not.toMatch(/\bup to \d+ shots\b|\bat most \d+ shots\b|\bup to 20\b/);
  });
  it("its example is a plan the app reads whole, at lengths the model makes, in every source's own shape", () => {
    for (const source of ["idea", "script", "text"] as const) for (const limits of [null, { min: 3, max: 15 }, { min: null, max: null, durations: [5, 10] }]) {
      const example = exampleShots(storyboardSystem(views({ source, limits })));
      const plan = parsePlan(JSON.stringify(example), plannerCameraIds());
      if ("error" in plan) throw new Error(`${source} example unreadable`);
      expect(plan.shots).toHaveLength(3);
      for (const shot of plan.shots) {
        if (limits?.durations) expect(limits.durations).toContain(shot.durationSec); else expect(shot.durationSec).toBeGreaterThanOrEqual(limits?.min ?? 1);
        expect(shot.beats?.length).toBeGreaterThan(0);
        expect(shot.openState).toBeTruthy();
      }
      // The first frame is empty when someone comes in during the shot: the picture is drawn without them.
      expect(plan.shots[0]!.openPeople).toEqual([]);
    }
  });
  it("gives a size only where it could bind", () => {
    const tight = storyboardSystem(ask({ fields: planFieldRoom(900) })), roomy = storyboardSystem(ask({ fields: planFieldRoom(40_000) }));
    expect(tight).toMatch(/openState \(under \d+ characters\)/);
    expect(roomy).not.toMatch(/\(under \d+ characters\)|under \d+ characters/);
  });
});

describe("each style is told its own craft and offered only what it can make", () => {
  const cameraLine = (text: string) => /cameraPreset: one of ([^.]+)\./.exec(text)![1]!.split(", ");
  it("offers the camera moves the style can make, and no lens where the style has none", () => {
    for (const pack of STYLE_PACKS) {
      const text = storyboardSystem(views({ stylePackId: pack.id }));
      const style = styleProfile(pack.id);
      const all = CAMERA_PRESETS.map((row) => row.id);
      expect(cameraLine(text), pack.id).toEqual(style.cameras ? all.filter((id) => style.cameras!.includes(id)) : all);
      expect(text.includes("lens (24mm"), pack.id).toBe(style.lensLooks);
      if (style.staging) for (const said of [text, storyboardSystem(ask({ stylePackId: pack.id }))]) expect(said, pack.id).toContain(style.staging);
    }
  });
  it("never offers a staged move a flat style is told not to make", () => {
    for (const id of ["cel", "anime", "comic", "caricature", "watercolor", "painterly", "pixel"]) {
      const picks = storyboardSystem(views({ stylePackId: id })).split("recipe, a staged move (")[1]!;
      expect(picks, id).not.toMatch(/circle-round|object-orbit|orbit-then-push|crane-into-follow|come-down|close-handheld/);
    }
    expect(storyboardSystem(views({ stylePackId: "pixel" })).split("recipe, a staged move (")[1]).not.toMatch(/lean-in|pull-back-reveal|two-shot-push/);
    expect(storyboardSystem(views())).toContain("circle-round (");
  });
  it("tells footage to plan smaller than a flip and to act across a room, and tells cel neither", () => {
    for (const film of [ask(), views()]) expect(storyboardSystem(film)).toMatch(/whole-body stunt/);
    expect(storyboardSystem(views())).toMatch(/played from across a room/);
    // Cut between angles, a face may be near, and does one thing at a time.
    expect(storyboardSystem(ask())).toMatch(/A face is played in one clear move at a time/);
    const cel = storyboardSystem(ask({ stylePackId: "cel" }));
    for (const said of [cel, storyboardSystem(views({ stylePackId: "cel" }))]) expect(said).not.toMatch(/whole-body stunt|played from across a room|played in one clear move|At most one face close-up/);
    // The same for a pasted script, whose fields the planner fills.
    expect(storyboardSystem(ask({ source: "script" }))).toMatch(/no tears, trembling/);
    expect(storyboardSystem(ask({ source: "script", stylePackId: "cel" }))).not.toMatch(/no tears, trembling/);
    expect(cel).toMatch(/good at leaps, clashes, impacts/);
  });
  it("asks what kind of story it is only of a film that tells one, and keeps a genre the person chose", () => {
    const pick = "Decide which one kind of story this is";
    for (const format of PLAN_TEMPLATES) expect(storyboardSystem(ask({ format: format.id })).includes(pick), format.id).toBe(format.story);
    expect(storyboardSystem(ask())).toContain(pick);
    for (const source of ["idea", "script", "text"] as const) expect(storyboardSystem(ask({ source, format: "ugc-ad", genre: "comedy" })), source).toContain("Genre: Comedy");
    expect(storyboardSystem(ask({ source: "script" }))).not.toContain(pick);
  });
  it("a narrated kind of film lets a script's own speakers speak, and an idea keeps to its narrator", () => {
    const theirs = "one it gives to someone in the scene is said by them, on screen";
    const nobody = /Nobody on screen speaks|No spoken lines/;
    for (const format of ["explainer", "product-demo", "music-video"]) {
      for (const source of ["script", "text"] as const) {
        expect(storyboardSystem(ask({ format, source })), format).toContain(theirs);
        expect(storyboardSystem(ask({ format, source })), format).not.toMatch(nobody);
      }
      expect(storyboardSystem(ask({ format, source: "idea" })), format).not.toContain(theirs);
      // The read-over of a script is told the same thing, or it would hold a speaker's line against the shot.
      expect(filmRules({ format, stylePackId: "clay" }, false).join(" "), format).toContain(theirs);
      expect(filmRules({ format, stylePackId: "clay" }, true).join(" "), format).not.toContain(theirs);
    }
    expect(storyboardSystem(ask({ format: "explainer", source: "idea" }))).toMatch(nobody);
    expect(storyboardSystem(ask({ format: "short-story", source: "script" }))).not.toContain(theirs);
    for (const template of PLAN_TEMPLATES) for (const [from] of template.scriptWords ?? []) expect(template.rules, `${template.id}: ${from}`).toContain(from);
  });
  it("states a clip's length in whole seconds, whatever fraction the model's page gives", () => {
    expect(storyboardSystem(ask({ limits: { min: 0.92, max: 15.4 } }))).toContain("makes each shot 1-15 seconds long: never plan a shot shorter than 1 second or longer than 15");
  });
  it("the review is held to the same kind, style and direction, and to how lines sound only where they may change", () => {
    const rules = filmRules({ format: "ugc-ad", stylePackId: "cel", tone: null }, true);
    expect(rules[0]).toMatch(/^Format: UGC ad\./);
    expect(rules).toContain(styleProfile("cel").staging);
    for (const line of directionLines({ format: "ugc-ad", stylePackId: "cel" })) expect(rules).toContain(line);
    expect(rules.join(" ")).toMatch(/Lines sound said, not written/);
    expect(filmRules({ format: "ugc-ad", stylePackId: "cel" }, false).join(" ")).not.toMatch(/Lines sound said, not written/);
  });
  it("gives an action the time it takes to read in this style, and a slow style fewer shots for the same time", () => {
    const film = { shots: [6, 12] as [number, number], seconds: [34, 46] as [number, number], from: "brief" as const };
    const told = (stylePackId?: string) => storyboardSystem(views({ stylePackId, limits: { min: 3, max: 15, film } }));
    expect(told()).toContain("about 1.5 seconds to read one action");
    expect(told()).toContain("usually take 6 to 12 shots");
    expect(told("watercolor")).toContain("about 2.5 seconds to read one action");
    expect(told("watercolor")).toContain("usually take 4 to 7 shots");
    // The same where scenes are cut inside their clips: a painting is looked at for longer than a drawing.
    const cut = (stylePackId: string, genre?: string) => storyboardSystem(ask({ stylePackId, genre, limits: { min: 3, max: 45, modelId: "kwaivgi/kling-v4.5-preview" } }));
    expect(cut("cel")).toContain("most of them about 2.5 seconds");
    expect(cut("watercolor")).toContain("most of them about 3.2 seconds");
    expect(cut("watercolor")).toContain("Most paintings are looked at for three to five seconds");
    // The shortest look in a thriller is shorter than a painting can be read in, so the style says how long each is there too.
    expect(cut("cel", "thriller")).toContain("Long, long, short.");
    expect(cut("watercolor", "thriller")).toContain("Most paintings are looked at for three to five seconds");
    expect(cut("watercolor", "thriller")).not.toContain("Long, long, short.");
  });
});
