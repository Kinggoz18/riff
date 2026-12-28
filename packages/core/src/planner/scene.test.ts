import { describe, expect, it } from "vitest";
import { arenaLine, inScene, parseSceneNote, picturedPlaces, placeInSetting, sceneEntries, sceneForShot, sceneLine, settingLine, withSetting } from "./scene.js";
import type { ReferenceUse } from "../types.js";

const use = (id: string): ReferenceUse => ({ source: { type: "asset", id }, role: "scene", strength: 0.8 });
const village = { summary: "A harbour village at dusk.", places: [{ name: "lighthouse", what: "tall tower on the left" }, { name: "market square", what: "stalls in the centre" }] };
const scenes = sceneEntries([{ use: use("a"), name: "harbour", note: village }, { use: use("b"), name: null, note: { summary: "A quiet forest road.", places: [] } }, { use: use("c"), name: "undescribed", note: null }]);

describe("scene notes", () => {
  it("reads places, and an unreadable reply still gives a one-place note", () => {
    expect(parseSceneNote(`Sure: ${JSON.stringify(village)}`)).toEqual(village);
    expect(parseSceneNote('{"scene":"A figure on wet asphalt.","camera":"eye level"}')).toEqual({ summary: "A figure on wet asphalt.", places: [] });
    expect(parseSceneNote("a foggy pier with one lamp")).toEqual({ summary: "a foggy pier with one lamp", places: [] });
    expect(parseSceneNote("{ not json").places).toEqual([]);
    expect(parseSceneNote(JSON.stringify({ summary: "x", places: Array.from({ length: 12 }, (_, i) => ({ name: `p${i}`, what: "w" })).concat([{ name: "", what: "no name" }]) })).places).toHaveLength(6);
  });
  it("cuts a long description where a phrase ends and never inside a word", () => {
    const what = "A wide, cracked asphalt road fills the foreground and centre, bordered by a red bus on the left beneath heavy steel elevated train tracks, with old brick buildings and a few distant cars lining the street behind it";
    const [place] = parseSceneNote(JSON.stringify({ summary: "x", places: [{ name: "City street", what }] })).places;
    expect(what.length).toBeGreaterThan(200); expect(place!.what).toBe("A wide, cracked asphalt road fills the foreground and centre, bordered by a red bus on the left beneath heavy steel elevated train tracks");
  });
  it("labels by name, else by position, and tells the planner places are optional", () => {
    expect(scenes.map((s) => s.label)).toEqual(["harbour", "Scene 2", "undescribed"]);
    const line = sceneLine(scenes);
    expect(line).toContain("harbour: A harbour village at dusk.. Places: lighthouse (tall tower on the left); market square");
    expect(line).toContain("undescribed: a picture of a place (not described)");
    expect(line).toContain("may show only part of a scene, leave a landmark out of frame, or cut to another scene");
    expect(sceneLine([])).toBe("");
  });
});

