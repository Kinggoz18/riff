import { noRoomHint, noRoomLine, referenceRoomLine } from "./reference-room.js";
import { describe, expect, it } from "vitest";
import { buildVideoInput, assertVideoPayload } from "../jobs/video.js";
import { playbookFor, resolveProfile } from "../harness/profiles/index.js";
import { plannerSystem } from "../planner/parse.js";
import { shotPromptRoom } from "../planner/room.js";
import { ONLINE } from "../deployment.js";
import { imageReferenceLabel, referenceHandles, referenceLegend } from "./face.js";
import { createFakeProvider } from "./fake/adapter.js";
import { falListedRates, replicateListedRates } from "./listed-prices.js";
import { listedRateFromRaw } from "../usage/estimate.js";
import { jobModel, modelName } from "./model-label.js";
import { taskTwin, type CatalogModel } from "./models.js";
import { outputCapabilities, outputIssue } from "./output-settings.js";
import { picksForTier, providerPresets } from "./presets.js";
import { shortModelName } from "./real-faces.js";
import { assertInputFits, capabilitiesFromSchema, otherCharactersMax, inputProps, picturesBeforeReferences, statedPromptMax } from "./schema.js";
import { FAL_SCHEMA_SNAPSHOT } from "./fal/snapshot.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./replicate/snapshot.js";
import { endpointForInputs, resolveVideoModel, sendsFramesAlone, videoModelProblem, videoReferenceRoom, type VideoNeed } from "./video-route.js";

const REPLICATE = "kwaivgi/kling-v4.5-preview";
const FAL_IMAGE = "kling/v4.5-preview/image-to-video";
const FAL_TEXT = "kling/v4.5-preview/text-to-video";
const schemaOf = (id: string) => REPLICATE_SCHEMA_SNAPSHOT[id] ?? FAL_SCHEMA_SNAPSHOT[id];
const modelOf = (id: string): CatalogModel => ({ id, name: id, description: "", versionId: null, schema: schemaOf(id)!, caps: capabilitiesFromSchema(schemaOf(id), id), rates: {}, provider: id === REPLICATE ? "replicate" : "fal" }) as CatalogModel;
const person = (n: number) => ({ url: `https://x/person-${n}.png`, role: "identity" as const, strength: 1, character: `Person ${n}` });
const need = (visual: Partial<VideoNeed["visual"]>, durationSec = 6): VideoNeed => ({ quality: "draft", durationSec, visual: { identity: [], ...visual } });

describe("Kling 4.5: every limit is read from its recorded schema", () => {
  it.each([REPLICATE, FAL_IMAGE, FAL_TEXT])("%s: length, sizes, prompt, pictures and sound", (id) => {
    const caps = capabilitiesFromSchema(schemaOf(id), id);
    expect([caps.output.min, caps.output.max]).toEqual([3, 45]);
    expect(caps.output.resolutions).toEqual(["480p", "1080p"]);
    expect(caps.promptMax).toBe(52_000);
    expect(caps.videoOut).toBe(true);
    expect(caps.videoIn).toBe(false);
    // It lists no switch for sound and no negative field, and always makes sound.
    expect(caps.nativeAudio).toBe(false);
    expect(caps.alwaysAudio).toBe(true);
    expect(caps.negativeField).toBe(false);
    // A first and a last frame are not places for pictures of a cast.
    expect(videoReferenceRoom(modelOf(id), false)).toBe(0);
  });

  it("the planner, the fit and the send get the model's own room, with no ceiling", () => {
    expect(shotPromptRoom(52_000, REPLICATE)).toBeGreaterThan(shotPromptRoom(26_000, REPLICATE));
    expect(shotPromptRoom(52_000, REPLICATE)).toBeGreaterThan(50_000);
    expect(plannerSystem(["static"], { limits: { min: 3, max: 45, promptMax: 52_000, modelId: REPLICATE } })).toContain("follows long, detailed prompts");
  });

  it("its playbook says several shots go in one clip, and that it speaks", () => {
    expect(resolveProfile(REPLICATE).id).toBe("kling-4.5");
    expect(resolveProfile(FAL_IMAGE).id).toBe("kling-4.5");
    expect(playbookFor(REPLICATE)).toMatchObject({ clipShotsMax: 10, clipSecondsMax: 45, bigMoves: true, speech: "native" });
    // The models before it keep their own.
    for (const [id, own] of [["kwaivgi/kling-v4.0", "kling-4"], ["kwaivgi/kling-v4-flash", "kling-4-flash"], ["kwaivgi/kling-v3-omni-video", "kling-3"], ["kwaivgi/kling-v2.5-turbo-pro", "kling"]] as const) expect(resolveProfile(id).id, id).toBe(own);
  });

  it("is priced by the size asked for, from each provider's page", () => {
    const at = (id: string, rates: Record<string, string>, size?: string) => listedRateFromRaw(id, rates, size)?.microUsd;
    expect(at(REPLICATE, replicateListedRates(REPLICATE), "480p")).toBe(49_000);
    expect(at(REPLICATE, replicateListedRates(REPLICATE), "1080p")).toBe(197_000);
    // With no size named, the dearer one, so an estimate never under-reports.
    expect(at(REPLICATE, replicateListedRates(REPLICATE))).toBe(197_000);
    for (const id of [FAL_IMAGE, FAL_TEXT]) {
      expect(at(id, falListedRates(id), "480p")).toBe(66_000);
      expect(at(id, falListedRates(id), "1080p")).toBe(246_000);
    }
  });

  it("is an extra pin on both providers and the default of nothing", () => {
    for (const role of ["videoPreview", "videoFinal"] as const) for (const [provider, id] of [["replicate", REPLICATE], ["fal", FAL_IMAGE]] as const) {
      const pin = providerPresets().find((row) => row.role === role && row.provider === provider && row.id === id);
      expect(pin, `${provider} ${role}`).toMatchObject({ tier: "high", name: "Kling 4.5" });
      expect(pin!.default).not.toBe(true);
    }
    for (const tier of ["low", "medium", "high"] as const) for (const provider of [undefined, "fal", "replicate"]) expect(JSON.stringify(picksForTier(tier, provider))).not.toMatch(/4\.5-preview/);
  });
});

