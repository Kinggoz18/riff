import { describe, expect, it } from "vitest";
import { decideRoute, type RouterHelpers, type RouterInput } from "./decide.js";
import { defaultPolicy, mergePolicy } from "./policy.js";

const H3 = "fal:minimax/h3/reference-to-video";
const H3_MAX = "fal:minimax/h3-max/reference-to-video";
const WAN = "fal:alibaba/wan-3.0/reference-to-video";
const O3 = "fal:fal-ai/kling-video/o3/standard/reference-to-video";
const OMNI = "replicate:kwaivgi/kling-v3-omni-video";
const SEEDANCE = "fal:bytedance/seedance-2.5/reference-to-video";

const policy = defaultPolicy();
/** Catalog rates for the pins the policy file carries no price for. */
const LISTED: Record<string, number> = { [WAN]: 0.1, [O3]: 0.112, [OMNI]: 0.14 };
const helpers: RouterHelpers = { listedUsdPerSec: (key) => LISTED[key] ?? null };

const base: RouterInput = {
  faces: false, chained: false, startFrame: false, complexity: 0, durationSec: 5, preference: "balanced",
  override: null, providers: { fal: true, replicate: true }, settingsDraft: "fal:alibaba/wan-3.0/reference-to-video", settingsFinal: OMNI,
};
const decide = (over: Partial<RouterInput>, h: RouterHelpers = helpers, p = policy) => decideRoute({ ...base, ...over }, p, h);

