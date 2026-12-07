import { describe, expect, it } from "vitest";
import { assertEditPayload, buildEditInput, continueClip, continueClipFor, EDIT_LABELS, EDIT_OPS, EDIT_REQUEST_SHAPE, editChoices, editIdempotencyKey, editPrompt, editRequestPlan, editUnits, improveOptions, parseEditRegion } from "./edit.js";
import type { OpenApiSchema } from "../provider/schema.js";
import { schemaForRole } from "../provider/fake/schemas.js";

const base = { provider: "replicate", modelId: "x" };

describe("edit payload", () => {
  it("lists nine edits with names", () => {
    expect(EDIT_OPS).toHaveLength(9);
    for (const op of EDIT_OPS) expect(EDIT_LABELS[op].length).toBeGreaterThan(3);
  });
  it("reads a region as fractions and drops one that is too small or out of the frame", () => {
    expect(parseEditRegion({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 })).toEqual({ x: 0.1, y: 0.2, w: 0.3, h: 0.4 });
    expect(parseEditRegion({ x: 0.9, y: 0.9, w: 0.5, h: 0.5 })).toBeNull();
    expect(parseEditRegion({ x: 0, y: 0, w: 0.001, h: 0.5 })).toBeNull();
  });
  it("asks for each edit's own inputs and says why when one is missing", () => {
    expect(() => assertEditPayload({ ...base, op: "speech", text: "Hi" })).toThrow(/Confirm the voice/);
    expect(assertEditPayload({ ...base, op: "speech", text: "Hi", consent: true }).assetId).toBeNull();
    expect(() => assertEditPayload({ ...base, op: "fix", assetId: "a", prompt: "x" })).toThrow(/Mark the area/);
    expect(() => assertEditPayload({ ...base, op: "nope", assetId: "a" })).toThrow(/not offered/);
  });
  it("maps onto the model's own fields and sends only what it lists", () => {
    const fix = assertEditPayload({ ...base, op: "fix", assetId: "a", prompt: "make the sign red", region: { x: 0.1, y: 0.1, w: 0.3, h: 0.3 } });
    const input = buildEditInput(schemaForRole("videoEdit"), fix, { video: "https://f/v.mp4", mask: "https://f/m.png" }) as Record<string, string>;
    expect(input.video).toBe("https://f/v.mp4");
    expect(input.mask).toBe("https://f/m.png");
    expect(input.prompt).toContain("Change only this");
    expect(input.prompt).toContain("make the sign red");
    const speech = assertEditPayload({ ...base, op: "speech", text: "We leave at dawn.", voiceId: "v1", consent: true });
    expect(buildEditInput(schemaForRole("speech"), speech, {})).toEqual({ text: "We leave at dawn.", voice_id: "v1" });
    expect(() => buildEditInput(schemaForRole("speech"), speech, { video: "https://f/v.mp4" })).toThrow(/does not take a clip/);
  });
  it("words extend and reframe plainly", () => {
    expect(editPrompt(assertEditPayload({ ...base, op: "extend", assetId: "a", seconds: 4 }))).toMatch(/4 more seconds/);
    expect(editPrompt(assertEditPayload({ ...base, op: "reframe", assetId: "a", aspectRatio: "9:16" }))).toMatch(/9:16/);
  });
});

describe("edit choices", () => {
  const schema = (props: Record<string, unknown>) => ({ components: { schemas: { Input: { type: "object", properties: props } } } }) as unknown as OpenApiSchema;
  it("offers the lengths a model lists", () => {
    expect(editChoices(schema({ duration: { type: "integer", enum: [10, 5, "8"] } })).seconds).toEqual([5, 8, 10]);
  });
  it("offers each whole second in a listed range", () => {
    expect(editChoices(schema({ duration: { type: "integer", minimum: 2, maximum: 6 } })).seconds).toEqual([2, 3, 4, 5, 6]);
  });
  it("offers the shapes a model lists that the app supports", () => {
    expect(editChoices(schema({ aspect_ratio: { type: "string", enum: ["16:9", "9:16", "2:1"] } })).aspects).toEqual(["16:9", "9:16"]);
  });
  it("leaves the app's choices when the model lists none", () => {
    expect(editChoices(schema({ prompt: { type: "string" } }))).toEqual({ seconds: null, aspects: null });
  });
  it("sends a listed string length as the model lists it", () => {
    const input = buildEditInput(schema({ video: { type: "string" }, duration: { type: "string", enum: ["5", "10"] } }), assertEditPayload({ op: "extend", assetId: "ast_a", seconds: 5, provider: "replicate", modelId: "m" }), { video: "https://x/v.mp4" }) as Record<string, unknown>;
    expect(input.duration).toBe("5");
  });
});

