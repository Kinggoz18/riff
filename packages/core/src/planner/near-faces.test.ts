import { describe, expect, it } from "vitest";
import type { Shot } from "../types.js";
import { facesUnseen, facesAtEnd } from "./near-faces.js";

const people = ["Ada", "Bram", "Cora"], isPerson = () => true;
const shot = (index: number, prompt: string, over: Partial<Shot> = {}, names = people) => ({
  id: `s${index}`, index, prompt, cut: "hard", startImageAssetId: `pic${index}`, endImageAssetId: null, latestGenerationId: null,
  spec: { subjects: names.map((label) => ({ castId: label, label, action: "" })), beats: [], camera: { motion: "" }, durationSec: 12, aspect: "16:9", userText: "" }, ...over,
}) as unknown as Shot;
const unseen = (shots: Shot[], i = 0) => facesUnseen(shots[i]!, shots, isPerson).map((row) => [row.name, row.at]);

const PHONE = "Night, rain. Ada is the young woman with short hair. Motion: [0-3s] Extreme close-up of the phone in her hands: Bram stands small on the bridge, presses his gloves to it and slides them along. [3-4.4s] Close-up, side of Ada's face in the rain: the light flickers in her eye. [4.4-6s] Medium shot, side-on to Ada and Cora: she hands the phone back.";
const ROOF = "On the roof. Motion: [0-3s] Full shot from behind Bram, who stands at the edge: Ada gets up off one knee behind him. BRAM (low): \"You came.\" [3-5s] Close-up of the lights below.";

describe("a face that comes near in a clip and is in neither of its pictures", () => {
  it("is named, with when, where the clip starts on a thing and ends on backs", () => {
    expect(unseen([shot(0, PHONE, { endImageAssetId: "pic1" }), shot(1, ROOF)])).toEqual([["Ada", "3-4.4s"]]);
    expect(unseen([shot(0, PHONE)])).toEqual([["Ada", "3-4.4s"]]);
  });
  it("is no fault where the clip ends on a picture that shows it", () => {
    const next = shot(1, "At the river. Motion: [0-2s] Full shot, side-on: Ada and Cora walk along the wall. [2-4s] Close-up of a boot.");
    expect(unseen([shot(0, PHONE, { endImageAssetId: "pic1" }), next])).toEqual([]);
  });
  it("is no fault where the picture it starts on may show it, whoever wrote how it opens", () => {
    for (const first of ["Medium shot: Ada wipes the glass.", "Full shot, side-on: she turns to the door.", "Wide shot: the two of them wait by the gate.", "Medium shot: a young woman lifts the lamp.", "Close shot from beside Ada: rain on her collar.", "Wide shot: Ada's boots come down in the mud."]) {
      expect(unseen([shot(0, `Motion: [0-2s] ${first} [2-4s] Close-up, side of Ada's face.`)]), first).toEqual([]);
    }
    expect(unseen([shot(0, "Opens with: Ada at the window, side on. Motion: [0-2s] Close-up: a cup tips over. [2-4s] Close-up of Ada's face.")])).toEqual([]);
    // Nobody is named there, and a face was found in the picture itself.
    const looked = shot(0, "Motion: [0-2s] Close-up: a cup tips over. [2-4s] Close-up of Ada's face.");
    expect(unseen([looked])).toEqual([["Ada", "2-4s"]]);
    expect(unseen([{ ...looked, spec: { ...looked.spec!, pictureFaces: { assetId: "pic0", faces: true } } }])).toEqual([]);
  });
  it("is read from behind, over a shoulder and by the hands as no face", () => {
    for (const first of ["Full shot from behind Ada: she looks out over the river.", "Medium shot over Ada's shoulder: Bram waits.", "Close-up: Ada's wet hands turn the key.", "Medium shot: Ada stands with her back to us."]) {
      expect(unseen([shot(0, `Motion: [0-2s] ${first} [2-4s] Close-up, side of Ada's face.`)]), first).toEqual([["Ada", "2-4s"]]);
    }
  });
  it("is asked of near views of a face alone, and never of what is said", () => {
    for (const later of ["Medium shot, side-on: Ada slows down.", "Close-up: Ada's thumb presses the screen.", "Close-up of the back of Ada's head, no face seen.", "Wide shot: Ada's face is a pale dot in the crowd.", "Close-up of the lamp. BRAM: \"I saw Ada's face.\"", "Close-up on Ada's face, hidden by her hood."]) {
      expect(unseen([shot(0, `Motion: [0-2s] Close-up: a cup tips over. [2-4s] ${later}`)]), later).toEqual([]);
    }
    for (const later of ["Close-up on Ada as she reads.", "Extreme close-up on Ada's eyes.", "Close-up: Ada closes her eyes and waits."]) {
      expect(unseen([shot(0, `Motion: [0-2s] Close-up: a cup tips over. [2-4s] ${later}`)]), later).toEqual([["Ada", "2-4s"]]);
    }
  });
  it("is left alone in one view, in a picture nobody can read, and where the plan says whose faces are seen", () => {
    expect(unseen([shot(0, "Close-up of Ada's face.")])).toEqual([]);
    expect(unseen([shot(0, PHONE, { endImageAssetId: "uploaded" })])).toEqual([]);
    const angles = [{ sec: 2, size: "close", action: "A cup tips over", faces: ["Ada"] }, { sec: 2, size: "close", action: "Side of Ada's face", faces: ["Ada"] }];
    const planned = shot(0, "Motion: [0-2s] Close-up: A cup tips over. [2-4s] Close-up: Side of Ada's face.");
    expect(unseen([{ ...planned, spec: { ...planned.spec!, angles } as Shot["spec"] }])).toEqual([]);
  });
  it("is looked for in the last view of the clip before, for a shot that carries on from it", () => {
    const on = shot(1, "Motion: [0-2s] Close-up: a cup tips over. [2-4s] Close-up of Ada's face.", { cut: "continue", startImageAssetId: null });
    expect(unseen([shot(0, "Motion: [0-2s] Medium shot: Ada runs. [2-4s] Close-up of the lock."), on], 1)).toEqual([["Ada", "2-4s"]]);
    expect(unseen([shot(0, "Motion: [0-2s] Close-up of the lock. [2-4s] Medium shot: Ada runs."), on], 1)).toEqual([]);
  });
});

describe("whose face the picture a clip ends on shows", () => {
  it("is known only where that picture is the start of another shot, whose words say it", () => {
    const next = shot(1, "Motion: [0-2s] Full shot, side-on: Ada walks, and Bram is seen from behind. [2-4s] Close-up of a boot.");
    expect(facesAtEnd(shot(0, PHONE, { endImageAssetId: "pic1" }), [next], isPerson)).toEqual(["Ada"]);
    expect(facesAtEnd(shot(0, PHONE, { endImageAssetId: "other" }), [next], isPerson)).toEqual([]);
    expect(facesAtEnd(shot(0, PHONE), [next], isPerson)).toEqual([]);
  });
});