describe("router decisions", () => {
  it("1. an override wins and is only reported", () => {
    const d = decide({ override: SEEDANCE, faces: true });
    expect(d.rule).toBe(1);
    expect(d.draft?.key).toBe(SEEDANCE);
    expect(d.final?.key).toBe(SEEDANCE);
    expect(d.blocked).toBeNull();
    // A pick the router can see a problem with still stands, with the problem noted beside it.
    const noKey = decide({ override: H3, providers: { fal: false, replicate: true } });
    expect(noKey.draft?.key).toBe(H3);
    expect(noKey.reasons.join(" ")).toMatch(/Note: .*no fal key/);
  });

  it("2. faces use O3 Standard for draft and final", () => {
    const d = decide({ faces: true });
    expect(d.rule).toBe(2);
    expect(d.draft?.key).toBe(O3);
    expect(d.final?.key).toBe(O3);
    expect(d.final?.usdPerSec).toBe(0.112);
  });

  it("2. faces fall to Omni when O3 has no key, and use Omni when references exceed O3", () => {
    expect(decide({ faces: true, providers: { fal: false, replicate: true } }).final?.key).toBe(OMNI);
    expect(decide({ faces: true, referencesOverO3: true }).final?.key).toBe(OMNI);
  });

  it("2. faces stop with Needs you when nothing qualifies, and never pick MiniMax, Wan or Seedance", () => {
    const d = decide({ faces: true, providers: { fal: false, replicate: false } });
    expect(d.blocked?.message).toMatch(/real faces/);
    expect(d.blocked?.problems.length).toBeGreaterThan(0);
    const rejected = decide({ faces: true, rejected: [O3, OMNI] });
    expect(rejected.blocked).not.toBeNull();
    expect([H3, H3_MAX, WAN, SEEDANCE]).not.toContain(rejected.final?.key);
  });

  it("3. a chained shot uses H3 Max at 480P then 768P", () => {
    const d = decide({ chained: true });
    expect(d.rule).toBe(3);
    expect(d.draft).toMatchObject({ key: H3_MAX, resolution: "480P" });
    expect(d.final).toMatchObject({ key: H3_MAX, resolution: "768P", usdPerSec: 0.08 });
    expect(d.estimate.finalUsd).toBe(0.4);
  });

  it("3. quality finishes a start-frame shot on O3 Standard; H3 base is never used for a start frame", () => {
    expect(decide({ startFrame: true, preference: "quality" }).final?.key).toBe(O3);
    expect(decide({ startFrame: true }).draft?.key).not.toBe(H3);
  });

  it("4. economy skips the draft for a simple short shot, else drafts on H3", () => {
    const simple = decide({ preference: "economy", complexity: 1, durationSec: 4 });
    expect(simple.rule).toBe(4);
    expect(simple.skipDraft).toBe(true);
    expect(simple.draft).toBeNull();
    // fal base H3 makes 5 to 15 s clips, so a 4 s shot goes to H3 Max.
    expect(simple.final).toMatchObject({ key: H3_MAX, resolution: "768P", usdPerSec: 0.08 });
    const five = decide({ preference: "economy", complexity: 0, durationSec: 5 });
    expect(five.skipDraft).toBe(false);
    expect(five.final).toMatchObject({ key: H3, resolution: "768P", usdPerSec: 0.06 });
    const longer = decide({ preference: "economy", complexity: 1, durationSec: 6 });
    expect(longer.skipDraft).toBe(false);
    expect(longer.draft).toMatchObject({ key: H3, resolution: "480P" });
    expect(decide({ preference: "economy", complexity: 2, durationSec: 4 }).skipDraft).toBe(false);
  });

  it("5. quality on a hard shot drafts cheap and finishes premium", () => {
    const d = decide({ preference: "quality", complexity: 4, durationSec: 5 });
    expect(d.rule).toBe(5);
    expect(d.draft?.key).toBe(H3);
    expect(d.final).toMatchObject({ key: SEEDANCE, resolution: "720p", usdPerSec: 0.473 });
    // 5 s at the 720p rate is the figure the plan quotes: about $2.37.
    expect(d.estimate.finalUsd).toBeCloseTo(2.37, 1);
  });

  it("5. a premium final over the dollar cap falls through", () => {
    const cheap = mergePolicy(policy, { maxFinalUsd: 1 }).policy;
    const d = decide({ preference: "quality", complexity: 4 }, helpers, cheap);
    expect(d.final?.key).not.toBe(SEEDANCE);
    expect(d.estimate.finalUsd).toBeLessThanOrEqual(1);
  });

  it("6. a clip longer than the Settings model allows moves to a model with no stated limit", () => {
    const d = decide({ settingsDraft: H3, settingsFinal: H3, durationSec: 20, preference: "balanced" });
    expect(d.rule).toBe(6);
    expect(d.final?.key).toBe(WAN);
  });

  it("6. blocks with the problems when no model covers the clip", () => {
    const limited = mergePolicy(policy, { models: { [WAN]: { tier: "economy", realFaces: "sometimes", startFrame: true, durationSec: [1, 10] } } }).policy;
    const d = decide({ settingsDraft: H3, settingsFinal: H3, durationSec: 20 }, helpers, limited);
    expect(d.blocked?.message).toMatch(/20 s/);
    expect(d.blocked?.problems.join(" ")).toMatch(/up to 15 s/);
  });

  it("6. a covering model is chosen when one exists", () => {
    const longer = mergePolicy(policy, { models: { "fal:acme/long": { tier: "economy", realFaces: "unknown", startFrame: false, durationSec: [4, 30], resolutions: ["720p"], usdPerSec: { "720p": 0.07 } } }, chains: { noStartFrame: ["fal:acme/long"] } }).policy;
    const d = decide({ settingsDraft: H3, settingsFinal: H3, durationSec: 20 }, helpers, longer);
    expect(d.rule).toBe(6);
    expect(d.final?.key).toBe("fal:acme/long");
  });

  it("7. otherwise the Settings picks", () => {
    const d = decide({});
    expect(d.rule).toBe(7);
    expect(d.draft?.key).toBe(base.settingsDraft);
    expect(d.final?.key).toBe(OMNI);
  });

  it("never auto-selects a model with no listed price", () => {
    const d = decide({ chained: true }, { listedUsdPerSec: () => null }, mergePolicy(policy, { models: { [H3_MAX]: { tier: "economy", realFaces: "unknown", startFrame: true } } }).policy);
    expect(d.final?.key).not.toBe(H3_MAX);
  });

  it("skips a model the catalog check refuses", () => {
    const d = decide({ chained: true }, { ...helpers, problemOf: (key) => (key === H3_MAX ? "cannot make 9:16" : null) });
    expect(d.final?.key).toBe(WAN);
  });

  it("realism prefers the realism chain, while faces and the user's own pick still win", () => {
    const priced = { listedUsdPerSec: (key: string) => ({ [WAN]: 0.1, [O3]: 0.112, [OMNI]: 0.14, "fal:fal-ai/kling-video/o3/pro/reference-to-video": 0.14, [SEEDANCE]: 0.2 } as Record<string, number>)[key] ?? null };
    const real = decide({ preference: "realism" }, priced);
    expect(real.rule).toBe(5);
    expect(real.final?.key).toBe("fal:fal-ai/kling-video/o3/pro/reference-to-video");
    expect(real.reasons.join(" ")).toMatch(/Realism/);
    expect(decide({ preference: "realism", faces: true }, priced).rule).toBe(2);
    expect(decide({ preference: "realism", override: WAN }, priced).rule).toBe(1);
    expect(decide({ preference: "realism", startFrame: true }, priced).final?.key).toBe("fal:fal-ai/kling-video/o3/pro/reference-to-video");
    expect(decide({ preference: "balanced" }, priced).rule).not.toBe(5);
  });
});
