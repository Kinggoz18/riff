import { describe, expect, it } from "vitest";
import { bodyPlanOf, castBodyLine, notAPerson, standsLikeAPerson, withCastBodies } from "./body-plan.js";
import { sceneFromShotSpec } from "./camera-paths.js";
import { layoutCast } from "./describe.js";
import { findAsset } from "./library.js";
import { recipeScene, RECIPES } from "./recipes/index.js";
import { parseSceneSpec } from "./spec.js";
import { parseShotSpec } from "../harness/spec.js";

const cast = [
  { id: "c_volt", kind: "creature", name: "Volt", description: "a towering matte-black combat robot, one amber visor slit, a shoulder cannon, scuffed plating" },
  { id: "c_grim", kind: "creature", name: "Grim", description: "an anthropomorphic dog-man, lean, grey fur, a torn left ear, a long dark coat and flight goggles" },
  { id: "c_marella", kind: "person", name: "Marella", description: "an Atlantean fishwoman: teal scaled skin, fin-crests at the forearms, gills at the neck, a teal-and-silver armour suit" },
];
const spec = (names: string[], ids: Record<string, string> = {}) => parseShotSpec({ subjects: names.map((label) => ({ label, ...(ids[label] ? { castId: ids[label] } : {}), action: "" })), userText: "They land on the hull." }, { durationSec: 5, aspect: "16:9" });
const rigOf = (asset?: string) => (asset ? findAsset(asset)?.rig : undefined);

