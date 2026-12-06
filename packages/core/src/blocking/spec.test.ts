import { describe, expect, it } from "vitest";
import {
  SCENE_LIMITS,
  SCENE_SPEC_V1,
  canonicalSceneSpec,
  hashSceneSpec,
  parseSceneSpec,
  type SceneSpec,
} from "./spec.js";
import { sceneSystem, sceneWithRepair } from "./draft.js";
import type { IncrementalHash } from "../hash.js";
import { RiffError } from "../errors.js";

const good = (): SceneSpec => ({
  version: SCENE_SPEC_V1,
  aspect: "16:9",
  fps: 24,
  durationSec: 6,
  subjects: [
    { id: "alex", label: "Alex", castRef: "cast_1", shape: "capsule", size: [0.5, 1.8, 0.5], color: "#ff3366", keys: [{ t: 0, pos: [-2, 0.9, 0], yaw: 0 }, { t: 6, pos: [2, 0.9, 0], yaw: 0 }] },
    { id: "car", label: "Car", shape: "box", size: [4, 1.4, 1.8], color: "#3366ff", keys: [{ t: 0, pos: [0, 0.7, -6], yaw: 90 }] },
  ],
  camera: { lens: 35, keys: [{ t: 0, pos: [0, 1.6, 6], target: [0, 1, 0] }, { t: 6, pos: [1, 1.6, 4], target: { subject: "alex" } }], ease: "smooth" },
  cuts: [],
  notes: "Alex crosses in front of the parked car.",
});

