import { describe, expect, it } from "vitest";
import { decideRoute, type RouterHelpers, type RouterInput } from "./decide.js";
import { defaultPolicy, defaultPolicyWarnings } from "./policy.js";

const H3_3D = "fal:minimax/h3-max/3d-to-video";
const H3_REF = "fal:minimax/h3-max/reference-to-video";
const OMNI = "replicate:kwaivgi/kling-v3-omni-video";
const WAN = "fal:alibaba/wan-3.0/reference-to-video";
const SEEDANCE = "fal:bytedance/seedance-2.5/reference-to-video";

const policy = defaultPolicy();
const helpers: RouterHelpers = { listedUsdPerSec: (key) => ({ [OMNI]: 0.14, [WAN]: 0.1 }[key] ?? null) };
const base: RouterInput = {
  faces: false, chained: false, startFrame: false, complexity: 0, durationSec: 6, preference: "balanced", override: null,
  providers: { fal: true, replicate: true }, settingsDraft: WAN, settingsFinal: OMNI, layout: { durationSec: 6, cuts: [] },
};
const decide = (over: Partial<RouterInput> = {}) => decideRoute({ ...base, ...over }, policy, helpers);

describe("router: layout clip", () => {
  it("the bundled policy loads clean and lists the 3D pin as a layout model", () => {
    expect(defaultPolicyWarnings()).toEqual([]);
    expect(policy.models[H3_3D]).toMatchObject({ layoutGuide: true, requestUsd: 0.5, minShotSec: 5 });
    expect(policy.chains.layout[0]).toBe(H3_3D);
  });

  it("without faces the purpose-built 3D route is first, and only layout models are ever picked", () => {
    const d = decide();
    expect(d.rule).toBe(8);
    expect(d.final?.key).toBe(H3_3D);
    expect(d.warning).toBeUndefined();
    for (const key of policy.chains.layout) expect(policy.models[key]?.layoutGuide, key).toBe(true);
  });

  it("prices the clip at the per-shot minimum plus the request fee", () => {
    const short = decide({ durationSec: 3, layout: { durationSec: 3, cuts: [] } });
    // 5 s minimum at 768P ($0.08/s) plus the $0.50 request fee, plus the one picture the model makes when none is given.
    expect(short.estimate.finalUsd).toBe(1.0);
    // With a picture of your own there is no generated-picture charge.
    expect(decide({ durationSec: 3, layout: { durationSec: 3, cuts: [] }, referenceImages: 1 }).estimate.finalUsd).toBe(0.9);
    const cut = decide({ durationSec: 8, layout: { durationSec: 8, cuts: [2] } });
    // A cut starts a second shot: 5 s + 6 s billed.
    expect(cut.estimate.finalUsd).toBe(Math.round((0.08 * 11 + 0.5 + 0.1) * 100) / 100);
  });

  it("layout clips go to H3 only for now: Wan and the others are off the layout routes until a test shows they follow one", () => {
    expect(policy.chains.layout).toEqual([H3_3D, H3_REF]);
    expect(policy.models[WAN]?.layoutGuide).not.toBe(true);
    // Real faces still go to H3, with the plain warning that it is not proven on them.
    const d = decide({ faces: true });
    expect(d.rule).toBe(8);
    expect(d.final?.key).toBe(H3_3D);
    expect(d.warning).toMatch(/not been proven on real faces/);
  });

  it("real faces fall back to the best layout model with a plain warning when none is proven", () => {
    const d = decide({ faces: true, providers: { fal: true, replicate: false } });
    expect(d.rule).toBe(8);
    expect(d.final?.key).toBe(H3_3D);
    expect(d.warning).toMatch(/not been proven on real faces/);
    expect(d.warning).toMatch(/will not retry on the same model/);
    expect(d.reasons.join(" ")).toMatch(/Warning:/);
  });

  it("a likeness rejection removes that model and the next one is tried, never the same one", () => {
    const d = decide({ faces: true, providers: { fal: true, replicate: false }, rejected: [H3_3D] });
    expect(d.final?.key).not.toBe(H3_3D);
  });

  it("without a fal key nothing takes a layout clip, and it stops before spend", () => {
    const d = decide({ providers: { fal: false, replicate: true } });
    expect(d.final).toBeNull();
    expect(d.blocked?.message).toMatch(/layout clip/);
  });

  it("stops with a reason when nothing takes a layout clip", () => {
    const d = decide({ providers: { fal: false, replicate: false } });
    expect(d.blocked?.message).toMatch(/layout clip/);
    expect(d.final).toBeNull();
  });

  it("the clip is never longer than the model accepts", () => {
    const d = decide({ durationSec: 20, layout: { durationSec: 20, cuts: [] } });
    expect(d.final?.key).not.toBe(H3_3D);
  });

  it("cuts inside the clip only go to a model that follows them", () => {
    const d = decide({ durationSec: 8, layout: { durationSec: 8, cuts: [3] } });
    expect(d.final?.key).toBe(H3_3D);
    const noFal = decide({ durationSec: 8, layout: { durationSec: 8, cuts: [3] }, providers: { fal: false, replicate: true } });
    expect(noFal.blocked?.message).toMatch(/layout clip/);
    expect(noFal.final).toBeNull();
  });

  it("a shot without a layout clip routes exactly as before", () => {
    const d = decide({ layout: undefined });
    expect(d.rule).not.toBe(8);
  });

  it("the user's own pick still wins", () => {
    const d = decide({ override: SEEDANCE });
    expect(d.rule).toBe(1);
    expect(d.final?.key).toBe(SEEDANCE);
  });

  it("the 3D pin sends one generated reference at most, never none it cannot send", () => {
    expect(policy.models[H3_3D]?.send).toEqual({ max_generated_reference_images: 1 });
    expect(policy.models[H3_REF]?.layoutGuide).toBe(true);
  });
});