describe("scene for a shot", () => {
  it("the shot's own words win, naming a place picks its scene", () => {
    expect(sceneForShot("Wide on the lighthouse as the lamp turns.", { scene: "Scene 2" }, scenes, null)).toEqual({ index: 0, place: "lighthouse" });
    expect(sceneForShot("Cut to Scene 2, the empty road.", { scene: "harbour" }, scenes, 0)).toEqual({ index: 1, place: null });
  });
  it("the longest name the words hold is the one they mean", () => {
    const yards = sceneEntries(["COURTYARD", "COURTYARD UNDER A RED MOON"].map((name, i) => ({ use: { source: { type: "asset" as const, id: `ast_${i}` }, role: "scene" as const, strength: 1 }, name, note: null })));
    expect(sceneForShot("Exterior, courtyard, night. Two men circle a well.", {}, yards, null).index).toBe(0);
    expect(sceneForShot("Exterior, courtyard under a red moon, moments later. They circle again.", { scene: "COURTYARD" }, yards, 0).index).toBe(1);
  });
  it("a shot may leave the landmark out, and may be set in no scene at all", () => {
    expect(sceneForShot("A close shot of a rope.", { scene: "harbour", place: "market square" }, scenes, null)).toEqual({ index: 0, place: "market square" });
    expect(sceneForShot("A close shot of a rope.", { scene: "harbour", place: "" }, scenes, null)).toEqual({ index: 0, place: null });
    expect(sceneForShot("A close shot of a rope.", { scene: "harbour", place: "a made-up castle" }, scenes, null)).toEqual({ index: 0, place: null });
    expect(sceneForShot("Inside a dark room.", { scene: "" }, scenes, 0)).toEqual({ index: null, place: null });
  });
  it("an unknown scene label or no choice falls back to the scene before, or the only scene", () => {
    expect(sceneForShot("Rope.", { scene: "invented" }, scenes, 1)).toEqual({ index: 1, place: null });
    expect(sceneForShot("Rope.", {}, scenes, null)).toEqual({ index: 0, place: null });
    expect(sceneForShot("Rope.", {}, scenes.slice(0, 1), null)).toEqual({ index: 0, place: null });
    expect(sceneForShot("Rope.", {}, [], null)).toEqual({ index: null, place: null });
  });
  it("a place no picture was given for is in none, where the plan has set others in theirs", () => {
    const pond = sceneEntries([{ use: use("a"), name: null, note: { summary: "A still pond at night.", places: [] } }]);
    const plan = [{ location: "road" }, { scene: "Scene 1", location: "pond" }, { location: "bridge" }, { location: "The Pond" }], at = picturedPlaces(plan, pond);
    expect(plan.map((row) => sceneForShot("Rope.", row, pond, 0, at).index)).toEqual([null, 0, null, 0]);
    // Called by the place's own name, a picture is known for it with no label at all.
    const named = sceneEntries([{ use: use("a"), name: "the avenue", note: null }]), film = [{ location: "Avenue" }, { location: "office tower" }];
    expect(film.map((row) => sceneForShot("Rope.", row, named, null, picturedPlaces(film, named)).index)).toEqual([0, null]);
    // A plan that ties no place to a picture, or names no place for a shot, is read as it was.
    const untied = [{ location: "road" }, { location: "pond" }];
    expect(untied.map((row) => sceneForShot("Rope.", row, pond, null, picturedPlaces(untied, pond)).index)).toEqual([0, 0]);
    expect(sceneForShot("Rope.", {}, pond, null, at).index).toBe(0);
  });
  it("a picture called by its place's name is not another place's, though the planner put one in it", () => {
    const pond = sceneEntries([{ use: use("a"), name: "The pond", note: { summary: "A still pond at night.", places: [] } }]);
    const plan = [{ scene: "The pond", location: "Dusty road" }, { scene: "The pond", location: "Pond" }, { scene: "The pond", location: "Grassy bank" }, { location: "Bridge" }];
    const places = [{ name: "Dusty road", setting: "a pale country road in hard sun" }, { name: "Grassy bank", setting: "the grassy bank of the pond" }], at = picturedPlaces(plan, pond, places);
    expect(plan.map((row) => sceneForShot("Rope.", row, pond, null, at).index)).toEqual([null, 0, 0, null]);
    // A picture nobody named, or one no shot is said to be in by its name, is wherever the planner puts it.
    const unnamed = sceneEntries([{ use: use("a"), name: null, note: null }]), film = [{ scene: "Scene 1", location: "Dusty road" }, { scene: "Scene 1", location: "Pond" }];
    expect(film.map((row) => sceneForShot("Rope.", row, unnamed, null, picturedPlaces(film, unnamed)).index)).toEqual([0, 0]);
    const alone = [{ scene: "The pond", location: "Dusty road" }];
    expect(alone.map((row) => sceneForShot("Rope.", row, pond, null, picturedPlaces(alone, pond)).index)).toEqual([0]);
  });
  it("a part of a place that has a picture, or the same place at another hour, is in that picture", () => {
    const at = (film: Array<{ scene?: string; location?: string }>, set: ReturnType<typeof sceneEntries>, places: Array<{ name: string; setting?: string }> = []) => { const pictured = picturedPlaces(film, set, places); return film.map((row) => sceneForShot("Rope.", row, set, null, pictured).index); };
    const kitchen = sceneEntries([{ use: use("a"), name: null, note: { summary: "A bright kitchen.", places: [] } }]);
    expect(at([{ scene: "Scene 1", location: "Kitchen counter" }, { location: "Kitchen table" }, { location: "Kitchen Night" }, { location: "Dana's kitchen" }, { location: "Garden" }], kitchen)).toEqual([0, 0, 0, 0, null]);
    const train = sceneEntries([{ use: use("a"), name: "The carriage", note: null }, { use: use("b"), name: "The platform", note: null }]);
    expect(at([{ location: "The carriage" }, { location: "Carriage nine" }, { location: "Window seats" }, { location: "Platform with no name" }, { location: "Rooftop" }], train, [{ name: "Window seats", setting: "two old leather seats of the night train carriage" }, { name: "Rooftop", setting: "a flat roof near the platform" }])).toEqual([0, 0, 0, 1, null]);
    // A word they share is not enough: another station, another room of hers, a shed in the garden.
    for (const [has, other] of [["Train station", "Police station"], ["Mara's kitchen", "Mara's bedroom"], ["Garden", "Garden shed"], ["Night train", "Train museum"], ["Hospital corridor", "Hotel corridor"]]) expect(at([{ scene: "Scene 1", location: has }, { location: other }], sceneEntries([{ use: use("a"), name: null, note: { summary: "", places: [{ name: "corridor", what: "white" }] } }])), other).toEqual([0, null]);
    expect(at([{ scene: "Scene 1", location: "Castle" }, { location: "Village" }, { location: "Street" }], kitchen, [{ name: "Village", setting: "a poor village in the shadow of the castle" }, { name: "Street", setting: "a wet street near the castle" }])).toEqual([0, null, null]);
    // A second picture that nobody named, and no shot was set in, may be the one it is in.
    const two = sceneEntries([{ use: use("a"), name: "The carriage", note: null }, { use: use("b"), name: null, note: null }]);
    expect(at([{ location: "The carriage" }, { location: "Rooftop" }], two)).toEqual([0, 0]);
  });
  it("is not set in a picture by its sky", () => {
    const both = sceneEntries([{ use: use("a"), name: "the street", note: null }, { use: use("b"), name: "the wasteland", note: { summary: "", places: [{ name: "sky", what: "red" }, { name: "wrecked bus", what: "left" }] } }]), film = [{ scene: "the street", location: "Street" }];
    expect(sceneForShot("Voss drops out of the sky.", film[0]!, both, null, picturedPlaces(film, both)).index).toBe(0);
    expect(sceneForShot("Voss lands on the wrecked bus.", film[0]!, both, null, picturedPlaces(film, both)).index).toBe(1);
  });
  it("the setting line says what the place looks like, short, after the scene label", () => {
    const long = sceneEntries([{ use: { source: { type: "asset", id: "a" }, role: "scene", strength: 0.8 }, name: null, note: { summary: `A canyon at twilight. ${"Mist hangs over the water. ".repeat(12)}`, places: [{ name: "Statue Canyon", what: "two colossal statues flank a waterfall over a turquoise river" }] } }]);
    // A part of a place is told with the rest of it, or the shots of one room are pictured as several rooms.
    const part = settingLine(long, { index: 0, place: "Statue Canyon" });
    expect(part).toMatch(/^Setting: Statue Canyon \(Scene 1\): two colossal statues flank a waterfall over a turquoise river\. The whole place: A canyon at twilight\. .*\.$/);
    expect(part.length).toBeLessThan(320);
    expect(withSetting(`Wide. ${part}`, "Setting: Scene 2.")).toBe("Wide. Setting: Scene 2.");
    const whole = settingLine(long, { index: 0, place: null });
    expect(whole.startsWith("Setting: Scene 1: A canyon at twilight.")).toBe(true);
    expect(whole.length).toBeLessThan(200);
    expect(withSetting(`Wide. Setting: Scene 1: old text.`, whole)).toBe(`Wide. ${whole}`);
    expect(placeInSetting("Wide. Setting: Statue Canyon (Scene 1): two statues flank a waterfall.", ["Statue Canyon"])).toBe("Statue Canyon");
  });
  it("the setting line names the place and scene, or the scene alone, or nothing", () => {
    expect(settingLine(scenes, { index: 0, place: "lighthouse" })).toBe("Setting: lighthouse (harbour): tall tower on the left. The whole place: A harbour village at dusk.");
    expect(settingLine(scenes, { index: 1, place: null })).toBe("Setting: Scene 2: A quiet forest road.");
    // A fight is seen from every side of its place, so it is set in all of it, and never where the picture happened to put a thing.
    const waste = sceneEntries([{ use: use("a"), name: null, note: { summary: "A cracked wasteland.", places: [{ name: "Ground", what: "Red earth to the horizon, filling the bottom half of the picture." }, { name: "Rocks", what: "Huge rocks floating in a dark red sky" }] } }]);
    expect(arenaLine(waste, { index: 0, place: "Rocks" })).toBe("Setting: Scene 1: A cracked wasteland. Red earth to the horizon. Huge rocks floating in a dark red sky.");
    expect(arenaLine(waste, { index: null, place: null })).toBe("");
    expect(arenaLine(sceneEntries([{ use: use("a"), name: null, note: null }]), { index: 0, place: null })).toBe("");
    expect(arenaLine(sceneEntries([{ use: use("a"), name: "the old quarry", note: null }]), { index: 0, place: null })).toBe("Setting: the old quarry.");
    expect(settingLine(scenes, { index: 2, place: null })).toBe("Setting: undescribed.");
    expect(settingLine(scenes, { index: null, place: null })).toBe("");
  });
});

