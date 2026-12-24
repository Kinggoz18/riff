import { describe, expect, it } from "vitest";
import { adherenceWhy, applyFieldEdits, criticChecklist, failedFields, parseCritique } from "./critique.js";
import { parseShotSpec } from "./spec.js";

const spec = parseShotSpec({ shotType: "close", subjects: [{ label: "Mara", action: "" }], camera: { motion: "slow dolly back" }, beats: ["she looks up", "she smiles"] });

describe("critique", () => {
  it("reads the new reply with adherence and realism", () => {
    const c = parseCritique('{"identity":80,"style":75,"motion":70,"adherence":{"shotType":false,"cast":true,"camera":null,"endState":true,"rules":null},"realism":64}');
    expect(c).toMatchObject({ identity: 80, realism: 64, adherence: { shotType: false, cast: true, camera: null, rules: null } });
    expect(failedFields(c as never)).toEqual(["shotType"]);
  });
  it("still reads an old three-key reply, with every extra axis not applicable", () => {
    const c = parseCritique('{"identity":86,"style":70,"motion":80}');
    expect(c).toMatchObject({ realism: null, adherence: { shotType: null, cast: null, camera: null, endState: null, rules: null } });
  });
  it("keeps unreadable as unreadable, and ignores out of range realism", () => {
    expect(parseCritique("looks fine")).toEqual({ error: "unreadable" });
    expect(parseCritique('{"identity":1,"style":1,"motion":1,"realism":400}')).toMatchObject({ realism: null });
  });
  it("lists only what the shot set", () => {
    expect(criticChecklist(spec, ["No logos"])).toMatch(/shotType: close[\s\S]*cast: Mara[\s\S]*camera: slow dolly back[\s\S]*endState: she smiles[\s\S]*rules: No logos/);
    expect(criticChecklist({}, [])).toBe("The shot set no checks.");
  });
  it("maps each failure to one edit and replaces an earlier edit instead of stacking", () => {
    const once = applyFieldEdits("Mara looks up.", ["shotType", "camera"], spec, { cap: 400 });
    expect(once).toContain("Close shot, framed exactly so.");
    expect(once).toContain("Camera: slow dolly back, steady.");
    const twice = applyFieldEdits(once, ["endState"], spec, { cap: 400 });
    expect(twice).toBe("Mara looks up. It ends with: she smiles.");
  });
  it("asks a shot cut between angles for its cuts, and one that is a single view for none", () => {
    const angle = { sec: 2, action: "The wind lifts his shirt" };
    expect(applyFieldEdits("A boy.", ["camera", "shotType"], { angles: [angle, angle] }, { cap: 400 })).toBe("A boy. Cut between the angles in the order they are listed.");
    expect(applyFieldEdits("A boy.", ["camera", "endState"], { angles: [angle] }, { cap: 400 })).toBe("A boy. Keep to the one view, with no cut in it.");
  });
  it("never passes the cap and never cuts the words", () => {
    expect(applyFieldEdits("Mara looks up.", ["shotType"], spec, { cap: 20 })).toBe("Mara looks up.");
  });
  it("says why in plain words", () => {
    expect(adherenceWhy(["shotType", "camera"])).toBe("Missed the shot size and the camera move.");
    expect(adherenceWhy([])).toBeNull();
  });
});

describe("the product check", () => {
  it("asks about the product, reports a miss in plain words and adds one clause on a reshoot", async () => {
    const { criticChecklist, parseCritique, failedFields, adherenceWhy, applyFieldEdits, PRODUCT_EDIT } = await import("./critique.js");
    expect(criticChecklist({}, [], "the blue phone")).toContain("product: the blue phone, exactly as in its picture");
    const c = parseCritique('{"identity":90,"style":90,"motion":90,"adherence":{"product":false},"realism":80}');
    if ("error" in c) throw new Error("unreadable");
    expect(failedFields(c)).toEqual(["product"]);
    expect(adherenceWhy(failedFields(c))).toBe("Missed the product.");
    expect(applyFieldEdits("A hand holds the phone.", ["product"], {}, { cap: 500 })).toBe(`A hand holds the phone. ${PRODUCT_EDIT}`);
  });
});
