import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import type { Json } from "../json.js";
import {
  assignGuideVideo,
  assignIdentityImages,
  assertReferenceSemantics,
  capsTakeFaces,
  ensureFaceCapable,
  ensureWeightCapable,
  schemaTakesVisuals,
  visualRoute,
} from "./face.js";
import { createFakeProvider } from "./fake/adapter.js";
import { realFacesOf } from "./real-faces.js";
import { capabilitiesFromSchema, type OpenApiSchema } from "./schema.js";
import type { CatalogModel } from "./models.js";
import type { ProviderClient } from "./types.js";
import type { RolePick } from "../router/role.js";

function wrap(properties: Record<string, unknown>): OpenApiSchema {
  return {
    components: {
      schemas: {
        Input: { properties: properties as never },
        Output: { type: "string", format: "uri" },
      },
    },
  };
}

const uri = { type: "string", format: "uri" };

function model(id: string, schema: OpenApiSchema, provider: CatalogModel["provider"] = "replicate"): CatalogModel {
  return {
    id,
    name: id,
    description: "",
    versionId: id,
    schema,
    caps: capabilitiesFromSchema(schema),
    rates: {},
    provider,
  };
}

describe("face routing", () => {
  it("treats reference stills as a face-capable schema", () => {
    const schema = wrap({ prompt: { type: "string" }, reference_images: { type: "array", items: uri } });
    expect(capsTakeFaces(capabilitiesFromSchema(schema))).toBe(true);
    expect(
      schemaTakesVisuals(schema, { identity: [{ url: "https://files.example/a.png", role: "identity", strength: 1 }] }),
    ).toBe(true);
    expect(visualRoute({ identity: [{ url: "https://files.example/a.png", role: "identity", strength: 1 }] })).toBe("visual");
  });

  it("requires a last-frame field when a last still is present", () => {
    const withLast = wrap({ prompt: { type: "string" }, last_frame: uri, reference_images: { type: "array", items: uri } });
    const noLast = wrap({ prompt: { type: "string" }, reference_images: { type: "array", items: uri } });
    const need = {
      identity: [{ url: "https://files.example/face.png", role: "identity" as const, strength: 1 }],
      lastUrl: "https://files.example/last.png",
    };
    expect(schemaTakesVisuals(withLast, need)).toBe(true);
    expect(schemaTakesVisuals(noLast, need)).toBe(false);
  });

  it("keeps start plus identity only when both fields exist", () => {
    const both = wrap({ image: uri, reference_images: { type: "array", items: uri } });
    const startOnly = wrap({ image: uri });
    const need = {
      identity: [{ url: "https://files.example/face.png", role: "identity" as const, strength: 1 }],
      startUrl: "https://files.example/start.png",
    };
    expect(schemaTakesVisuals(both, need)).toBe(true);
    expect(schemaTakesVisuals(startOnly, need)).toBe(false);
  });

  it("picks an image catalog model that can take faces", async () => {
    const words = model("acme/words", wrap({ prompt: { type: "string" } }));
    words.caps.imageOut = true;
    const faces = model("acme/faces", wrap({ prompt: { type: "string" }, reference_images: { type: "array", items: uri } }));
    faces.caps.imageOut = true;
    const client = {
      listModels: async () => [words, faces],
    } as unknown as ProviderClient;
    const pick: RolePick = { provider: "replicate", id: "acme/words", version: null };
    const need = { identity: [{ url: "https://files.example/a.png", role: "identity" as const, strength: 1 }] };
    const routed = await ensureFaceCapable({ role: "image", client, pick, model: words, need });
    expect(routed.pick.id).toBe("acme/faces");
  });

  it("looks for a stand-in only among the models a service offers, where it chooses them", async () => {
    const words = model("acme/words", wrap({ prompt: { type: "string" } }));
    const faces = model("acme/faces", wrap({ prompt: { type: "string" }, reference_images: { type: "array", items: uri } }));
    const listed = model("acme/listed", wrap({ prompt: { type: "string" }, reference_images: { type: "array", items: uri } }));
    for (const row of [words, faces, listed]) row.caps.imageOut = true;
    const client = {
      kind: "replicate",
      listModels: async () => [words, faces, listed],
      getModel: async (id: string) => [words, faces, listed].find((row) => row.id === id),
    } as unknown as ProviderClient;
    const pick: RolePick = { provider: "replicate", id: "acme/words", version: null };
    const need = { identity: [{ url: "https://files.example/a.png", role: "identity" as const, strength: 1 }] };
    const offer = (ids: string[]) => ids.map((id): RolePick => ({ provider: "replicate", id, version: null }));
    expect((await ensureFaceCapable({ role: "image", client, pick, model: words, need, offered: offer(["acme/words", "acme/listed"]) })).pick.id).toBe("acme/listed");
    // None of its models takes a face: the job is refused in plain words, never moved to one the service turned off.
    await expect(ensureFaceCapable({ role: "image", client, pick, model: words, need, offered: offer(["acme/words"]) })).rejects.toThrow();
  });

  it("never routes a photoreal face job to Seedance", async () => {
    const client = createFakeProvider({ kind: "fal" });
    const seedance = await client.getModel("bytedance/seedance-2.0/fast/reference-to-video");
    const pick: RolePick = { provider: "fal", id: seedance.id, version: seedance.versionId };
    const routed = await ensureFaceCapable({
      role: "videoPreview",
      client,
      pick,
      model: seedance,
      need: { identity: [{ url: "https://files.example/a.png", role: "identity", strength: 1 }] },
    });
    expect(routed.pick.id).toBe("alibaba/wan-3.0/reference-to-video");
    expect(realFacesOf("fal", routed.pick.id).value).not.toBe("no");
    expect(routed.note).toBe("Seedance can't take real faces, so this take uses Wan 3.0");
  });

  it("maps a character identity to Kling elements instead of a bare image", () => {
    const input: { [key: string]: Json } = {};
    const props = {
      prompt: { type: "string" },
      image_urls: { type: "array" },
      elements: { type: "array" },
    };
    assignIdentityImages(input, props, [
      { url: "https://files.example/ada-front.png", role: "identity", strength: 1, character: "Ada", characterSource: "avatar:a" },
      { url: "https://files.example/ada-side.png", role: "identity", strength: 1, character: "Ada", characterSource: "avatar:a" },
      { url: "https://files.example/grade.png", role: "style", strength: 0.7 },
    ]);
    expect(input.elements).toEqual([
      {
        frontal_image_url: "https://files.example/ada-front.png",
        reference_image_urls: ["https://files.example/ada-side.png"],
      },
    ]);
    expect(input.image_urls).toEqual(["https://files.example/grade.png"]);
  });

  it("sends identity weights and style refs on distinct fields", () => {
    const input: { [key: string]: Json } = {};
    const props = {
      reference_images: { type: "array" },
      style_reference_images: { type: "array" },
      image_weights: { type: "array" },
    };
    assignIdentityImages(input, props, [
      { url: "https://files.example/face.png", role: "identity", strength: 0.3 },
      { url: "https://files.example/grade.png", role: "colour", strength: 1 },
    ]);
    expect(input).toEqual({
      reference_images: ["https://files.example/face.png"],
      style_reference_images: ["https://files.example/grade.png"],
      image_weights: [0.3],
    });
  });

  it("sends the motion clip on the reference-video field", () => {
    const input: { [key: string]: Json } = { image: "https://files.example/start.png" };
    const key = assignGuideVideo(input, { image: { type: "string" }, reference_video: { type: "string" } }, "https://files.example/guide.mp4");
    expect(key).toBe("reference_video");
    expect(input).toEqual({
      image: "https://files.example/start.png",
      reference_video: "https://files.example/guide.mp4",
    });
  });

  it("keeps one strength and a note when the schema has no weight list", () => {
    const got = assertReferenceSemantics(wrap({ reference_images: { type: "array", items: uri } }), [
      { url: "https://files.example/a.png", role: "identity", strength: 0.3 },
      { url: "https://files.example/b.png", role: "colour", strength: 1 },
    ]);
    expect(got.note).toBe("This model uses one reference strength.");
    expect(got.slots.map((row) => row.strength)).toEqual([0.3, 0.3]);
  });

  it("routes to a role model that lists image weights", async () => {
    const plain = model("acme/plain", wrap({ prompt: { type: "string" }, reference_images: { type: "array", items: uri } }));
    plain.caps.videoOut = true;
    const weighted = model(
      "acme/weighted",
      wrap({
        prompt: { type: "string" },
        reference_images: { type: "array", items: uri },
        image_weights: { type: "array", items: { type: "number" } },
      }),
    );
    weighted.caps.videoOut = true;
    const client = {
      listModels: async () => [plain, weighted],
    } as unknown as ProviderClient;
    const pick: RolePick = { provider: "replicate", id: "acme/plain", version: null };
    const need = {
      identity: [
        { url: "https://files.example/a.png", role: "identity" as const, strength: 0.3 },
        { url: "https://files.example/b.png", role: "colour" as const, strength: 1 },
      ],
    };
    const routed = await ensureWeightCapable({ role: "videoPreview", client, pick, model: plain, need });
    expect(routed.pick.id).toBe("acme/weighted");
    const input: { [key: string]: Json } = {};
    assignIdentityImages(input, {
      reference_images: { type: "array" },
      image_weights: { type: "array" },
    }, need.identity);
    expect(input).toEqual({
      reference_images: ["https://files.example/a.png", "https://files.example/b.png"],
      image_weights: [0.3, 1],
    });
  });

  it("names the role when no connected model can take faces", async () => {
    const words = model("acme/words", wrap({ prompt: { type: "string" } }));
    words.caps.videoOut = true;
    const client = {
      listModels: async () => [words],
    } as unknown as ProviderClient;
    const pick: RolePick = { provider: "replicate", id: "acme/words", version: null };
    const need = { identity: [{ url: "https://files.example/a.png", role: "identity" as const, strength: 1 }] };
    try {
      await ensureFaceCapable({ role: "videoPreview", client, pick, model: words, need });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
      if (isRiffError(e)) {
        expect(e.message).toContain("takes no reference pictures");
        expect(e.message).toContain("could not load its input schema");
        expect(e.hint).toMatch(/Settings/);
      }
    }
  });
});