describe("a prompt limit said in words", () => {
  const field = (description: string) => ({ components: { schemas: { Input: { properties: { prompt: { type: "string", description } } } } } });
  it("is read with the language it counts, for every model that says it so", () => {
    expect(statedPromptMax(schemaOf("kwaivgi/kling-v4.0"))).toBe(26_000);
    expect(statedPromptMax(schemaOf("kwaivgi/kling-v4-flash"))).toBe(26_000);
    expect(statedPromptMax(schemaOf("kwaivgi/kling-v3-omni-video"))).toBe(2500);
    expect(statedPromptMax(field("Up to 900 characters."))).toBe(900);
    expect(statedPromptMax(field("Describe the scene."))).toBeNull();
  });
  it("holds other scripts to the lower number the model gives for them", () => {
    for (const id of [REPLICATE, FAL_TEXT]) {
      expect(otherCharactersMax(inputProps(schemaOf(id)).prompt)).toBe(22_000);
      expect(() => assertInputFits(schemaOf(id), { prompt: "a".repeat(52_000) })).not.toThrow();
      expect(() => assertInputFits(schemaOf(id), { prompt: "猫".repeat(22_000) })).not.toThrow();
      expect(() => assertInputFits(schemaOf(id), { prompt: "猫".repeat(22_001) })).toThrow(/52,000 characters in English, or 22,000 in other scripts/);
      // Half of each allowance, and then a little more, as the model's own sum has it.
      expect(() => assertInputFits(schemaOf(id), { prompt: "a".repeat(26_000) + "猫".repeat(11_000) })).not.toThrow();
      expect(() => assertInputFits(schemaOf(id), { prompt: "a".repeat(26_000) + "猫".repeat(11_001) })).toThrow();
      // Accents, curly quotes and dashes are ordinary in English text.
      expect(() => assertInputFits(schemaOf(id), { prompt: "“Café” — ".repeat(5_000) })).not.toThrow();
    }
    // A model that states one number counts every character alike.
    expect(otherCharactersMax(inputProps(schemaOf("kwaivgi/kling-v3-omni-video")).prompt)).toBeNull();
  });
});

describe("one model split over two endpoints is one choice", () => {
  const route = async (id: string, visual: Partial<VideoNeed["visual"]>, durationSec = 6) => {
    const client = createFakeProvider({ kind: "fal" });
    return resolveVideoModel({ client, pick: { provider: "fal", id, version: null }, model: await client.getModel(id), need: need(visual, durationSec) });
  };
  it("words alone go to the text endpoint and a start picture to the image one, with nothing said to have moved", async () => {
    expect(await route(FAL_IMAGE, {})).toMatchObject({ pick: { id: FAL_TEXT }, note: null, reason: null });
    expect(await route(FAL_IMAGE, { startUrl: "https://x/start.png" })).toMatchObject({ pick: { id: FAL_IMAGE }, note: null, reason: null });
    expect(await route(FAL_TEXT, { startUrl: "https://x/start.png" })).toMatchObject({ pick: { id: FAL_IMAGE }, note: null, reason: null });
    expect(await route(FAL_TEXT, {})).toMatchObject({ pick: { id: FAL_TEXT }, note: null, reason: null });
  });
  it("leaves alone an id that names no task", () => {
    expect(endpointForInputs(REPLICATE, {})).toBeNull();
    expect(taskTwin("fal-ai/kling-video/o3/standard/reference-to-video")).toBeNull();
    expect(taskTwin(FAL_TEXT)).toBe(FAL_IMAGE);
  });
  it("an endpoint that only animates a picture says so when there is none", () => {
    expect(videoModelProblem(modelOf(FAL_IMAGE), need({}))).toBe("needs a start picture");
    expect(videoModelProblem(modelOf(FAL_IMAGE), need({ startUrl: "https://x/a.png" }))).toBeNull();
  });
});

