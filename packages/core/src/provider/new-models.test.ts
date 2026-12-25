import { describe, expect, it } from "vitest";
import type { OpenApiSchema } from "./schema.js";
import { groupedModels, newOnList } from "./new-models-list.js";
import { kindOfCategory, priceInWords, readModelList, readNewModel, takesOf } from "./new-models.js";

const sitemap = (...ids: string[]) => ids.map((id) => `<url><loc>https://fal.ai/models/${id}</loc></url>`).join("");
const clip = (props: Record<string, unknown>): OpenApiSchema => ({
  openapi: "3.0.4",
  components: { schemas: {
    Input: { type: "object", properties: { prompt: { type: "string" }, ...props } },
    Output: { type: "object", properties: { video: { $ref: "#/components/schemas/File" } } },
    File: { type: "object", properties: { url: { type: "string" } } },
  } },
  paths: { "/acme/two/image-to-video": { post: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Input" } } } } } } },
}) as unknown as OpenApiSchema;
const props = { duration: { type: "string", enum: ["3", "5", "12"] }, resolution: { type: "string", enum: ["720p", "1080p", "2k"] }, start_image_url: { type: "string" }, end_image_url: { type: "string" }, image_urls: { type: "array", items: { type: "string" }, description: "Reference images, up to 9 images." } };

describe("the models a provider has added", () => {
  const known = new Set(["acme/one/text-to-video"]);
  it("groups a model's endpoints, and leaves out what is known, pinned, or work Riff does not do", () => {
    const found = newOnList("fal", sitemap("acme/one/text-to-video", "acme/two/text-to-video", "acme/two/image-to-video", "acme/pinned", "acme/shape-3d"), known, new Set(["acme/pinned"]));
    expect(found?.fresh).toEqual([{ model: "acme/two", endpoints: ["acme/two/image-to-video", "acme/two/text-to-video"] }]);
    expect(found?.ids).toHaveLength(5);
  });
  it("calls nothing new on a first look, and says nothing of a page that is missing or lost half its models", () => {
    expect(newOnList("fal", sitemap("acme/one"), new Set(), new Set())).toEqual({ ids: ["acme/one"], fresh: [] });
    expect(newOnList("fal", null, known, new Set())).toBeNull();
    expect(newOnList("fal", sitemap("acme/one"), new Set(["a/a", "b/b", "c/c"]), new Set())).toBeNull();
  });
});

describe("what a new model's own page says", () => {
  it("reads a clip model's lengths, largest size, pictures and frames from its schema", () => {
    expect(takesOf([{ id: "acme/two/image-to-video", schema: clip(props) }])).toEqual({ kind: "Video", takes: ["3 to 12 s, up to 2K", "9 pictures", "Start and end picture"] });
    expect(takesOf([])).toEqual({ kind: null, takes: [] });
  });
  it("says a price at the size people make most, and none where the page gives none for one call", () => {
    expect(priceInWords({ usd_per_second_480p: "0.05", usd_per_second_720p: "0.1", usd_per_second_1080p: "0.2" })).toBe("$0.1 a second at 720p");
    expect(priceInWords({ usd_per_image: "0.24", usd_per_image_2k: "0.05" })).toBe("$0.05 a picture at 2K");
    expect(priceInWords({ usd_per_gpu_second: "0.0014" })).toBeNull();
  });
  it("takes the provider's word for what a model makes, and leaves it out where nothing settles it", () => {
    expect(["image-to-video", "text-to-image", "text-to-audio", "text-to-speech", "llm", "training", null].map(kindOfCategory)).toEqual(["Video", "Pictures", "Sound", "Sound", "Words", null, null]);
    const link = { ...clip({}), components: { schemas: { Input: { type: "object", properties: { prompt: { type: "string" } } }, Output: { type: "string", format: "uri" } } } } as unknown as OpenApiSchema;
    expect(takesOf([{ id: "acme/any", schema: link }]).kind).toBeNull();
    expect(takesOf([{ id: "acme/any", schema: link }], null, { usd_per_image: "0.04" }).kind).toBe("Pictures");
    expect(takesOf([{ id: "acme/any", schema: link }], "Sound")).toEqual({ kind: "Sound", takes: [] });
  });
  it("reads a Fal model's name, day, licence and price from its page", async () => {
    const page = `"endpointId":"acme/two/image-to-video","model":{"id":"acme/two/image-to-video","title":"Two Image to Video","category":"image-to-video","licenseType":"commercial","publishedAt":"2026-12-14T09:00:00Z","pricingInfoOverride":"Your request will cost $0.10 per second at 720p."}`;
    const up = { fetch: (async (url: string) => (String(url).includes("openapi.json") ? Response.json(clip(props)) : new Response(page))) as typeof fetch, timeoutMs: 1000 };
    expect(await readNewModel("fal", groupedModels(["acme/two/image-to-video"])[0]!, up)).toEqual({ title: "Two", url: "https://fal.ai/models/acme/two/image-to-video", kind: "Video", takes: ["3 to 12 s, up to 2K", "9 pictures", "Start and end picture"], price: "$0.1 a second at 720p", commercial: true, published: "2026-12-14" });
  });
  it("says nothing of a model whose page cannot be read", async () => {
    const down = { fetch: (async () => new Response("", { status: 503 })) as typeof fetch, timeoutMs: 1000 };
    for (const provider of ["fal", "replicate"] as const) expect(await readNewModel(provider, groupedModels(["acme/gpt-two/text-to-image"])[0]!, down)).toBeNull();
  });
  it("reads no live page from a test", async () => {
    expect(await readModelList("fal", { fetch, timeoutMs: 1000 })).toBeNull();
  });
});
