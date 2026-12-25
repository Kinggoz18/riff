import { describe, expect, it } from "vitest";
import { assertVideoPayload, buildVideoInput } from "../jobs/video.js";
import { playbookFor, resolveProfile } from "../harness/profiles/index.js";
import { listedRateFromRaw } from "../usage/estimate.js";
import type { ImageSlot } from "../references/expand.js";
import { referenceHandles } from "./face.js";
import { createFakeProvider } from "./fake/adapter.js";
import { FAL_SCHEMA_SNAPSHOT } from "./fal/snapshot.js";
import { inputProblems } from "./input-check.js";
import { falListedRates } from "./listed-prices.js";
import { taskEndpoint, taskSiblings } from "./models.js";
import { outputCapabilities, outputIssue } from "./output-settings.js";
import { providerPresets } from "./presets.js";
import { shortModelName } from "./real-faces.js";
import { rosterAllows, parseModelRoster } from "./roster.js";
import { capabilitiesFromSchema } from "./schema.js";
import { endpointForInputs, resolveVideoModel, videoReferenceRoom, type VideoNeed } from "./video-route.js";

const IMG = "https://files.example/a.png";
const person = (n: number, character = `Person ${n}`): ImageSlot => ({ url: `https://files.example/p${n}.png`, role: "identity", strength: 1, character, characterSource: `lib_${n}` });
/** Every model split three ways: its name, the pictures it takes, the longest clip, its sizes, and a second at 720p (or its smallest). */
const SPLIT = {
  "kling/v4.5-preview": { name: "Kling 4.5", pictures: 9, longest: 45, sizes: ["480p", "1080p"], usd: ["480p", 66_000] },
  "alibaba/happy-wan": { name: "HappyWan", pictures: 50, longest: 45, sizes: ["480p", "720p", "1080p"], usd: ["720p", 100_000] },
  "pixverse/v7": { name: "PixVerse V7", pictures: 30, longest: 60, sizes: ["480p", "720p", "1080p", "2k"], usd: ["720p", 71_040] },
  "bytedance/seedance-2.6": { name: "Seedance 2.6", pictures: 30, longest: 30, sizes: ["720p", "1080p", "4k"], usd: ["720p", 505_400] },
  "bytedance/seedance-2.6/flash": { name: "Seedance 2.6 Flash", pictures: 10, longest: 30, sizes: ["720p", "1080p"], usd: ["720p", 203_000] },
} as const;
const models = Object.entries(SPLIT);
const schemaOf = (id: string) => FAL_SCHEMA_SNAPSHOT[id]!;
const payload = (model: string, over: Record<string, unknown> = {}) => assertVideoPayload({ prompt: "Maya runs.", model, durationSec: 6, resolution: "720p", aspectRatio: "9:16", generateAudio: true, shotId: "sht_1", ...over });
const route = async (id: string, visual: Partial<VideoNeed["visual"]>) => {
  const client = createFakeProvider({ kind: "fal" });
  return resolveVideoModel({ client, pick: { provider: "fal", id, version: null }, model: await client.getModel(id), need: { quality: "draft", durationSec: 6, visual: { identity: [], drawnCast: true, ...visual } } });
};

describe.each(models)("%s, one model over three endpoints", (base, want) => {
  const text = `${base}/text-to-video`, image = `${base}/image-to-video`, reference = `${base}/reference-to-video`;
  it("is one entry in the list, and each clip goes to the endpoint that takes what it sends", async () => {
    expect(providerPresets().filter((row) => [text, reference].includes(row.id))).toEqual([]);
    expect(providerPresets().some((row) => row.id === image && row.provider === "fal" && row.name === want.name)).toBe(true);
    for (const from of [text, image, reference]) {
      expect(await route(from, {}), from).toMatchObject({ pick: { id: text }, reason: null });
      expect(await route(from, { startUrl: IMG }), from).toMatchObject({ pick: { id: image }, reason: null });
      expect(await route(from, { identity: [person(1), person(2)] }), from).toMatchObject({ pick: { id: reference }, reason: null });
      // A planned shot whose first picture shows its cast is sent that picture alone.
      expect(await route(from, { identity: [person(1)], startUrl: IMG, framesShowCast: true }), from).toMatchObject({ pick: { id: image }, reason: null });
    }
  });
  it("says why a start picture and someone it does not show move the clip", async () => {
    const out = await route(image, { identity: [person(1)], startUrl: IMG });
    expect(taskSiblings(image)).not.toContain(out.pick.id);
    expect(out.reason).toBe(`${want.name} takes a start picture or reference pictures, not both`);
  });
  it("takes its limits from its schema", () => {
    for (const id of [text, image, reference]) {
      const caps = capabilitiesFromSchema(schemaOf(id), id);
      expect(caps.output.max ?? Math.max(...caps.output.durations), id).toBe(want.longest);
      expect(caps.output.resolutions, id).toEqual(want.sizes);
      expect(caps.nativeAudio || caps.alwaysAudio, id).toBe(true);
      const room = videoReferenceRoom({ id, schema: schemaOf(id), caps } as never, false);
      if (id !== text) expect(room, id).toBe(id === reference ? want.pictures : 0);
      expect(listedRateFromRaw(id, falListedRates(id), want.usd[0]), id).toMatchObject({ unit: "second", microUsd: want.usd[1] });
      expect(shortModelName(id)).toBe(want.name);
    }
    const book = playbookFor(image);
    expect(resolveProfile(image).sources?.length).toBeGreaterThan(0);
    expect(playbookFor(reference)).toEqual(book);
    expect(book.clipShotsMax).toBeGreaterThan(1);
  });
  it("is sent only what each endpoint lists, with every person called by the name their picture has", () => {
    const resolution = want.sizes[0];
    const words = buildVideoInput(schemaOf(text), payload(text, { resolution }), {}), started = buildVideoInput(schemaOf(image), payload(image, { resolution }), { start: IMG });
    const slots = [person(1, "Maya"), person(2, "Theo")];
    const cast = buildVideoInput(schemaOf(reference), payload(reference, { resolution }), { slots }) as Record<string, unknown>;
    for (const [id, input] of [[text, words], [image, started], [reference, cast]] as const) expect(inputProblems(input as Record<string, unknown>, schemaOf(id)), id).toEqual([]);
    expect(JSON.stringify(started)).toContain(IMG);
    for (const slot of slots) expect(JSON.stringify(cast)).toContain(slot.url);
    for (const handle of referenceHandles(schemaOf(reference), slots, "", undefined, reference).values()) expect(String(cast.prompt)).toContain(handle);
  });
  it("starts from a picture of any shape, and is listed for a service by any of the three", () => {
    const caps = outputCapabilities(schemaOf(image), { provider: "fal", id: image, version: null }, "video");
    if (caps.status === "ready" && caps.aspect.kind === "model") expect(outputIssue(caps, { aspectRatio: "9:16", resolution: want.sizes[0], durationSec: 6 }, false, true)).toBeNull();
    const listed = parseModelRoster({ roles: { videoPreview: [`fal:${image}`] } });
    for (const id of [text, image, reference]) expect(rosterAllows(listed, "videoPreview", `fal:${id}`), id).toBe(true);
    expect(rosterAllows(listed, "videoPreview", "fal:alibaba/wan-3.0/reference-to-video")).toBe(false);
  });
});