describe("scene spec parsing", () => {
  it("accepts a valid spec and returns it normalised", () => {
    const r = parseSceneSpec(JSON.parse(JSON.stringify(good())));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.spec).toEqual(good());
  });

  it("is deterministic: key order and tiny float noise do not change the canonical form", () => {
    const a = good();
    const b = JSON.parse(JSON.stringify(good()));
    b.subjects[0].keys[0].pos = [-2.00000001, 0.9, 0];
    const ra = parseSceneSpec(a);
    const rb = parseSceneSpec(b);
    expect(ra.ok && rb.ok).toBe(true);
    if (ra.ok && rb.ok) expect(canonicalSceneSpec(ra.spec)).toBe(canonicalSceneSpec(rb.spec));
  });

  it("rejects non-objects, wrong versions and unknown shapes with a path", () => {
    expect(parseSceneSpec("nope").ok).toBe(false);
    expect(parseSceneSpec(null).ok).toBe(false);
    const v = { ...good(), version: 3 };
    expect(parseSceneSpec(v)).toMatchObject({ ok: false });
    const s = good(); (s.subjects[0] as { shape: string }).shape = "mesh-from-url";
    const r = parseSceneSpec(s);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/subjects\[0\]\.shape/);
  });

  it("never accepts code, urls or script-like strings in any field", () => {
    for (const bad of ["<script>alert(1)</script>", "javascript:alert(1)", "https://evil.example/x.glb", "${process.env}", "function(){}"]) {
      const s = good(); s.subjects[0]!.label = bad;
      expect(parseSceneSpec(s).ok, bad).toBe(false);
      const n = good(); n.notes = bad;
      expect(parseSceneSpec(n).ok, `notes ${bad}`).toBe(false);
    }
    const extra = { ...good(), onLoad: "x" };
    expect(parseSceneSpec(extra).ok).toBe(false);
  });

  it("enforces numeric caps and ordering", () => {
    const tooLong = good(); tooLong.durationSec = SCENE_LIMITS.maxDurationSec + 1;
    expect(parseSceneSpec(tooLong).ok).toBe(false);
    const nan = good(); nan.subjects[0]!.keys[0]!.pos = [Number.NaN, 0, 0];
    expect(parseSceneSpec(nan).ok).toBe(false);
    const far = good(); far.subjects[0]!.keys[0]!.pos = [SCENE_LIMITS.maxCoord + 1, 0, 0];
    expect(parseSceneSpec(far).ok).toBe(false);
    const lens = good(); lens.camera.lens = 5;
    expect(parseSceneSpec(lens)).toMatchObject({ ok: true, spec: { camera: { lens: SCENE_LIMITS.minLens } } });
    const unordered = good(); unordered.camera.keys = [{ t: 3, pos: [0, 0, 0], target: [0, 0, 1] }, { t: 1, pos: [0, 0, 0], target: [0, 0, 1] }];
    expect(parseSceneSpec(unordered).ok).toBe(false);
    const late = good(); late.camera.keys[1]!.t = 9;
    expect(parseSceneSpec(late).ok).toBe(false);
    const size = good(); size.subjects[0]!.size = [0, 1, 1];
    expect(parseSceneSpec(size).ok).toBe(false);
  });

  it("bounds counts so a bad output cannot hang the renderer", () => {
    const many = good();
    many.subjects = Array.from({ length: SCENE_LIMITS.maxSubjects + 1 }, (_, i) => ({ id: `s${i}`, label: `S${i}`, shape: "box" as const, size: [1, 1, 1] as [number, number, number], color: "#cccccc", keys: [{ t: 0, pos: [0, 0, 0] as [number, number, number], yaw: 0 }] }));
    expect(parseSceneSpec(many).ok).toBe(false);
    const keys = good();
    keys.camera.keys = Array.from({ length: SCENE_LIMITS.maxCameraKeys + 1 }, (_, i) => ({ t: (i * 6) / (SCENE_LIMITS.maxCameraKeys + 1), pos: [0, 1, 5] as [number, number, number], target: [0, 1, 0] as [number, number, number] }));
    expect(parseSceneSpec(keys).ok).toBe(false);
    const cuts = good(); cuts.cuts = Array.from({ length: SCENE_LIMITS.maxCuts + 1 }, (_, i) => 0.1 + i * 0.1);
    expect(parseSceneSpec(cuts).ok).toBe(false);
  });

  it("checks references between fields", () => {
    const dup = good(); dup.subjects[1]!.id = "alex";
    expect(parseSceneSpec(dup).ok).toBe(false);
    const bad = good(); bad.camera.keys[1]!.target = { subject: "ghost" };
    const r = parseSceneSpec(bad);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.join(" ")).toMatch(/ghost/);
    const cut = good(); cut.cuts = [0];
    expect(parseSceneSpec(cut).ok).toBe(false);
    const cut2 = good(); cut2.cuts = [2, 2];
    expect(parseSceneSpec(cut2).ok).toBe(false);
  });

  it("accepts a per-key lens and a seeded shake, and bounds both", () => {
    const ok = good(); ok.camera.keys[0]!.lens = 50; ok.camera.shake = { amount: 0.4, seed: 12 };
    expect(parseSceneSpec(ok)).toMatchObject({ ok: true });
    // Styling numbers past their bound are pulled back to it instead of losing the whole scene.
    const lens = good(); lens.camera.keys[0]!.lens = 500;
    const lensOut = parseSceneSpec(lens);
    expect(lensOut.ok && lensOut.spec.camera.keys[0]!.lens).toBe(SCENE_LIMITS.maxLens);
    const amount = good(); amount.camera.shake = { amount: 2, seed: 1 };
    expect(parseSceneSpec(amount)).toMatchObject({ ok: true, spec: { camera: { shake: { amount: 1 } } } });
    const yaw = good(); yaw.subjects[0]!.keys[0]!.yaw = 450;
    const yawOut = parseSceneSpec(yaw);
    expect(yawOut.ok && yawOut.spec.subjects[0]!.keys[0]!.yaw).toBe(-270);
    const seed = good(); seed.camera.shake = { amount: 0.5, seed: 1.5 };
    expect(parseSceneSpec(seed).ok).toBe(false);
    const extra = good(); (extra.camera as { shake: unknown }).shake = { amount: 0.5, seed: 1, speed: 9 };
    expect(parseSceneSpec(extra).ok).toBe(false);
  });

  it("requires at least one subject key and one camera key", () => {
    const a = good(); a.subjects[0]!.keys = [];
    expect(parseSceneSpec(a).ok).toBe(false);
    const b = good(); b.camera.keys = [];
    expect(parseSceneSpec(b).ok).toBe(false);
  });
});

