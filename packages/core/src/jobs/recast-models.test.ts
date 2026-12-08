import { describe, expect, it } from "vitest";
import { createFakeProvider } from "../provider/fake/adapter.js";
import { falListedRates } from "../provider/listed-prices.js";
import { RECAST_VIDEO_MODEL, buildRecastVideoInput } from "./recast.js";
import { RECAST_MODELS, recastModelLabel, recastModelOf, recastPick } from "./recast-models.js";

const STD = "fal-ai/kling-video/o3/standard/video-to-video/edit";
const PRO = "fal-ai/kling-video/o3/pro/video-to-video/edit";

describe("the Recast video model is a setting", () => {
  it("defaults to Kling Omni on Replicate for drafts and HD, as before", () => {
    for (const quality of ["draft", "final"]) expect(recastPick({ quality })).toEqual({ provider: "replicate", id: RECAST_VIDEO_MODEL, version: null });
    expect(recastPick({ setting: "replicate-omni", quality: "final" }).id).toBe(RECAST_VIDEO_MODEL);
  });

  it("uses fal's standard edit for drafts and its pro edit for HD when chosen", () => {
    expect(recastPick({ setting: "fal-o3-edit", quality: "draft" })).toEqual({ provider: "fal", id: STD, version: null });
    expect(recastPick({ setting: "fal-o3-edit", quality: "final" })).toEqual({ provider: "fal", id: PRO, version: null });
  });

  it("keeps the family a take started on, whatever the setting says now", () => {
    expect(recastPick({ setting: "fal-o3-edit", started: { provider: "replicate", id: RECAST_VIDEO_MODEL }, quality: "final" }).id).toBe(RECAST_VIDEO_MODEL);
    expect(recastPick({ setting: "replicate-omni", started: { provider: "fal", id: STD }, quality: "final" })).toMatchObject({ provider: "fal", id: PRO });
    // A pick no Recast model has (an old or unknown model) is not a family: the setting decides.
    expect(recastPick({ setting: "fal-o3-edit", started: { provider: "fal", id: "fal-ai/other" }, quality: "draft" }).id).toBe(STD);
    expect(recastModelOf({ provider: "replicate", id: STD })).toBeNull();
    expect(recastModelLabel({ provider: "fal", id: PRO })).toBe("Kling O3 edit on fal");
  });

  it("prices both fal endpoints from their public pages", () => {
    expect(falListedRates(STD)).toMatchObject({ usd_per_second: "0.126" });
    expect(falListedRates(PRO)).toMatchObject({ usd_per_second: "0.168" });
    for (const row of RECAST_MODELS) expect(row.draft && row.final).toBeTruthy();
  });
});

describe("fal's Kling O3 edit, read from its own schema", () => {
  it("reads the clip limits and the four-picture limit with a clip from the schema's own words", async () => {
    const model = await createFakeProvider({ kind: "fal" }).getModel(STD);
    expect(model.caps.sourceClip).toMatchObject({ min: 3, max: 15, sizeMb: 200, pxRange: [720, 3840] });
    expect(model.caps.output.referenceSettings?.maxReferenceImages).toBe(4);
  });

  it("sends the guide clip as the video to edit, the cast as elements, the source's sound off, and no sound input", async () => {
    const model = await createFakeProvider({ kind: "fal" }).getModel(STD);
    const slots = [
      { url: "https://x/a.png", role: "identity" as const, strength: 1, character: "Ada", characterSource: "person:P1" },
      { url: "https://x/b.png", role: "identity" as const, strength: 1, character: "Bo", characterSource: "person:P2" },
    ];
    const input = buildRecastVideoInput(model.schema, { prompt: "Replace the two men with the references.", modelId: STD, resolution: "720p", durationSec: 9.8, guideUrl: "https://x/guide.mp4", audioUrl: "https://x/voice.wav", slots, legend: "", motionGuide: "advanced", mode: "transfer", width: 1280, height: 720 }) as Record<string, unknown>;
    expect(input.video_url).toBe("https://x/guide.mp4");
    expect(input.keep_audio).toBe(false);
    expect(Object.keys(input).filter((key) => /audio/i.test(key))).toEqual(["keep_audio"]);
    expect(JSON.stringify(input)).not.toContain("voice.wav");
    expect(Array.isArray(input.elements)).toBe(true);
    expect(String(input.prompt)).toMatch(/@Video1/);
    expect(String(input.prompt)).toMatch(/@Element1/);
    expect(String(input.prompt)).not.toMatch(/<<<(?:video|image)_/);
    // The edit endpoint lists no length or shape: none is sent, and the clip keeps its own.
    expect(input.duration).toBeUndefined();
    expect(input.aspect_ratio).toBeUndefined();
  });
});