describe("a sound laid on a clip keeps the clip whole", () => {
  const schema = (modes?: string[]) => ({ components: { schemas: { Input: { type: "object", properties: { video_url: { type: "string" }, audio_url: { type: "string" }, ...(modes ? { sync_mode: { type: "string", enum: modes, default: modes[0] } } : {}) } } } } }) as never;
  const lipsync = { op: "lipsync", assetId: "ast_v", secondAssetId: "ast_a", consent: true } as never;

  it("a 6 s shot with a 3.75 s line came back 3.75 s; the model's fill-with-silence mode is chosen instead of its cut", () => {
    const input = buildEditInput(schema(["cut_off", "loop", "bounce", "silence", "remap"]), lipsync, { video: "https://f/v.mp4", audio: "https://f/a.mp3" }) as Record<string, string>;
    expect(input.sync_mode).toBe("silence");
  });

  it("a model that lists no such choice is sent nothing extra", () => {
    expect(Object.keys(buildEditInput(schema(), lipsync, { video: "https://f/v.mp4", audio: "https://f/a.mp3" }) as object).sort()).toEqual(["audio_url", "video_url"]);
    expect((buildEditInput(schema(["cut_off", "loop"]), lipsync, { video: "https://f/v.mp4", audio: "https://f/a.mp3" }) as Record<string, string>).sync_mode).toBeUndefined();
  });
});

describe("improve options follow the model's schema", () => {
  const schema = (props: Record<string, unknown>) => ({ components: { schemas: { Input: { properties: props } } } }) as unknown as OpenApiSchema;
  it("a mask field means a real mask; none means the area goes as words", () => {
    expect(improveOptions({ schema: schema({ prompt: { type: "string" }, video_url: { type: "string" }, mask_url: { type: "string" } }) }).mask).toBe(true);
    expect(improveOptions({ schema: schema({ prompt: { type: "string" }, video_url: { type: "string" } }) }).mask).toBe(false);
  });
  it("carries the words and clip length the model lists, and nulls when it lists none", () => {
    expect(improveOptions({ schema: null, caps: { promptMax: 500, sourceClip: { min: 1, max: 10 } } })).toEqual({ mask: false, promptMax: 500, clipMinSec: 1, clipMaxSec: 10 });
    expect(improveOptions(null)).toEqual({ mask: false, promptMax: null, clipMinSec: null, clipMaxSec: null });
  });
});

describe("a list field takes the file as a list of one", () => {
  const schema = { components: { schemas: { Input: { properties: { prompt: { type: "string" }, video_urls: { type: "array", items: { type: "string" } }, audio_urls: { type: "array", items: { type: "string" } } } } } } } as unknown as OpenApiSchema;
  it("sends the clip and the sound as lists where the model lists lists", () => {
    const payload = assertEditPayload({ ...base, op: "fix", assetId: "a", prompt: "smooth it", region: { x: 0, y: 0, w: 1, h: 1 }, durationSec: 4 });
    expect(buildEditInput(schema, payload, { video: "https://x/v.mp4" })).toMatchObject({ video_urls: ["https://x/v.mp4"] });
    expect(buildEditInput(schema, assertEditPayload({ ...base, op: "lipsync", assetId: "a", secondAssetId: "b", consent: true, durationSec: 4 }), { video: "https://x/v.mp4", audio: "https://x/a.mp3" })).toMatchObject({ video_urls: ["https://x/v.mp4"], audio_urls: ["https://x/a.mp3"] });
  });
});