it("fails clearly when the fallback model cannot load", async () => {
  const original = model("bytedance/seedance-2.0", wrap({ image: uri }));
  const client = { getModel: async () => { throw new Error("missing"); } } as unknown as ProviderClient;
  await expect(ensureFaceCapable({ role: "videoPreview", client, pick: { provider: "replicate", id: original.id, version: null }, model: original, need: { identity: [{ url: "https://files.example/face.png", role: "identity", strength: 1 }] } })).rejects.toMatchObject({ code: "invalid_input", message: expect.stringContaining("could not load its input schema") });
});


it.each(["start", "end", "source"])("routes a detected %s face without identity references", async (media) => {
  const client = createFakeProvider({ kind: "fal" });
  const id = "bytedance/seedance-2.0/fast/reference-to-video";
  const original = await client.getModel(id);
  const routed = await ensureFaceCapable({ role: "videoPreview", client, pick: { provider: "fal", id, version: null }, model: original, need: {
    identity: [], hasPhotorealFace: true, requested: true,
    ...(media === "start" ? { startUrl: "https://files.example/frame.png" } : {}),
    ...(media === "end" ? { lastUrl: "https://files.example/frame.png" } : {}),
  } });
  expect(realFacesOf("fal", routed.pick.id).value).not.toBe("no");
  expect(routed.pick.id).not.toBe(id);
});


it("keeps rejection eligibility when local face inference has no signal", async () => {
  const client = createFakeProvider({ kind: "fal" });
  const id = "fal-ai/kling-video/o3/standard/reference-to-video";
  const original = await client.getModel(id);
  const routed = await ensureFaceCapable({ role: "videoPreview", client, pick: { provider: "fal", id, version: null }, model: original, rejectedIds: [id], need: { identity: [], requested: true } });
  expect(routed.pick.id).not.toBe(id);
  expect(realFacesOf("fal", routed.pick.id).value).not.toBe("no");
});
