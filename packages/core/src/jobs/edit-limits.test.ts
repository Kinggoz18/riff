import { describe, expect, it } from "vitest";
import { FAL_SCHEMA_SNAPSHOT } from "../provider/fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "../provider/replicate/snapshot.js";
import { uniquePresetPins } from "../provider/presets.js";
import { inputProps, statedFieldMax, type OpenApiSchema } from "../provider/schema.js";
import { askedSeconds, assertEditPayload, BRIDGE_SEC, buildEditInput, carriesOn, continueClipFor, EDIT_ROLE, editTextLimit, editTextProblem, type EditOp } from "./edit.js";
import { EDIT_PROMPT_MAX, PROMPT_CEILING, SPEECH_TEXT_MAX } from "./limits.js";

/**
 * An edit's words follow its model, as a planned shot's prompt does (room.test.ts): the field's own limit, else a named
 * fallback, and never a number of Riff's own in between. Words are never cut: over the limit they are refused.
 */
const SNAPSHOTS: Record<string, Record<string, OpenApiSchema>> = { replicate: REPLICATE_SCHEMA_SNAPSHOT, fal: FAL_SCHEMA_SNAPSHOT };
const WORDED: EditOp[] = ["fix", "extend", "bridge", "reframe", "sfx", "speech", "music"];
const schemaWith = (field: string, maxLength?: number): OpenApiSchema => ({ components: { schemas: { Input: { properties: { [field]: { type: "string", ...(maxLength ? { maxLength } : {}) }, video: { type: "string", format: "uri" } } } } } });

describe("an edit's word limit follows its model", () => {
  it.each(WORDED)("%s: the limit grows with the model's own and falls back only when it lists none", (op) => {
    const field = op === "speech" ? "text" : "prompt";
    const limits = [500, 2000, 8000].map((n) => editTextLimit(op, schemaWith(field, n))!);
    expect(limits.every((limit) => limit.from === "model")).toBe(true);
    expect(limits[1]!.max - limits[0]!.max).toBe(1500);
    expect(limits[2]!.max - limits[1]!.max).toBe(6000);
    expect(editTextLimit(op, schemaWith(field))).toEqual({ field, max: op === "speech" ? SPEECH_TEXT_MAX : EDIT_PROMPT_MAX, from: "riff" });
    expect(editTextLimit(op, null)!.from).toBe("riff");
  });

  it("reads a limit a model states only in words", () => {
    const schema: OpenApiSchema = { components: { schemas: { Input: { properties: { text: { type: "string", description: "Text to narrate (max 10,000 characters)." } } } } } };
    expect(editTextLimit("speech", schema)).toEqual({ field: "text", max: 10_000, from: "model" });
  });

  it("an edit that takes no words has no limit", () => {
    expect(editTextLimit("lipsync", schemaWith("prompt", 100))).toBeNull();
    expect(editTextLimit("upscale", schemaWith("prompt", 100))).toBeNull();
  });
});