describe("the one-step recast", () => {
  const ID = "minimax/h3-max/recast";
  it("is one model for drafts and HD, marked as doing the replacement itself, and no other choice is", () => {
    expect(recastPick({ setting: "fal-one-step", quality: "draft" })).toEqual({ provider: "fal", id: ID, version: null });
    expect(recastPick({ setting: "fal-one-step", quality: "final" }).id).toBe(ID);
    expect(RECAST_MODELS.filter((row) => row.direct).map((row) => row.key)).toEqual(["fal-one-step"]);
    // A take started on it keeps it; the default is still Riff's own Recast.
    expect(recastPick({ setting: "replicate-omni", started: { provider: "fal", id: ID }, quality: "final" }).id).toBe(ID);
    expect(recastPick({ quality: "draft" }).id).toBe(RECAST_VIDEO_MODEL);
  });

  it("says in the picker what each choice does in one short line, without a model's name or a word against it", () => {
    const row = RECAST_MODELS.find((item) => item.key === "fal-one-step")!;
    expect(`${row.label} ${row.says}`).not.toMatch(/H3|MiniMax|minimax/i);
    expect(row.says).toContain("Say who becomes whom");
    for (const item of RECAST_MODELS) {
      expect(`${item.label} ${item.says}`).not.toMatch(/untested|unproven|not tested|not proven|experimental/i);
      expect(item.says.length).toBeGreaterThan(40);
      expect(item.says.length).toBeLessThanOrEqual(130);
    }
  });

  it("reads its limits from its schema and its price from its page", async () => {
    const model = await createFakeProvider({ kind: "fal" }).getModel(ID);
    expect(model.caps.sourceClip).toMatchObject({ min: 5, max: 30 });
    expect(model.caps.resolutions.map((value) => value.toLowerCase())).toEqual(["768p", "1080p"]);
    expect(falListedRates(ID)).toEqual({ usd_per_second_768p: "0.085", usd_per_second_1080p: "0.17", min_billed_seconds: "5", usd_per_input_second: "0.1485" });
  });

  it("sends the clip, one photo for each person from left to right, and plain words", async () => {
    const model = await createFakeProvider({ kind: "fal" }).getModel(ID);
    const slots = [
      { url: "https://x/bo.png", role: "identity" as const, strength: 1, character: "Bo, 70% from the left", characterSource: "person:P2" },
      { url: "https://x/bo-side.png", role: "identity" as const, strength: 1, character: "Bo, 70% from the left", characterSource: "person:P2" },
      { url: "https://x/ada.png", role: "identity" as const, strength: 1, character: "Ada, 30% from the left", characterSource: "person:P1" },
      { url: "https://x/style.png", role: "style" as const, strength: 1 },
    ];
    const input = buildRecastVideoInput(model.schema, { direct: true, prompt: "Replace the two men in white.", modelId: ID, resolution: "768p", durationSec: 9.8, guideUrl: "https://x/clip.mp4", audioUrl: "https://x/voice.wav", slots, motionGuide: "advanced", thisSlice: "Shot 1 of 2 (0.0 to 4.4 s): Ada is 30% from the left; Bo is 70% from the left." }) as Record<string, unknown>;
    expect(input.video_url).toBe("https://x/clip.mp4");
    expect(input.reference_image_urls).toEqual(["https://x/ada.png", "https://x/bo.png"]);
    expect(input.resolution).toBe("768P");
    expect(input.prompt).toBe("Replace the two men in white.\nPhoto 1 is Ada; Photo 2 is Bo.\nWho is where: Shot 1 of 2 (0.0 to 4.4 s): Ada is 30% from the left; Bo is 70% from the left.\nReplace only these people; everyone else stays exactly as in the clip.");
    expect(JSON.stringify(input)).not.toMatch(/voice\.wav|depth|guide/);
    expect(() => buildRecastVideoInput(model.schema, { direct: true, prompt: "x", modelId: ID, resolution: "768p", durationSec: 6, guideUrl: "https://x/clip.mp4", slots: [] })).toThrow(/photo for each person/);
  });
});