describe("Extend and Bridge carry a clip on from its last frame", () => {
  const uri = { type: "string", format: "uri" };
  // Kling 3 Omni's own listed fields: a clip goes in only as a reference, and a start and end frame are listed.
  const klingOmni = { components: { schemas: { Input: { type: "object", required: ["prompt"], properties: {
    mode: { type: "string", enum: ["standard", "pro", "4k"], default: "pro" },
    prompt: { type: "string" },
    duration: { type: "integer", minimum: 3, maximum: 15, default: 5 },
    end_image: uri,
    start_image: uri,
    aspect_ratio: { type: "string", enum: ["16:9", "9:16", "1:1"] },
    generate_audio: { type: "boolean" },
    reference_video: { ...uri, description: "Reference video (.mp4/.mov). Duration 3-10s, resolution 720-2160px per side, max 200MB." },
    reference_images: { type: "array", items: uri },
    keep_original_sound: { type: "boolean" },
    video_reference_type: { type: "string", enum: ["feature", "base"], default: "feature", description: "How to use reference video: 'feature' for style/camera reference, 'base' for video editing." },
  } } } } } as unknown as OpenApiSchema;
  const extend = assertEditPayload({ op: "extend", assetId: "ast_a", seconds: 5, prompt: "She lands on the whale's back.", provider: "replicate", modelId: "kwaivgi/kling-v3-omni-video", durationSec: 5 });
  const bridge = assertEditPayload({ op: "bridge", assetId: "ast_a", secondAssetId: "ast_b", provider: "replicate", modelId: "kwaivgi/kling-v3-omni-video", durationSec: 5 });

  it("a live Extend on Kling 3 Omni sent the clip as a reference and got the clip back; it now starts from the last frame alone", () => {
    const input = buildEditInput(klingOmni, extend, { video: "https://x/v.mp4", first: "https://x/last.png" }) as Record<string, unknown>;
    expect(input.reference_video).toBeUndefined();
    expect(input.video_reference_type).toBeUndefined();
    expect(input.start_image).toBe("https://x/last.png");
    expect(input.duration).toBe(5);
    expect(input.prompt).toMatch(/She lands on the whale's back/);
  });

  it("a Bridge on the same model goes from one frame to the other without either clip", () => {
    const input = buildEditInput(klingOmni, bridge, { video: "https://x/a.mp4", first: "https://x/a-last.png", last: "https://x/b-first.png" }) as Record<string, unknown>;
    expect(input.reference_video).toBeUndefined();
    expect(input).toMatchObject({ start_image: "https://x/a-last.png", end_image: "https://x/b-first.png" });
  });

  it("a model that takes a clip only as a reference and lists no start frame is refused before anything is paid", () => {
    const props = { prompt: { type: "string" }, reference_video: { type: "string", format: "uri" } };
    const referenceOnly = { components: { schemas: { Input: { type: "object", properties: props } } } } as unknown as OpenApiSchema;
    expect(() => buildEditInput(referenceOnly, extend, { video: "https://x/v.mp4", first: "https://x/last.png" })).toThrow(/cannot carry one on/);
  });

  it("a clip edit model with a plain clip field still gets the clip, with the last frame where it lists one", () => {
    const input = buildEditInput(schemaForRole("videoEdit"), extend, { video: "https://x/v.mp4", first: "https://x/last.png" }) as Record<string, unknown>;
    expect(input.video).toBe("https://x/v.mp4");
    expect(input.first_frame).toBe("https://x/last.png");
  });

  it("reads the clip field from the schema, never the model's name", () => {
    const schema = (props: Record<string, unknown>, required: string[] = []) => ({ components: { schemas: { Input: { type: "object", required, properties: props } } } }) as unknown as OpenApiSchema;
    const reference = { type: "string", description: "A reference clip for style." };
    expect(continueClip(schema({ reference_video: reference }), "reference_video", "start_image")).toBe("frame-only");
    expect(continueClip(schema({ reference_video: reference }), "reference_video", null)).toBe("cannot");
    expect(continueClip(schema({ reference_video: reference }, ["reference_video"]), "reference_video", "start_image")).toBe("send");
    expect(continueClip(schema({ reference_video: { type: "string", description: "The clip to extend." } }), "reference_video", "start_image")).toBe("send");
    expect(continueClip(schema({ video: { type: "string" } }), "video", "first_frame")).toBe("send");
    expect(continueClip(schema({}), null, "first_frame")).toBe("frame-only");
  });

  it("says before queueing what the step will send: the last frame alone to Kling 3 Omni, the clip to a clip edit model", () => {
    expect(continueClipFor(klingOmni)).toBe("frame-only");
    expect(continueClipFor(schemaForRole("videoEdit"))).toBe("send");
  });

  it("keys a finished edit on the request sent: the same one is reused, one built another way is new", () => {
    // Any stable hash will do: the key only has to differ when what it covers differs.
    const fresh = () => { let text = ""; return { update: (c: Uint8Array) => { text += new TextDecoder().decode(c); }, digestHex: () => [...text].reduce((n, ch) => (Math.imul(n, 31) + ch.charCodeAt(0)) >>> 0, 7).toString(16).padStart(32, "0") }; };
    const omni = editRequestPlan("extend", klingOmni);
    const clipModel = editRequestPlan("extend", schemaForRole("videoEdit"));
    expect(omni).toBe(`v${EDIT_REQUEST_SHAPE}:frame-only`);
    expect(clipModel).toBe(`v${EDIT_REQUEST_SHAPE}:send`);
    expect(editRequestPlan("extend", klingOmni, false)).toBe(`v${EDIT_REQUEST_SHAPE}:unread`);
    expect(editRequestPlan("reframe", klingOmni)).toBe(`v${EDIT_REQUEST_SHAPE}:send`);
    const key = editIdempotencyKey(extend, fresh(), "", omni);
    expect(editIdempotencyKey({ ...extend, name: "Renamed" }, fresh(), "", omni)).toBe(key);
    expect(editIdempotencyKey(extend, fresh(), "", clipModel)).not.toBe(key);
    // An edit keyed before the request's plan was part of the key, as the first Extend on Kling 3 Omni was, is not handed back.
    expect(editIdempotencyKey(extend, fresh())).not.toBe(key);
  });

  it("pays for the seconds Extend adds, not the length of the clip it carries on", () => {
    expect(editUnits({ op: "extend", seconds: 3, durationSec: 10 })).toBe(3);
    expect(editUnits({ op: "fix", seconds: null, durationSec: 10 })).toBe(10);
    expect(editUnits({ op: "speech", seconds: null, durationSec: 10 })).toBe(1);
  });
});