describe("the body a cast member's stand-in gets", () => {
  it("reads upright beings that are not people as upright, at their own height", () => {
    expect(bodyPlanOf(cast[0]!)).toMatchObject({ build: "upright", from: "robot" });
    expect(bodyPlanOf(cast[0]!)!.height).toBeGreaterThan(2.2);
    expect(bodyPlanOf(cast[1]!)).toMatchObject({ build: "upright", height: 1.75 });
    expect(bodyPlanOf(cast[2]!)).toMatchObject({ build: "upright", height: 1.75 });
    expect(bodyPlanOf({ kind: "creature", name: "Pip", description: "a small goblin with a lantern" })).toMatchObject({ build: "upright", height: 0.6 });
    expect(bodyPlanOf({ kind: "creature", name: "Kong", description: "a gorilla 4 m tall" })).toMatchObject({ build: "upright", height: 4 });
  });

  it("never gives a body with no upright evidence the human rig", () => {
    const rows: Array<[string, string, "four-legged" | "block"]> = [
      ["Rex", "a grey wolf with a scarred muzzle", "four-legged"], ["Ember", "a red dragon with wide wings", "four-legged"], ["Milo", "an orange tabby cat", "four-legged"],
      ["Sly", "a green snake", "block"], ["Finn", "a clownfish", "block"], ["Hoot", "a barn owl", "block"], ["Unit 7", "a delivery robot on wheels", "block"],
      ["Bub", "a hovering drone with one red eye", "block"], ["Ariel", "a mermaid with a silver tail", "block"], ["Grobnak", "", "block"],
    ];
    for (const [name, description, build] of rows) expect(bodyPlanOf({ kind: "creature", name, description }), name).toMatchObject({ build });
  });

  it("keeps a person a person, whatever stands beside them in their description", () => {
    for (const description of ["woman, 30s, walking her dog", "a man with a small scar and a parrot on his shoulder", "", "tall man in a navy suit", "a girl holding a toy robot"]) {
      const plan = bodyPlanOf({ kind: "person", name: "Alex", description })!;
      expect(plan.build, description).toBe("upright");
      if (!/robot/.test(description)) expect(plan.height, description).toBe(1.75);
    }
    expect(bodyPlanOf({ kind: "product", name: "Bottle", description: "a glowing bottle" })).toBeNull();
  });

  it("changes only the default human figure, and leaves a scene of ordinary people the same object", () => {
    const people = [{ id: "c_a", kind: "person", name: "Ada", description: "woman, 30s, short black hair" }];
    const scene = sceneFromShotSpec(spec(["Ada"], { Ada: "c_a" }));
    expect(withCastBodies(scene, people)).toBe(scene);
    const start = sceneFromShotSpec(spec(["Volt", "Grim", "Marella"], { Volt: "c_volt", Grim: "c_grim", Marella: "c_marella" }));
    const fitted = withCastBodies(start, cast);
    expect(parseSceneSpec(fitted).ok).toBe(true);
    expect(fitted.subjects.map((s) => rigOf(s.asset))).toEqual(["person", "person", "person"]);
    expect(fitted.subjects[0]!.size[1]).toBeGreaterThan(2.2);
    expect(fitted.subjects[0]!.keys[0]!.pos[1]).toBeCloseTo(fitted.subjects[0]!.size[1] / 2, 2);
    expect(fitted.subjects[1]).toEqual(start.subjects[1]);
    expect(withCastBodies(fitted, cast)).toEqual(fitted);
    // A stand-in the person shaped is theirs.
    const shaped = { ...start, subjects: start.subjects.map((s, i) => (i === 0 ? { ...s, size: [0.6, 2, 0.4] as [number, number, number] } : s)) };
    expect(withCastBodies(shaped, cast).subjects[0]!.size).toEqual([0.6, 2, 0.4]);
  });

  it("holds for every recipe: a four-legged or block cast member never keeps the person figure, and the scene stays valid", () => {
    const beasts = [{ id: "c_rex", kind: "creature", name: "Rex", description: "a grey wolf" }, { id: "c_sly", kind: "creature", name: "Sly", description: "a green snake" }];
    for (const recipe of RECIPES) {
      const scene = recipeScene(recipe.id, { who: ["Rex", "Sly"], castRefs: ["c_rex", "c_sly"], durationSec: 4 })!;
      const fitted = withCastBodies(scene, beasts);
      expect(parseSceneSpec(fitted).ok, recipe.id).toBe(true);
      for (const subject of fitted.subjects) if (subject.castRef) expect(rigOf(subject.asset), `${recipe.id} ${subject.label}`).not.toBe("person");
      const rex = fitted.subjects.find((s) => s.castRef === "c_rex");
      if (rex) expect(rigOf(rex.asset)).toBe("four-legged");
    }
  });

  it("gives a plain block no people wording, and tells a draft each body", () => {
    const scene = withCastBodies(sceneFromShotSpec(spec(["Sly"], { Sly: "c_sly" })), [{ id: "c_sly", kind: "creature", name: "Sly", description: "a green snake" }]);
    expect(scene.subjects[0]!.asset).toBeUndefined();
    // A snake has no hips or feet: the people motion line is not sent for it.
    expect(layoutCast(scene)).toBe("none");
    const line = castBodyLine([...cast, { kind: "creature", name: "Rex", description: "a grey wolf" }, { kind: "person", name: "Ada", description: "woman" }]);
    expect(line).toContain("Volt stands upright like a person");
    expect(line).toContain("Rex goes on four legs");
    expect(line).not.toContain("Ada");
    expect(line).not.toContain("Grim");
  });
});

describe("who is drawn on a standing figure's sheet", () => {
  const cast = (description: string, name = "Reed") => ({ kind: "person", name, description });
  it("people, and beings whose own name stands on two feet", () => {
    for (const look of ["woman, 30s, red coat", "person, small, freckles, yellow raincoat", "a baker", "", "woman, 20s, white wings, golden hair", "a towering matte-black combat robot", "creature, an anthropomorphic dog-man, lean, grey fur", "a snowman with a carrot nose"]) expect(standsLikeAPerson(cast(look)), look).toBe(true);
  });
  it("never a whale, a heron, a fox, a drone or a teapot", () => {
    for (const look of ["creature, an immense floating whale with broad winglike fins", "person, grey heron standing on two long legs, slate-grey wings, long beak", "a small red fox in a knitted scarf", "guard drone, black sphere with four rotors", "a talking teapot with a chipped spout"]) {
      expect(standsLikeAPerson(cast(look)), look).toBe(false);
      expect(notAPerson(cast(look)), look).toBe(true);
    }
  });
});
