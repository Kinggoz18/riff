import { describe, expect, it } from "vitest";
import { criticChecklist, askedFields } from "../harness/critique.js";
import { parseShotSpec, type ShotSpec } from "../harness/spec.js";
import { anglesAsWritten } from "./angles.js";
import { saysElsewhere, shotAsWritten, specAsWritten, stillTells } from "./as-written.js";

const PLANNED = "Hare drags his chest over the last rock and reaches for the parasol. Tortoise turns its shaft a little, and the red shadow slides across his shell.";
const spec: Partial<ShotSpec> = {
  subjects: [{ label: "Hare", action: "" }, { label: "Tortoise", action: "" }],
  beats: ["Hare drags his chest over the last rock and reaches for the parasol.", "Tortoise turns its shaft a little, and the red shadow slides across his shell."],
  shotType: "wide", camera: { motion: "pushing in slowly from the last rock", lens: "35mm" }, purpose: "It shows the trick",
  setting: "mountain top: A bare rocky summit above pale distant slopes.", light: "Bright day with a blazing red parasol.",
  sound: { dialogue: [{ who: "Tortoise", line: "I won!" }], sfx: ["paws scraping rock, thin summit wind"] },
};
const POND = "Exterior, the road down to the pond, sunset.\nA small boy runs into the shallows, the water bursts up all round him, and his father slows down behind him.\nSetting: a pale dusty road that comes down a hill to a still pond.";

describe("what a plan keeps beside a shot's words", () => {
  it("stays as it was while the words are the plan's own, or only touched up", () => {
    expect(specAsWritten(spec, PLANNED)).toBe(spec);
    expect(specAsWritten(spec, PLANNED.replace("a little", "slowly, a little at a time").replace("last rock", "last wet rock"))).toBe(spec);
  });

  it("is left out once the words are another scene somewhere else, and what is said and who is there stays", () => {
    const now = specAsWritten(spec, POND);
    expect(now).toEqual({ subjects: spec.subjects, beats: [], camera: { motion: "static", open: true }, sound: { dialogue: [{ who: "Tortoise", line: "I won!" }] } });
  });

  it("comes back with the words", () => {
    const shot = { prompt: PLANNED, spec };
    expect(shotAsWritten({ ...shot, prompt: POND }).spec).not.toBe(spec);
    expect(shotAsWritten(shot)).toBe(shot);
  });

  it("keeps the place of a new action that names no other, and drops what was heard in the old one", () => {
    const now = specAsWritten(spec, "Hare sits down with his back to us and unties a small white flag.");
    expect(now.setting).toBe(spec.setting);
    expect(now.sound?.sfx).toBeUndefined();
  });

  it("never sends two lights: the one in the words is the light", () => {
    const now = specAsWritten(spec, `${PLANNED}\nScene lighting: cold blue moonlight.`);
    expect(now.light).toBeUndefined();
    expect(now.setting).toBe(spec.setting);
    expect(now.beats).toBe(spec.beats);
  });

  it("does not take the same people for the same scene", () => {
    expect(stillTells("Hare and Tortoise eat soup.", ["Hare and Tortoise race.", "Hare falls over a bucket and Tortoise passes him."], ["Hare", "Tortoise"])).toBe(false);
  });
});

describe("a place the words name themselves", () => {
  it("is the kept one when a script's heading or a setting line calls it by its name", () => {
    for (const [words, place] of [["EXT. ROOFTOP - NIGHT\nHe runs.", "the rooftop: the steep clay-tiled roofs of an old city block"], ["Interior, bar, night. She sits.", "the bar: a narrow bar with a brass rail"], ["Interior, kitchen, morning.\nMia pours.", "a small kitchen with a pale stone counter under a window"], ["He runs. Setting: the wet rooftops of an old city. Mood: tense.", "rooftop: old city rooftops with a zinc gutter"]] as const) expect(saysElsewhere(words, place), words).toBe(false);
  });

  it("is another one when they share nothing", () => {
    expect(saysElsewhere("INT. CAR - DAY\nShe drives.", "the bar: a narrow bar with a brass rail")).toBe(true);
    expect(saysElsewhere("She drives. Setting: a dusty road by the sea.", "the bar: a narrow bar with a brass rail")).toBe(true);
  });

  it("is nowhere when the words name none, or only the time", () => {
    for (const words of ["She drives.", "Interior, night. She drives.", "Setting: Scene 2."]) expect(saysElsewhere(words, "the bar: a narrow bar")).toBe(false);
  });
});

it("a clip is checked for what its words say, never for the action or the camera of a plan they took the place of", () => {
  const angle = { sec: 4, size: "wide" as const, camera: "held still beside the road", action: "Hare skids to a stop a breath from Tortoise and the dust washes past them both", faces: ["Hare", "Tortoise"] };
  expect(anglesAsWritten(`Opens with: a pond. Motion: ${angle.action}.`, [angle], [], ["Hare", "Tortoise"])).toEqual([angle]);
  const [now] = anglesAsWritten("Opens with: a pond. Motion: The camera glides over the water to the Heron and holds on his eye.", [angle], [], ["Ivo", "Heron"]);
  expect(now).toMatchObject({ sec: 4, action: "The camera glides over the water to the Heron and holds on his eye" });
  expect(now).not.toHaveProperty("camera");
  // With no angles there is nothing to ask of a camera nobody has spoken of.
  const open = parseShotSpec(specAsWritten(spec, POND));
  expect(open.camera).toEqual({ motion: "static", open: true });
  expect(criticChecklist(open)).not.toMatch(/camera:|endState:|shotType:/);
  expect(askedFields(open)).toEqual(["cast"]);
  expect(askedFields(parseShotSpec({ ...spec, camera: { motion: "static" } }))).toContain("camera");
});
