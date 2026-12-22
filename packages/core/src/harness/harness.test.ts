import { describe, expect, it } from "vitest";
import type { PlannedShot } from "../planner/parse.js";
import { applyMemoryPatch, emptyMemory, markMissing, MAX_ALWAYS_PINS, parseMemory, type CastItem } from "./memory.js";
import { parseShotSpec, plannedChecks, serialiseShotSpec, specFromForm, specFromPlannedShot, specHash } from "./spec.js";

/** A small deterministic stand-in for the real hash, which core receives from packages/local. */
const sha = () => { let h = 2166136261; return { update: (c: Uint8Array) => { for (const b of c) h = Math.imul(h ^ b, 16777619) >>> 0; }, digestHex: () => h.toString(16) }; };
const cast = (id: string, over: Partial<CastItem> = {}): CastItem => ({ id, name: id, kind: "person", sourceId: null, sheetAssetId: null, viewAssetIds: [], description: "", pin: "always", references: [], identityAssets: [], ...over });

describe("shot spec", () => {
  it("parses an empty or old payload into safe defaults", () => {
    expect(parseShotSpec(undefined).durationSec).toBe(4);
    expect(parseShotSpec({}, { durationSec: 6, aspect: "9:16" })).toMatchObject({ durationSec: 6, aspect: "9:16", userText: "", camera: { motion: "static" } });
    expect(parseShotSpec({ prompt: "legacy field", shotType: "bogus", aspect: "7:3" }).shotType).toBeUndefined();
  });
  it("round trips through serialise and parse", () => {
    const spec = parseShotSpec({
      subjects: [{ castId: "c1", label: "Mara", action: "turns" }], beats: ["she turns", "she smiles"], shotType: "medium-close",
      camera: { motion: "slow dolly back", lens: "35mm", viewpoint: "eye level", presetId: "dolly-back" }, setting: "kitchen", light: "warm", mood: "calm",
      sound: { dialogue: [{ who: "Mara", line: "Hello there" }], music: "soft", sfx: ["kettle"] }, frames: { start: { assetId: "a1" }, end: { assetId: "a2" } },
      durationSec: 8, aspect: "9:16", avoid: ["logos"], userText: "Mara greets us",
    });
    expect(parseShotSpec(serialiseShotSpec(spec))).toEqual(spec);
    expect(specHash(spec, sha())).toBe(specHash(parseShotSpec(serialiseShotSpec(spec)), sha()));
    expect(specHash({ ...spec, userText: "other" }, sha())).not.toBe(specHash(spec, sha()));
  });
  it("maps a planned shot and keeps the words as written", () => {
    const planned: PlannedShot = { prompt: "A wide shot of a boat at dawn", durationSec: 4, cameraPreset: null, mood: "calm", lighting: "golden", cut: "hard", references: [], framing: "wide", lens: "24mm", blocking: "boat centre", endState: "boat drifts out" };
    const spec = specFromPlannedShot(planned, "16:9");
    expect(spec.userText).toBe("A wide shot of a boat at dawn");
    expect(spec.shotType).toBe("wide");
    expect(spec.camera.lens).toBe("24mm");
    expect(spec.beats).toContain("boat drifts out");
    expect(spec.light).toBe("golden");
  });
  it("keeps a planned shot's size and beats for the critic, ending on how the shot ends", () => {
    expect(plannedChecks({ shotType: "close", beats: ["She lifts the cup", "She smiles"], endState: "She sets the cup down." })).toEqual({ shotType: "close", beats: ["She lifts the cup", "She smiles", "She sets the cup down"] });
    expect(plannedChecks({ framing: "establishing", beats: [], endState: "" })).toEqual({ shotType: "wide", beats: [] });
    expect(plannedChecks({ beats: ["He turns", "He walks out."], endState: "he walks out" }).beats).toEqual(["He turns", "He walks out."]);
    expect(plannedChecks({ framing: "pov" })).toEqual({ beats: [] });
  });
  it("maps the Create form with only what was set", () => {
    expect(specFromForm({ prompt: "A fox runs" })).toEqual({ subjects: [], beats: [], camera: { motion: "static" }, durationSec: 4, aspect: "16:9", userText: "A fox runs" });
    expect(specFromForm({ prompt: "x", durationSec: 8, aspect: "9:16", cameraPresetId: "orbit" }).camera).toEqual({ motion: "orbit", presetId: "orbit" });
  });
});

