import { describe, expect, it } from "vitest";
import { blockedNeedsPicture, hasSetPicture, isBlockedShot, layoutCastLooks, layoutPeople, sentStartPicture } from "./blocked-pictures.js";
import { castBakePrompt, NO_TEXT_LINE } from "../avatars/prompt.js";
import { parseSceneSpec } from "../blocking/spec.js";
import { sceneSystem } from "../blocking/draft.js";

const scene = { subjects: [{ label: "Kemi", asset: "person" }, { label: "Dayo", asset: "person" }, { label: "Wall", asset: "wall" }, { label: "Crowd", asset: "person", group: { count: 8 } }, { label: "kemi", asset: "person" }] };

describe("pictures for a blocked shot", () => {
  it("a blocked shot sends only its set picture, never a composed one", () => {
    const composed = { startImageAssetId: "ast_pic", spec: { blocking: "model", scene } };
    expect(isBlockedShot(composed)).toBe(true);
    expect(sentStartPicture(composed)).toBeNull();
    expect(blockedNeedsPicture(composed)).toBe(true);
    const set = { startImageAssetId: "ast_set", spec: { blocking: "model", scene, setPicture: "ast_set" } };
    expect(hasSetPicture(set)).toBe(true);
    expect(sentStartPicture(set)).toBe("ast_set");
    expect(blockedNeedsPicture(set)).toBe(false);
    // A picture swapped in later is not the set picture.
    expect(sentStartPicture({ ...set, startImageAssetId: "ast_other" })).toBeNull();
  });

  it("an unblocked shot sends its picture as before", () => {
    expect(sentStartPicture({ startImageAssetId: "ast_pic", spec: {} })).toBe("ast_pic");
    expect(sentStartPicture({ startImageAssetId: "ast_pic", spec: { blocking: "off", scene } })).toBe("ast_pic");
    expect(blockedNeedsPicture({ startImageAssetId: null, spec: {} })).toBe(false);
  });

  it("lists the people the layout puts on screen, once each, without crowds or things", () => {
    expect(layoutPeople({ spec: { blocking: "model", scene } })).toEqual(["Kemi", "Dayo"]);
  });
});

describe("cast pictures for layout people, the avatar creator's way", () => {
  it("each person keeps the look the layout draft gave them", () => {
    const shot = { spec: { blocking: "model", scene: { subjects: [{ label: "Kemi", asset: "person", look: "woman in her late twenties, dark brown skin, braids, cream blouse" }, { label: "Dayo", asset: "person" }] } } };
    expect(layoutCastLooks(shot)).toEqual([{ name: "Kemi", look: "woman in her late twenties, dark brown skin, braids, cream blouse" }, { name: "Dayo", look: "" }]);
  });

  it("a scene keeps a person's look line, refuses markup in it, and the draft asks for one per person", () => {
    const base = { version: 1, aspect: "16:9", fps: 24, durationSec: 2, cuts: [], notes: "", camera: { lens: 35, ease: "smooth", keys: [{ t: 0, pos: [0, 1.6, 6], target: [0, 1, 0] }] } };
    const ok = parseSceneSpec({ ...base, subjects: [{ id: "k", label: "Kemi", look: "woman, braids, cream blouse", shape: "capsule", size: [0.5, 1.7, 0.5], color: "#ff0000", keys: [{ t: 0, pos: [0, 0.85, 0], yaw: 0 }] }] });
    expect(ok.ok && ok.spec.subjects[0]!.look).toBe("woman, braids, cream blouse");
    const bad = parseSceneSpec({ ...base, subjects: [{ id: "k", label: "Kemi", look: "<b>x</b>", shape: "capsule", size: [0.5, 1.7, 0.5], color: "#ff0000", keys: [{ t: 0, pos: [0, 0.85, 0], yaw: 0 }] }] });
    expect(bad.ok).toBe(false);
    expect(sceneSystem()).toMatch(/Every person who is not in the Cast list gets a look/);
  });

  it("the sheet is the avatar frame with the look, on the layout reference, and asks for no writing", () => {
    const prompt = castBakePrompt("man in his thirties, short black hair, navy suit");
    expect(prompt).toMatch(/^Create one character sheet on a plain white background/);
    expect(prompt).toContain("Match the layout of the layout reference.");
    expect(prompt).toContain("The person: man in his thirties, short black hair, navy suit.");
    expect(prompt).toContain(NO_TEXT_LINE);
    expect(prompt).not.toMatch(/face reference|likeness/);
  });
});

