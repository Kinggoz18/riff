import { describe, expect, it } from "vitest";
import { providerImages, providerImageSlots, type Lookup } from "./expand.js";
import type { ReferenceUse } from "../types.js";

const use = (type: ReferenceUse["source"]["type"], id: string, role: ReferenceUse["role"] = "identity"): ReferenceUse => ({
  source: { type, id },
  role,
  strength: 0.8,
});

describe("providerImages", () => {
  it("returns cover first and slices to the cap", () => {
    const lookup: Lookup = {
      getReference: (id) => (id === "ref_1" ? { assetIds: ["a", "b", "c"] } : null),
      getAvatar: () => null,
      getAsset: (id) => ({ url: `https://files.example/fake/assets/${id}` }),
    };
    expect(providerImages([use("reference", "ref_1")], lookup, 2)).toEqual([
      "https://files.example/fake/assets/a",
      "https://files.example/fake/assets/b",
    ]);
  });

  it("resolves an uploaded asset and skips missing rows", () => {
    const lookup: Lookup = {
      getReference: () => null,
      getAvatar: () => null,
      getAsset: (id) => (id === "keep" ? { url: "https://files.example/fake/assets/keep" } : null),
    };
    expect(providerImages([use("asset", "gone"), use("asset", "keep")], lookup, 4)).toEqual([
      "https://files.example/fake/assets/keep",
    ]);
  });

  it("expands a locked avatar front first", () => {
    const lookup: Lookup = {
      getReference: () => null,
      getAvatar: (id) =>
        id === "avt_1"
          ? {
              locked: true,
              views: [
                { id: "v1", label: "Side", assetId: "side", position: 2 },
                { id: "v0", label: "Front", assetId: "front", position: 0 },
              ],
            }
          : null,
      getAsset: (id) => ({ url: `https://files.example/fake/assets/${id}` }),
    };
    expect(providerImages([use("avatar", "avt_1")], lookup, 4)).toEqual([
      "https://files.example/fake/assets/front",
      "https://files.example/fake/assets/side",
    ]);
    expect(providerImages([use("avatar", "avt_1")], lookup, 1)).toEqual(["https://files.example/fake/assets/front"]);
  });

  it("expands an unlocked avatar as the cover only", () => {
    const lookup: Lookup = {
      getReference: () => null,
      getAvatar: () => ({
        locked: false,
        views: [
          { id: "v0", label: "Front", assetId: "front", position: 0 },
          { id: "v1", label: "Side", assetId: "side", position: 2 },
        ],
      }),
      getAsset: (id) => ({ url: `https://files.example/fake/assets/${id}` }),
    };
    expect(providerImages([use("avatar", "avt_1")], lookup, 4)).toEqual(["https://files.example/fake/assets/front"]);
  });

  it("keeps role and strength on each slot", () => {
    const lookup: Lookup = {
      getReference: () => null,
      getAvatar: () => null,
      getAsset: (id) => ({ url: `https://files.example/fake/assets/${id}` }),
    };
    expect(providerImageSlots([use("asset", "keep")], lookup, 4)).toEqual([
      { url: "https://files.example/fake/assets/keep", role: "identity", strength: 0.8 },
    ]);
  });
});

it("keeps two unnamed avatar sources apart and labels them in order", async () => {
  const { referenceLegend } = await import("../provider/face.js");
  const lookup: Lookup = {
    getReference: () => null,
    getAvatar: id => ({ locked: true, views: [0, 1].map(position => ({ id: `${id}-${position}`, label: "View", assetId: `${id}-${position}`, position })) }),
    getAsset: id => ({ url: id }),
  };
  const slots = providerImageSlots([use("avatar", "private-a"), use("avatar", "private-b")], lookup, 4);
  expect(slots.map(slot => slot.characterSource)).toEqual(["avatar:private-a", "avatar:private-a", "avatar:private-b", "avatar:private-b"]);
  expect(referenceLegend(null, slots)).toBe("Image 1–2: identity of Character A, keep face and features. Image 3–4: identity of Character B, keep face and features.");
  expect(referenceLegend(null, slots.map(slot => ({ ...slot, character: "Alex" })))).toBe("Image 1–2: identity of Alex (1), keep face and features. Image 3–4: identity of Alex (2), keep face and features.");
});