describe("project memory", () => {
  it("starts empty and parses damaged input", () => {
    expect(parseMemory(undefined)).toEqual(emptyMemory());
    expect(parseMemory({ revision: -3, cast: [{ id: "", name: "x" }, { id: "ok", name: "Ok", kind: "alien" }], rules: [{ id: "r", text: "  " }] }).cast).toEqual([cast("ok", { name: "Ok" })]);
  });
  it("bumps the revision, and a stale revision is a conflict that changes nothing", () => {
    const m0 = emptyMemory();
    const m1 = applyMemoryPatch(m0, 0, { cast: [cast("a")] });
    expect(m1.revision).toBe(1);
    expect(() => applyMemoryPatch(m1, 0, { cast: [] })).toThrow(/another tab/);
    expect(m1.cast).toHaveLength(1);
  });
  it("allows eight always-pinned items and rejects the ninth", () => {
    const eight = Array.from({ length: MAX_ALWAYS_PINS }, (_, i) => cast(`c${i}`));
    const m = applyMemoryPatch(emptyMemory(), 0, { cast: eight });
    expect(m.cast).toHaveLength(8);
    expect(() => applyMemoryPatch(m, 1, { cast: [...eight, cast("c9")] })).toThrow(/At most 8/);
    expect(applyMemoryPatch(m, 1, { cast: [...eight, cast("c9", { pin: "named" })] }).cast).toHaveLength(9);
  });
  it("counts the pinned rules and the look toward the limit", () => {
    const rules = Array.from({ length: 9 }, (_, i) => ({ id: `r${i}`, text: `rule ${i}`, pin: "always" as const }));
    expect(() => applyMemoryPatch(emptyMemory(), 0, { rules })).toThrow(/At most 8/);
  });
  it("shows a deleted asset as missing and clears the flag when it returns", () => {
    const m = applyMemoryPatch(emptyMemory(), 0, { cast: [cast("a", { sheetAssetId: "s1", viewAssetIds: ["v1"] }), cast("b")] });
    const gone = markMissing(m, new Set(["s1"]));
    expect(gone.cast.map((c) => c.missing === true)).toEqual([true, false]);
    expect(markMissing(gone, new Set(["s1", "v1"])).cast[0]!.missing).toBeUndefined();
  });
  it("stores only provider ids on identity assets", () => {
    const m = parseMemory({ cast: [{ id: "a", name: "A", identityAssets: [{ provider: "p", assetId: "x", groupId: "g", verification: "secret" }] }] });
    expect(m.cast[0]!.identityAssets).toEqual([{ provider: "p", assetId: "x", groupId: "g" }]);
  });
});

import { parsePlan, plannerSystem } from "../planner/parse.js";

describe("planner spec fields", () => {
  const cams = ["static", "dolly-in"];
  const fenced = (obj: unknown) => "```json\n" + JSON.stringify(obj) + "\n```";
  const mediumReply = { story: "s", shots: [{ prompt: "Mara pours tea.", durationSec: 4, cameraPreset: "static", mood: "", lighting: "", cut: "hard", references: [], shotType: "Medium Close", cameraMotion: "slow push in", viewpoint: "eye level", beats: ["she lifts the pot", "she pours", "she smiles", "steam rises", "extra beat"], dialogue: [{ who: "Mara", line: "Tea?" }, { who: "", line: "  " }] }] };
  it("reads the new fields from a fenced reply, every action included", () => {
    const r = parsePlan(fenced(mediumReply), cams);
    expect("shots" in r).toBe(true);
    const shot = "shots" in r ? r.shots[0]! : null;
    expect(shot).toMatchObject({ shotType: "medium-close", cameraMotion: "slow push in", viewpoint: "eye level", dialogue: [{ who: "Mara", line: "Tea?" }] });
    expect(shot!.beats).toHaveLength(5);
    const spec = specFromPlannedShot(shot!, "16:9");
    expect(spec.shotType).toBe("medium-close");
    expect(spec.sound?.dialogue).toEqual([{ who: "Mara", line: "Tea?" }]);
    expect(spec.camera).toMatchObject({ motion: "slow push in", viewpoint: "eye level" });
    expect(spec.userText).toBe("Mara pours tea.");
  });
  it("an older reply without the fields parses as before, and a bad shot type is dropped", () => {
    const old = { story: "", shots: [{ prompt: "A boat.", durationSec: 4, cameraPreset: null, mood: "", lighting: "", cut: "hard", references: [], shotType: "giant" }] };
    const r = parsePlan(JSON.stringify(old), cams);
    const shot = "shots" in r ? r.shots[0]! : null;
    expect(shot!.shotType).toBeUndefined();
    expect(shot!.beats).toBeUndefined();
  });
  it("asks for the new fields and keeps the six shot types in the prompt", () => {
    const system = plannerSystem(cams);
    for (const t of ["extreme-wide", "medium-close", "extreme-close"]) expect(system).toContain(t);
    expect(system).toContain("dialogue");
  });
});
