import { describe, expect, it } from "vitest";
import { assertReferenceCombination, type ReferenceUse } from "./index.js";
const avatar: ReferenceUse = { source: { type: "avatar", id: "a" }, role: "identity", strength: 1 };
const picture: ReferenceUse = { source: { type: "asset", id: "p" }, role: "identity", strength: 1 };
const setting: ReferenceUse = { source: { type: "reference", id: "valley" }, role: "scene", strength: 1 };
const KEEP = "Avatars keep their own look.";
describe("generation input families", () => {
  it("allows avatars with settings, objects and other people, and pictures with style", () => {
    expect(() => assertReferenceCombination([avatar, { ...avatar, source: { type: "avatar", id: "b" } }])).not.toThrow();
    expect(() => assertReferenceCombination([avatar, setting, picture, { ...picture, role: "object" }])).not.toThrow();
    expect(() => assertReferenceCombination([picture], { style: "cel", start: "frame" })).not.toThrow();
    expect(() => assertReferenceCombination([], { style: "cel" })).not.toThrow();
  });
  it("keeps anything that restyles an avatar away from it", () => {
    for (const uses of [[avatar, { ...picture, role: "style" as const }], [avatar, { ...picture, role: "colour" as const }], [{ ...avatar, role: "style" as const }]]) expect(() => assertReferenceCombination(uses)).toThrow(KEEP);
    for (const extra of [{ style: "cel" }, { start: "frame" }, { style: true }]) expect(() => assertReferenceCombination([avatar], extra)).toThrow(KEEP);
  });
});

it("enforces the avatar look at still, video and Recast payload boundaries", async () => {
  const { assertImagePayload, emptyImagePayload, assertVideoPayload, emptyVideoPayload, assertRecastPayload, emptyRecastPayload } = await import("./index.js");
  expect(() => assertImagePayload({ ...emptyImagePayload(), prompt: "portrait", references: [avatar], stylePresetId: "cel" })).toThrow(KEEP);
  expect(() => assertVideoPayload({ ...emptyVideoPayload(), prompt: "walk", references: [avatar, setting] })).not.toThrow();
  expect(() => assertRecastPayload({ ...emptyRecastPayload(), sourceAssetId: "clip", mode: "restyle", references: [avatar] })).toThrow(KEEP);
});