describe("a cast on a model that takes no pictures of people", () => {
  const cast = [person(1), person(2)];
  it("a planned shot whose frames show everyone stays on the model, sent its frames alone", async () => {
    for (const [kind, id] of [["replicate", REPLICATE], ["fal", FAL_IMAGE]] as const) {
      const client = createFakeProvider({ kind });
      const visual = { identity: cast, startUrl: "https://x/start.png", framesShowCast: true };
      const out = await resolveVideoModel({ client, pick: { provider: kind, id, version: null }, model: await client.getModel(id), need: need(visual) });
      expect(out).toMatchObject({ pick: { id }, reason: null });
      expect(sendsFramesAlone(out.model, visual)).toBe(true);
    }
  });
  it("a shot someone comes into with no end picture goes to a model that takes their pictures, and says why", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    const out = await resolveVideoModel({ client, pick: { provider: "replicate", id: REPLICATE, version: null }, model: await client.getModel(REPLICATE), need: need({ identity: cast, startUrl: "https://x/start.png" }) });
    expect(out.pick.id).not.toBe(REPLICATE);
    expect(out.reason).toBe("Kling 4.5 takes no reference pictures");
  });
  it("a refusal says nothing of real faces in a drawn film, and leaves out the model that refused and no other", async () => {
    const client = createFakeProvider({ kind: "replicate" }), seedance = "bytedance/seedance-2.0", start = { startUrl: "https://x/start.png" };
    const route = async (id: string, visual: Partial<VideoNeed["visual"]>, rejectedIds: string[]) => resolveVideoModel({ client, pick: { provider: "replicate", id, version: null }, model: await client.getModel(id), need: need({ ...start, ...visual }), rejectedIds });
    // Seedance takes no real faces. Another model's refusal of a drawn shot is no reason to leave it.
    expect(await route(seedance, { drawnCast: true }, [REPLICATE])).toMatchObject({ pick: { id: seedance }, reason: null });
    expect((await route(seedance, {}, [REPLICATE])).pick.id).not.toBe(seedance);
    const moved = await route(REPLICATE, { drawnCast: true }, [REPLICATE]);
    expect(moved.pick.id).not.toBe(REPLICATE);
    expect(moved.reason).toBe("Kling 4.5 refused this shot");
    expect((await route(REPLICATE, {}, [REPLICATE])).reason).toBe("Kling 4.5 refused these faces");
  });
  it("a model that takes pictures of people keeps getting them beside the start frame", async () => {
    const client = createFakeProvider({ kind: "replicate" });
    const omni = await client.getModel("kwaivgi/kling-v3-omni-video");
    expect(sendsFramesAlone(omni, { startUrl: "https://x/start.png", framesShowCast: true })).toBe(false);
  });
});

describe("pictures are numbered as the model numbers them", () => {
  const slots = [{ ...person(1), character: "Maya" }, { ...person(2), character: "Theo" }];
  it("frames come first where the schema says so, so the first reference beside a start frame is picture two", () => {
    for (const id of ["kwaivgi/kling-v4.0", "kwaivgi/kling-v4-flash"]) {
      const schema = schemaOf(id);
      expect(imageReferenceLabel(schema, 2, "", id)).toBe("@image_2");
      expect(picturesBeforeReferences(schema, {})).toBe(0);
      expect(picturesBeforeReferences(schema, { start: true })).toBe(1);
      const before = picturesBeforeReferences(schema, { start: true });
      expect([...referenceHandles(schema, slots, "", undefined, id, before)]).toEqual([["maya", "@image_2"], ["theo", "@image_3"]]);
      expect(referenceLegend(schema, slots, "", undefined, id, true, false, before)).toMatch(/^@image_2: .* @image_3: /);
    }
    expect(picturesBeforeReferences(schemaOf("kwaivgi/kling-v4.0"), { start: true, end: true })).toBe(2);
    // The flash model lists no end frame, so none is counted.
    expect(picturesBeforeReferences(schemaOf("kwaivgi/kling-v4-flash"), { start: true, end: true })).toBe(1);
  });
  it("a model that says nothing of the order counts its references from one, as before", () => {
    for (const id of ["kwaivgi/kling-v3-omni-video", "bytedance/seedance-2.0", "fal-ai/kling-video/o3/standard/reference-to-video"]) expect(picturesBeforeReferences(schemaOf(id), { start: true, end: true }), id).toBe(0);
  });
});

