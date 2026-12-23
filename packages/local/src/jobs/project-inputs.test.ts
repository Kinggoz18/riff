import { expect, it } from "vitest";
import { parseMemory } from "@riff/core";
import { attachProjectCast, castBehindPicture, pictureStandsForCast, projectReviewInputs } from "./project-inputs.js";

const picture = (id: string) => ({ source: { type: "asset" as const, id }, role: "identity" as const, strength: 1 });
it("needs room for one face per cast member, prioritises named cast, and never silently drops a named person", () => {
  const memory = parseMemory({ cast: [
    { id: "ana", name: "Ana", pin: "always", references: [picture("a"), picture("a2")] },
    { id: "maya", name: "Maya", pin: "named", references: [picture("m"), picture("m2")] },
    { id: "sol", name: "Sol", description: "A red coat", identityAssets: [{ provider: "p", assetId: "registered" }] },
  ] });
  // Two faces fit in two pictures; the worker sends Maya's and Ana's faces and leaves the second views out.
  expect(attachProjectCast(memory, "Maya and Sol wait.", [], 2)).toEqual({ references: [picture("m"), picture("m2"), picture("a"), picture("a2")], excluded: [] });
  expect(attachProjectCast(memory, "Maya and Sol wait.", [], 1)).toEqual({ references: [picture("m"), picture("m2")], excluded: ["Ana"] });
  expect(attachProjectCast(memory, "Maya waits.", [], 0).blocked).toBe("Maya is named in the shot but this model takes no pictures of people.");
  expect(attachProjectCast(memory, "Maya waits.", [picture("m")], 2).references).toHaveLength(4);
  expect(attachProjectCast(memory, "She waits.", [], 1, ["maya"]).references).toEqual([picture("m"), picture("m2")]);
  expect(attachProjectCast(memory, "She waits.", [picture("m"), picture("m2")], 1).references).toEqual([picture("m"), picture("m2")]);
});

it("a start picture stands for people only named, never for someone attached or chosen by hand", async () => {
  expect(pictureStandsForCast({ startImageAssetId: "ast_start" })).toBe(true);
  expect(pictureStandsForCast({ startImageAssetId: null })).toBe(false);
  expect(pictureStandsForCast({ startImageAssetId: "ast_start", references: [picture("m")] })).toBe(false);
  expect(pictureStandsForCast({ startImageAssetId: "ast_start", selectedIds: ["maya"] })).toBe(false);
  // A price asked for on a model that takes no pictures: from a start picture it is the clip's own, else it says why not.
  const world = { memory: parseMemory({ cast: [{ id: "maya", name: "Maya", pin: "named", references: [picture("m")] }] }) };
  const repository = { getProject: async () => ({ id: "prj_1", ownerId: "local", world }), getAsset: async (id: string) => ({ id, ownerId: "local", kind: "image" }) } as never;
  const ask = { repository, ownerId: "local", projectId: "prj_1", text: "Maya waits.", references: [], cap: 0 };
  expect(await projectReviewInputs({ ...ask, startImageAssetId: "ast_start" })).toEqual([]);
  // Her pictures stay with the take, to check the draft against, and the price counts that check.
  expect(await castBehindPicture({ ...ask, startImageAssetId: "ast_start" })).toBe(true);
  expect(await castBehindPicture({ ...ask, startImageAssetId: "ast_start", text: "An empty road." })).toBe(false);
  expect(await castBehindPicture({ ...ask, startImageAssetId: "ast_start", cap: 4 })).toBe(false);
  await expect(projectReviewInputs(ask)).rejects.toThrow("Maya is named in the shot but this model takes no pictures of people.");
  await expect(projectReviewInputs({ ...ask, startImageAssetId: "ast_start", selectedIds: ["maya"] })).rejects.toThrow(/takes no pictures of people/);
  await expect(projectReviewInputs({ ...ask, startImageAssetId: "ast_start", selectedIds: ["maya"] })).rejects.toMatchObject({ hint: expect.stringMatching(/start frame already shows who is in the shot\. Untick them/) });
});
