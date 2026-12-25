import { resolveVideoModel } from "./video-route.js";
import { createFakeProvider } from "./fake/adapter.js";
import { scorePin } from "./real-faces.js";
import { presetFor } from "./presets.js";
import { describe, expect, it } from "vitest";
import {
  faceSwapMessage,
  hasPhotorealFace,
  noFaceModelCopy,
  planFaceRoute,
  realFacesOf,
  realFacesTable,
  shortModelName,
} from "./real-faces.js";

describe("realFaces table", () => {
  it("lists every pin with yes, no, or unknown", () => {
    const rows = realFacesTable();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(["yes", "no", "unknown"]).toContain(row.value);
      expect(row.source.length).toBeGreaterThan(8);
    }
  });

  it("marks every Seedance id no and Veo 3.1 yes", () => {
    expect(realFacesOf("fal", "bytedance/seedance-2.0/reference-to-video").value).toBe("no");
    expect(realFacesOf("fal", "bytedance/seedance-2.0/fast/reference-to-video").value).toBe("no");
    expect(realFacesOf("replicate", "bytedance/seedance-2.0").value).toBe("no");
    expect(realFacesOf("replicate", "bytedance/seedance-2.0-fast").value).toBe("no");
    expect(realFacesOf("replicate", "google/veo-3.1").value).toBe("unknown");
  });

  it("leaves untested Kling, image, and other pins unknown", () => {
    expect(realFacesOf("fal", "fal-ai/kling-video/o3/standard/reference-to-video").value).toBe("yes");
    expect(realFacesOf("fal", "fal-ai/kling-video/o3/pro/reference-to-video").value).toBe("unknown");
    expect(realFacesOf("replicate", "kwaivgi/kling-v3-omni-video").value).toBe("yes");
    expect(realFacesOf("replicate", "kwaivgi/kling-v3-motion-control").value).toBe("unknown");
    expect(shortModelName("kwaivgi/kling-v3-motion-control")).toBe("Kling Motion");
    expect(shortModelName("fal-ai/kling-video/v3/pro/motion-control")).toBe("Kling Motion");
    expect(realFacesOf("fal", "alibaba/wan-3.0/reference-to-video").value).toBe("yes");
    expect(realFacesOf("replicate", "bytedance/seedream-4.5").value).toBe("unknown");
    expect(realFacesOf("fal", "alibaba/qwen-image-3/edit").value).toBe("unknown");
  });

  it("lists every pin value from the table", () => {
    const rows = realFacesTable().map((row) => `${row.provider} ${row.id} ${row.value}`);
    const noOrYes = rows.filter((row) => row.endsWith(" no") || row.endsWith(" yes"));
    expect(noOrYes).toEqual([
      "fal alibaba/wan-3.0/reference-to-video yes",
      "fal fal-ai/kling-video/o3/standard/reference-to-video yes",
      "fal bytedance/seedance-2.0/fast/reference-to-video no",
      "fal bytedance/seedance-2.6/flash/image-to-video no",
      "replicate bytedance/seedance-2.0-fast no",
      "replicate bytedance/seedance-2.0 no",
      "replicate kwaivgi/kling-v4-flash yes",
      "replicate kwaivgi/kling-v3-omni-video yes",
      "fal bytedance/seedance-2.0/reference-to-video no",
      "fal bytedance/seedance-2.6/image-to-video no",
    ]);
    expect(rows.filter((row) => row.endsWith(" unknown")).length).toBe(rows.length - noOrYes.length);
  });
});