describe("a clip that starts from a picture takes its shape", () => {
  const caps = (id: string) => outputCapabilities(schemaOf(id), { provider: "replicate", id, version: null }, "video");
  it("so a shape the model does not list is no fault then, and still is for words alone", () => {
    const tall = { aspectRatio: "4:5", resolution: "480p", durationSec: 6 };
    for (const id of [REPLICATE, FAL_IMAGE]) {
      expect(outputIssue(caps(id), tall, false, true), id).toBeNull();
      expect(outputIssue(caps(id), tall)?.field, id).toBe("aspectRatio");
    }
    // A model that lists its shapes and does not say a picture sets them is held to its list either way.
    expect(outputIssue(caps("google/veo-3.1"), { aspectRatio: "1:1", resolution: "720p", durationSec: 8 }, false, true)?.field).toBe("aspectRatio");
  });
});

describe("what is sent", () => {
  const payload = (over: Record<string, unknown> = {}) => assertVideoPayload({ prompt: "A heron lifts off.", model: REPLICATE, durationSec: 5, resolution: "480p", aspectRatio: "16:9", generateAudio: true, shotId: "sht_1", ...over });
  it("holds only fields the model lists: the frames, the length and the size", () => {
    expect(buildVideoInput(schemaOf(REPLICATE), payload(), { start: "https://x/a.png", last: "https://x/b.png" })).toEqual({ prompt: "A heron lifts off.", duration: 5, resolution: "480p", aspect_ratio: "16:9", start_image: "https://x/a.png", end_image: "https://x/b.png" });
    expect(buildVideoInput(schemaOf(FAL_IMAGE), payload({ model: FAL_IMAGE }), { start: "https://x/a.png", last: "https://x/b.png" })).toEqual({ prompt: "A heron lifts off.", duration: 5, resolution: "480p", start_image_url: "https://x/a.png", end_image_url: "https://x/b.png" });
    expect(buildVideoInput(schemaOf(FAL_TEXT), payload({ model: FAL_TEXT }), {})).toEqual({ prompt: "A heron lifts off.", duration: 5, resolution: "480p", aspect_ratio: "16:9" });
  });
});

describe("its name", () => {
  it("is the same on every endpoint, and each other Kling model keeps its own", () => {
    for (const id of [REPLICATE, FAL_IMAGE, FAL_TEXT, `${REPLICATE}:abc`]) expect(shortModelName(id), id).toBe("Kling 4.5");
    expect(shortModelName("kwaivgi/kling-v4.0")).toBe("Kling 4.0");
    expect(shortModelName("kwaivgi/kling-v4-flash")).toBe("Kling 4.0 Flash");
    expect(shortModelName("kwaivgi/kling-v3-omni-video")).toBe("Kling Omni");
    expect(shortModelName("kwaivgi/kling-v3-video")).toBe("Kling 3");
    // Where the service names no provider, the unlisted endpoint reads as the model, never as its id.
    for (const id of [FAL_IMAGE, FAL_TEXT]) { expect(modelName(ONLINE, { provider: "fal", id })).toBe("Kling 4.5"); expect(jobModel(ONLINE, `fal:${id}`)).toBe("Kling 4.5"); }
  });
});

describe("how its room for pictures is said", () => {
  it("a model with none says so, and one or more keep their number", () => {
    expect(referenceRoomLine(0)).toBe("This model takes no references.");
    expect(referenceRoomLine(1)).toBe("This model accepts 1 reference.");
    expect(referenceRoomLine(4)).toBe("This model accepts 4 references.");
    expect(noRoomLine("Maya", 0)).toBe("Maya is named in the shot but this model takes no pictures of people.");
    expect(noRoomLine("Maya", 1)).toBe("Maya is named in the shot but this model takes only 1 picture.");
    expect(noRoomLine("Maya", 3)).toBe("Maya is named in the shot but this model takes only 3 pictures.");
    // From a start frame there is a simpler way out than another model: it already shows them.
    expect(noRoomHint(0, true)).toBe("The start frame already shows who is in the shot. Untick them in Cast & references, or choose a model that takes pictures.");
    expect(noRoomHint(0)).toBe("Choose a model that takes more pictures, or change the cast.");
    expect(noRoomHint(3, true)).toBe("Choose a model that takes more pictures, or change the cast.");
  });
});