describe("what sets one of them apart", () => {
  it("PixVerse is sent each picture with a name, and called to make sound", () => {
    const id = "pixverse/v7/reference-to-video";
    expect(buildVideoInput(schemaOf(id), payload(id), { slots: [person(1), person(2)] })).toMatchObject({ generate_audio_switch: true, image_references: [{ image_url: person(1).url, ref_name: "image1" }, { image_url: person(2).url, ref_name: "image2" }] });
    expect([...referenceHandles(schemaOf(id), [person(1, "Maya"), person(2, "Theo")]).values()]).toEqual(["@image1", "@image2"]);
  });
  it("Seedance 2.6 and its faster version are two models", () => {
    expect(taskSiblings("bytedance/seedance-2.6/image-to-video")).toEqual(["bytedance/seedance-2.6/text-to-video", "bytedance/seedance-2.6/reference-to-video"]);
    expect(resolveProfile("bytedance/seedance-2.6/flash/image-to-video").id).toBe("seedance-2.6");
  });
  it("a model with one endpoint for all of it is left alone", () => {
    for (const id of ["alibaba/wan-3.0/reference-to-video", "bytedance/seedance-2.0/reference-to-video", "kling/v4/reference-to-video", "kwaivgi/kling-v4.5-preview"]) {
      expect(taskEndpoint(id, "image-to-video"), id).toBeNull();
      expect(taskSiblings(id), id).toEqual([]);
      expect(endpointForInputs(id, { startUrl: IMG }), id).toBeNull();
    }
  });
});

describe("the clips each takes as a reference", () => {
  const clip = (id: string) => capabilitiesFromSchema(schemaOf(id), id).sourceClip;
  it("are read from its own words, and a longer one that only an extension takes is not among them", () => {
    for (const id of ["bytedance/seedance-2.6/reference-to-video", "bytedance/seedance-2.6/flash/reference-to-video"]) expect(clip(id), id).toMatchObject({ min: 1.8, totalMax: 30.2, sizeMb: 200, pxRange: [300, 6000], minFps: 24 });
    expect(clip("alibaba/happy-wan/reference-to-video")).toMatchObject({ min: 2, totalMax: 45, sizeMb: 100, minFps: 24, count: 10 });
    expect(clip("kling/v4/reference-to-video")).toMatchObject({ min: 3, totalMax: 30, sizeMb: 300, pxRange: [700, 4553], minFps: 23.9 });
    expect(clip("pixverse/v7/reference-to-video").count).toBe(0);
  });
});

describe("Kling 4.0 on Fal", () => {
  const id = "kling/v4/reference-to-video";
  it("takes a first and a last picture together with its cast, in one request its schema takes", async () => {
    const visual = { startUrl: IMG, lastUrl: IMG, identity: [person(1), person(2)] };
    expect(await route(id, visual)).toMatchObject({ pick: { id }, reason: null });
    const input = buildVideoInput(schemaOf(id), payload(id), { start: IMG, last: IMG, slots: visual.identity }) as Record<string, unknown>;
    expect(input).toMatchObject({ start_image_url: IMG, end_image_url: IMG });
    expect(input.elements).toHaveLength(2);
    expect(inputProblems(input, schemaOf(id))).toEqual([]);
    expect(resolveProfile(id).id).toBe("kling-4");
    expect(shortModelName(id)).toBe("Kling 4.0");
    expect(capabilitiesFromSchema(schemaOf(id), id)).toMatchObject({ alwaysAudio: true, promptMax: 26_000 });
    expect(listedRateFromRaw(id, falListedRates(id), "4k").microUsd).toBe(549_000);
  });
});