describe("editing a shot's setting by hand", () => {
  it("replaces, adds and removes the Setting sentence without touching the rest", () => {
    expect(withSetting("Wide on the lighthouse. Ends with: Both bow. Setting: lighthouse (harbour).", "Setting: market square (harbour).")).toBe("Wide on the lighthouse. Ends with: Both bow. Setting: market square (harbour).");
    expect(withSetting("A rope on a barrel. Setting: Scene 1.", "Setting: lighthouse (Scene 1).")).toBe("A rope on a barrel. Setting: lighthouse (Scene 1).");
    expect(withSetting("A rope on a barrel.", "Setting: Scene 2.")).toBe("A rope on a barrel. Setting: Scene 2.");
    expect(withSetting("A rope on a barrel. Setting: Scene 1.", "")).toBe("A rope on a barrel.");
    expect(withSetting("", "Setting: Scene 1.")).toBe("Setting: Scene 1.");
  });
  it("a shot put in a picture nobody has looked at keeps what its own words say of the place", () => {
    const own = "Two men face us. Setting: a wide old city street under a railway. Scene lighting: low orange sun.", note = { summary: "A harbour at dusk", places: [{ name: "pier", what: "wet planks" }] };
    expect(inScene(own, "Scene 2", null, null)).toBe(own);
    expect(inScene(own, "Scene 2", null, { summary: "", places: [] })).toBe(own);
    // Once it has been looked at it says more than they do; and words of another scene are not the shot's own.
    expect(inScene(own, "Scene 2", null, note)).toBe("Two men face us. Setting: Scene 2: A harbour at dusk.");
    for (const other of ["Two men face us. Setting: Scene 1: A quiet road.", "Two men face us. Setting: pier (Scene 1): wet planks.", "Two men face us."]) expect(inScene(other, "Scene 2", null, null)).toBe("Two men face us. Setting: Scene 2.");
  });
  it("reads back which place a shot is set in", () => {
    expect(placeInSetting("Rope. Setting: lighthouse (harbour).", ["lighthouse", "market square"])).toBe("lighthouse");
    expect(placeInSetting("Rope. Setting: Scene 1.", ["lighthouse"])).toBe("");
    expect(placeInSetting("Rope.", ["lighthouse"])).toBe("");
  });
});
