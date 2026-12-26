import { describe, expect, it } from "vitest";
import { looksShown, type Shot } from "@riff/core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { castTicked, looksSaid, withLooks } from "./shot-cast";
import { ShotCastRow } from "./shot-cast-row";

describe("ticking the cast of a shot", () => {
  const ivo = { castId: "c1", label: "Ivo", action: "", changed: "chalk white", turns: "made of glass" }, mara = { castId: "c2", label: "Mara", action: "", enters: true }, dog = { label: "a dog", action: "barks" };
  it("keeps what the shot says of everybody who stays, and starts afresh with whoever is ticked again", () => {
    expect(castTicked([ivo, mara, dog], [{ id: "c1", name: "Ivo" }, { id: "c2", name: "Mara" }, { id: "c3", name: "Tom" }])).toEqual([dog, ivo, mara, { castId: "c3", label: "Tom", action: "" }]);
    const without = castTicked([ivo, mara], [{ id: "c2", name: "Mara" }]); expect(without).toEqual([mara]);
    expect(castTicked(without, [{ id: "c1", name: "Ivo" }, { id: "c2", name: "Mara" }])[0]).toEqual({ castId: "c1", label: "Ivo", action: "" }); expect(castTicked(undefined, [])).toEqual([]);
  });
});

const WHITE = "Chalk white, steaming", GLASS = "All of him clear green glass", person = (label: string, over: object = {}) => ({ castId: `c_${label}`, label, action: "", ...over });
const film = (...rows: Array<[Shot["cut"], object[], object?]>) => rows.map(([cut, subjects, spec], index) => ({ id: `s${index + 1}`, index, cut, spec: { subjects, ...spec } }) as unknown as Shot);

describe("how somebody looks in a shot", () => {
  it("is set for one shot, and moves on into those that go straight on from it", () => {
    const shots = film(["hard", [person("Ivo"), person("Mara")]], ["continue", [person("Ivo")]], ["hard", [person("Ivo")]]), set = withLooks(shots, "s1", "c_Ivo", { turns: GLASS })!;
    expect(set.subjects).toEqual([person("Ivo", { turns: GLASS }), person("Mara")]); expect(set.shots.map((shot) => shot.spec!.subjects![0])).toEqual([person("Ivo", { turns: GLASS }), person("Ivo", { changed: GLASS }), person("Ivo")]);
    expect(withLooks(set.shots, "s1", "c_Ivo", { changed: null, turns: null })!.shots).toEqual(shots); expect(withLooks(shots, "s1", "c_Tom", { changed: WHITE })).toBeNull(); expect(withLooks(shots, "gone", "c_Ivo", { changed: WHITE })).toBeNull();
  });
  it("is what the shot before leaves, where two shots were joined by hand, and its own again on a cut", () => {
    const joined = film(["hard", [person("Ivo", { turns: GLASS })]], ["continue", [person("Ivo", { changed: WHITE })], { join: { kept: true } }]);
    expect(looksShown(joined, 1)[0]).toMatchObject({ changed: GLASS }); expect(looksShown([joined[0]!, { ...joined[1]!, cut: "hard" }], 1)[0]).toMatchObject({ changed: WHITE });
  });
  it("is said on the closed section", () => {
    expect(looksSaid([person("Ivo"), person("Mara")] as never)).toBeNull(); expect(looksSaid([person("Ivo", { changed: WHITE }), person("Mara")] as never)).toBe("Ivo looks different");
    expect(looksSaid([person("Ivo", { turns: true }), person("Mara", { turns: GLASS }), person("Bea", { changed: WHITE })] as never)).toBe("Ivo, Mara and Bea look different");
  });
});

describe("a person's line in Cast", () => {
  const nothing = () => {}, draw = (over: object = {}) => renderToStaticMarkup(createElement(ShotCastRow, { name: "Ivo", person: true, inShot: true, always: false, looks: undefined, carriesFrom: null, open: false, onOpen: nothing, onTick: nothing, onLooks: nothing, onUsual: nothing, ...over }));
  it("says one word until it is opened, and none for a product or somebody who is not in the shot", () => {
    expect(draw()).toContain("Usual look"); expect(draw()).not.toContain("<textarea"); expect(draw({ looks: { changed: WHITE } })).toContain("Different");
    for (const html of [draw({ person: false }), draw({ inShot: false, open: true, looks: { changed: WHITE } })]) expect(html).not.toMatch(/Usual look|Different|<textarea/);
  });
  it("opens on one box, and on two where they change", () => {
    const usual = draw({ open: true }), changed = draw({ open: true, looks: { changed: WHITE } }), turns = draw({ open: true, looks: { changed: WHITE, turns: GLASS } }), unsaid = draw({ open: true, looks: { turns: true } });
    expect(usual.match(/<textarea/g)).toHaveLength(1); expect(usual).toContain("How they look in this shot"); expect(usual).toContain("Add a change partway"); expect(usual).not.toMatch(/Back to usual look|Only the face/);
    expect(changed).toContain(WHITE); expect(changed).toContain("Only the face comes from their Cast picture."); expect(changed).toContain("Back to usual look");
    for (const html of [turns, unsaid]) { expect(html.match(/<textarea/g)).toHaveLength(2); expect(html).toContain("At the start"); expect(html).toContain("By the end"); expect(html).not.toContain("Add a change partway"); }
  });
  it("shows how the shot before left them where it carries on, and only what they turn into can be set", () => {
    const html = draw({ open: true, carriesFrom: 4, looks: { changed: `${WHITE}.` } });
    expect(html).toContain("Starts as shot 4 left them"); expect(html).toContain(`<span>${WHITE}</span>.`); expect(html).not.toMatch(/<textarea|Back to usual look/); expect(html).toContain("Add a change partway");
    expect(draw({ open: true, carriesFrom: 4, looks: { changed: "exactly as the first frame shows them" } })).not.toContain("exactly as the first frame"); expect(draw({ open: true, carriesFrom: 4 })).toContain("Starts as shot 4 left them.");
  });
});