describe("scene spec hashing", () => {
  const fake = (): IncrementalHash => {
    let acc = "";
    return { update: (c) => { acc += new TextDecoder().decode(c); }, digestHex: () => `h${acc.length}:${acc.slice(0, 12)}` };
  };
  it("hashes the canonical form", () => {
    const r = parseSceneSpec(good());
    expect(r.ok).toBe(true);
    if (r.ok) expect(hashSceneSpec(r.spec, fake())).toBe(hashSceneSpec(r.spec, fake()));
  });
});

describe("model drafting with one repair retry", () => {
  const reply = (spec: unknown) => JSON.stringify(spec);
  it("returns the first valid spec with one call", async () => {
    let reserved = 0; const prompts: string[] = [];
    const out = await sceneWithRepair({ request: "Alex crosses", reserve: async () => { reserved += 1; }, complete: async (p) => { prompts.push(p); return "```json\n" + reply(good()) + "\n```"; } });
    expect(out.ok).toBe(true);
    expect(reserved).toBe(1);
    expect(prompts).toHaveLength(1);
  });
  it("repairs once, counts both calls against the caps, and names what was wrong", async () => {
    let reserved = 0; const prompts: string[] = [];
    const broken = good(); (broken as { fps: number }).fps = 60;
    const answers = [reply(broken), reply(good())];
    const out = await sceneWithRepair({ request: "Alex crosses", reserve: async () => { reserved += 1; }, complete: async (p) => { prompts.push(p); return answers.shift()!; } });
    expect(out.ok).toBe(true);
    expect(reserved).toBe(2);
    expect(prompts[1]).toMatch(/fps/);
  });
  it("keeps a usable first draft when the repair call itself fails, but a Stop still stops", async () => {
    const sunk = good(); sunk.subjects[0]!.keys[0]!.pos = [-2, -0.5, 0];
    const answers = [reply(sunk)];
    const fail = (code: "timeout" | "cancelled") => async () => { const a = answers.shift(); if (a) return a; throw new RiffError(code, "x", "y"); };
    const kept = await sceneWithRepair({ request: "x", reserve: async () => undefined, complete: fail("timeout") });
    expect(kept.ok && kept.issues.some((i) => i.level === "fix")).toBe(true);
    answers.push(reply(sunk));
    await expect(sceneWithRepair({ request: "x", reserve: async () => undefined, complete: fail("cancelled") })).rejects.toSatisfy((e) => e instanceof RiffError && e.code === "cancelled");
  });
  it("stops after the repair and reports unreadable, never a third call", async () => {
    let reserved = 0;
    const out = await sceneWithRepair({ request: "x", reserve: async () => { reserved += 1; }, complete: async () => "not json at all" });
    expect(out).toMatchObject({ ok: false, error: "unreadable" });
    expect(out.ok ? [] : out.reasons).toEqual(["spec: must be an object"]);
    expect(reserved).toBe(2);
  });
  it("the system prompt asks for data only and forbids code", () => {
    const s = sceneSystem();
    expect(s).toMatch(/JSON only/i);
    expect(s).toMatch(/no code/i);
    expect(s).toContain(String(SCENE_LIMITS.maxSubjects));
  });
  it("the system prompt asks for natural movement: no walk clips for travel, arms-only clips while moving, real paces", () => {
    const s = sceneSystem();
    expect(s).toMatch(/never add a walk or run clip to travel/);
    expect(s).toMatch(/only clips for its arms and head/);
    expect(s).toMatch(/a walk covers about 1\.0 to 1\.6 m a second/);
  });
});