describe("every pinned edit model, on both providers", () => {
  const rows = uniquePresetPins().flatMap((pin) => {
    const schema = SNAPSHOTS[pin.provider]?.[pin.id];
    if (!schema) return [];
    // Extend and Bridge run on an edit model that can add to a clip, else on one clips are made on.
    const does = (op: EditOp) => (op === "extend" || op === "bridge" ? ["videoEdit", "videoPreview", "videoFinal"].includes(pin.role) && carriesOn(schema, op) : EDIT_ROLE[op] === pin.role);
    return WORDED.filter(does).map((op) => [`${pin.provider} ${op} ${pin.id}`, op, schema] as const);
  });

  it("covers the clip edit, sound effects and voice models of both providers", () => {
    for (const op of ["fix", "extend", "bridge", "sfx", "speech"] as const) for (const provider of ["replicate", "fal"]) expect(rows.some(([name, rowOp]) => rowOp === op && name.startsWith(provider)), `${provider} ${op}`).toBe(true);
  });

  it.each(rows)("%s: words at the limit reach the model whole, inside its field", (_name, op, schema) => {
    const limit = editTextLimit(op, schema)!;
    const words = "a".repeat(limit.max);
    const payload = assertEditPayload({ op, assetId: "ast_clip", secondAssetId: "ast_end", durationSec: 6, consent: true, seconds: 4, aspectRatio: "16:9", region: { x: 0.25, y: 0.3, w: 0.333, h: 0.333 }, [limit.field]: words });
    expect(payload[limit.field]).toBe(words);
    expect(editTextProblem(payload, limit)).toBeNull();
    const input = buildEditInput(schema, payload, op === "speech" || op === "music" ? {} : { video: "https://files.example/clip.mp4", first: "https://files.example/first.png", ...(op === "bridge" ? { last: "https://files.example/last.png" } : {}) }) as Record<string, unknown>;
    // What is added starts from the clip's last frame, and a bridge arrives on the next clip's first one.
    if (op === "extend" || op === "bridge") expect(Object.values(input)).toEqual(expect.arrayContaining(["https://files.example/first.png", ...(op === "bridge" ? ["https://files.example/last.png"] : [])]));
    if (op === "bridge" && inputProps(schema).duration) expect(Number.parseFloat(String(input.duration)), "a bridge has a length of its own").toBe(askedSeconds(schema, BRIDGE_SEC));
    const sent = Object.entries(input).find(([, value]) => typeof value === "string" && value.includes(words));
    expect(sent, "the words are sent whole").toBeDefined();
    const fieldMax = statedFieldMax(inputProps(schema)[sent![0]]);
    if (fieldMax !== null) expect((sent![1] as string).length).toBeLessThanOrEqual(fieldMax);
    else expect(limit.from).toBe("riff");
    // One more character is refused, never cut.
    const over = assertEditPayload({ ...payload, [limit.field]: `${words}a` });
    expect(over[limit.field]).toHaveLength(limit.max + 1);
    expect(editTextProblem(over, limit)).toBe(`takes up to ${limit.max.toLocaleString("en")} characters of words here; these have ${(limit.max + 1).toLocaleString("en")}`);
  });

  it("a model that only changes the clip it is given is never asked to add to it", () => {
    const luma = FAL_SCHEMA_SNAPSHOT["luma/agent/ray/v3.2/video-to-video"]!;
    expect(continueClipFor(luma)).toBe("cannot");
    const payload = (op: EditOp) => assertEditPayload({ op, assetId: "ast_clip", secondAssetId: "ast_end", durationSec: 6, seconds: 4 });
    for (const op of ["extend", "bridge"] as const) expect(() => buildEditInput(luma, payload(op), { video: "https://files.example/clip.mp4", first: "https://files.example/first.png" })).toThrow(/cannot carry one on/);
    // It still does the edits it is for.
    expect(buildEditInput(luma, assertEditPayload({ op: "reframe", assetId: "ast_clip", aspectRatio: "16:9", durationSec: 5 }), { video: "https://files.example/clip.mp4" })).toMatchObject({ video_url: "https://files.example/clip.mp4" });
  });

  it("the voice models' own limits: MiniMax states 10,000; ElevenLabs lists none", () => {
    expect(editTextLimit("speech", REPLICATE_SCHEMA_SNAPSHOT["minimax/speech-02-turbo"])).toEqual({ field: "text", max: 10_000, from: "model" });
    expect(editTextLimit("speech", FAL_SCHEMA_SNAPSHOT["fal-ai/elevenlabs/tts/turbo-v2.5"])).toEqual({ field: "text", max: SPEECH_TEXT_MAX, from: "riff" });
    expect(editTextLimit("sfx", FAL_SCHEMA_SNAPSHOT["mirelo-ai/sfx2.0/video-to-audio"])).toEqual({ field: "prompt", max: 2000, from: "model" });
  });
});

describe("typed words are never cut", () => {
  it("keeps every character of long words, and refuses only what could never be stored", () => {
    for (const length of [1501, 4001, 12_000]) {
      const payload = assertEditPayload({ op: "speech", text: "w".repeat(length), consent: true });
      expect(payload.text).toHaveLength(length);
      expect(assertEditPayload({ op: "sfx", assetId: "ast_clip", prompt: "p".repeat(length) }).prompt).toHaveLength(length);
    }
    expect(() => assertEditPayload({ op: "speech", text: "w".repeat(PROMPT_CEILING + 1), consent: true })).toThrow(/too long/);
  });
});