describe("video face routes", () => {
  it("defers video selection until schemas and inputs are available", () => {
    const route = planFaceRoute({ provider: "fal", id: "bytedance/seedance-2.0/fast/reference-to-video", role: "videoPreview", hasPhotorealFace: true });
    expect(route.pick.id).toBe("bytedance/seedance-2.0/fast/reference-to-video");
    expect(route.note).toBeNull();
  });
  it("keeps a non-face job on its requested pin", async () => {
    const value = await routed("fal", "bytedance/seedance-2.0/fast/reference-to-video", false);
    expect(value.pick.id).toBe("bytedance/seedance-2.0/fast/reference-to-video");
  });
  it("uses a verified 480p face draft", async () => {
    const value = await routed("fal", "bytedance/seedance-2.0/fast/reference-to-video", true);
    expect(value.pick.id).toBe("alibaba/wan-3.0/reference-to-video");
    expect(realFacesOf("fal", value.pick.id).value).toBe("yes");
  });
  it("swaps Replicate Seedance and keeps unknown pins", async () => {
    for (const id of ["bytedance/seedance-2.0-fast", "bytedance/seedance-2.0"]) {
      const value = await routed("replicate", id, true);
      expect(value.pick.id).not.toMatch(/seedance/i);
      expect(realFacesOf("replicate", value.pick.id).value).not.toBe("no");
      expect(value.note).toMatch(/can't take real faces/);
    }
    const veo = await routed("replicate", "google/veo-3.1", true);
    expect(veo.pick.id).toBe("google/veo-3.1");
    const omni = await routed("replicate", "kwaivgi/kling-v3-omni-video", true);
    expect(omni.pick.id).toBe("kwaivgi/kling-v3-omni-video");
  });
  it("does not rerun a rejected verified model", async () => {
    const first = await routed("fal", "bytedance/seedance-2.0/fast/reference-to-video", true);
    const again = await routed("fal", first.pick.id, true, [first.pick.id]);
    expect(again.pick.id).not.toBe(first.pick.id);
    expect(realFacesOf("fal", again.pick.id).value).toBe("yes");
  });
  it("stops when every face-capable model is excluded", async () => {
    await expect(routed("fal", "bytedance/seedance-2.0/reference-to-video", true, ["alibaba/wan-3.0/reference-to-video", "fal-ai/kling-video/o3/standard/reference-to-video", "fal-ai/kling-video/o3/pro/reference-to-video", "kling/v4.5-preview/image-to-video", "kling/v4/reference-to-video", "alibaba/happy-wan/image-to-video", "pixverse/v7/image-to-video"])).rejects.toThrow(/verified real-face support|can't take real faces/);
  });
  it("keeps identity detection and model names", () => {
    expect(hasPhotorealFace([{ role: "style" }])).toBe(false);
    expect(hasPhotorealFace([{ role: "identity" }])).toBe(true);
    expect(shortModelName("fal-ai/kling-video/o3/standard/reference-to-video")).toBe("Kling O3");
    expect(faceSwapMessage("bytedance/seedance-2.0", "alibaba/wan-3.0/reference-to-video")).toMatch(/Wan 3.0/);
    expect(noFaceModelCopy().message).toMatch(/real faces/);
  });
});

async function routed(provider: "fal" | "replicate", id: string, faces: boolean, rejectedIds: string[] = []) {
  const client = createFakeProvider({ kind: provider });
  return resolveVideoModel({ client, pick: { provider, id, version: null }, model: await client.getModel(id), rejectedIds, need: { quality: "draft", visual: { identity: [], hasPhotorealFace: faces } } });
}


it.each([
  ["videoPreview", "low"], ["videoPreview", "medium"], ["videoFinal", "low"], ["videoFinal", "high"],
] as const)("ranks proven support before distance for Replicate %s %s", (role, tier) => {
  const current = presetFor(role, "replicate", tier)!;
  const proven = presetFor("videoFinal", "replicate", tier === "high" ? "low" : "high")!;
  const yes = scorePin(proven, { provider: "replicate", role, currentTier: tier }, "yes");
  const unknown = scorePin(current, { provider: "replicate", role, currentTier: tier }, "unknown");
  expect(yes[1]).toBeLessThan(unknown[1]!);
  expect(yes[2]).toBeGreaterThan(unknown[2]!);
});

describe("a drawn film's cast is not a real face", () => {
  const slot = { url: "https://x/sheet.png", role: "identity" as const, strength: 1 };
  const route = async (id: string, visual: Record<string, unknown>, rejectedIds: string[] = []) => {
    const client = createFakeProvider({ kind: "fal" });
    return resolveVideoModel({ client, pick: { provider: "fal", id, version: null }, model: await client.getModel(id), rejectedIds, need: { quality: "draft", visual: { identity: [slot], ...visual } } });
  };

  it("counts cast pictures as real faces in live action, and not in any drawn, painted, rendered or clay style", () => {
    expect(hasPhotorealFace([{ role: "identity" }], null)).toBe(true);
    expect(hasPhotorealFace([{ role: "identity" }], "realistic")).toBe(true);
    expect(hasPhotorealFace([{ role: "identity" }], "style_custom_1")).toBe(true);
    for (const id of ["cel", "anime", "comic", "caricature", "watercolor", "painterly", "pixel", "realistic-3d", "clay"]) expect(hasPhotorealFace([{ role: "identity" }], id), id).toBe(false);
  });

  it("keeps a drawn cast on a model that takes no real faces, and still moves a live cast off it", async () => {
    const seedance = "bytedance/seedance-2.0/fast/reference-to-video";
    expect((await route(seedance, { drawnCast: true })).pick.id).toBe(seedance);
    expect((await route(seedance, {})).pick.id).not.toBe(seedance);
    // A face the person marked as real, or a model that refused one, still routes away whatever the style.
    expect((await route(seedance, { drawnCast: true, hasPhotorealFace: true })).pick.id).not.toBe(seedance);
    expect((await route(seedance, { drawnCast: true }, [seedance])).pick.id).not.toBe(seedance);
  });
});
