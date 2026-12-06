import { expect, it } from "vitest";
import { MODEL_ROLES } from "@riff/core";
import { EMPTY_LISTS, EMPTY_ROLES, type RoleLists, type ModelRoles } from "./types";
import { modelReadiness } from "./readiness";
it("names every unavailable role and face-capable choices for one-provider setup", () => {
  const lists = { ...EMPTY_LISTS, image: [{ id: "face", name: "Face image", provider: "fal", price: null, faceCapable: true }] } as RoleLists;
  const roles = { ...EMPTY_ROLES, image: "fal:face", planner: "replicate:planner" } as ModelRoles;
  const result = modelReadiness(roles, lists, { replicate: false, fal: true });
  expect(result).toHaveLength(MODEL_ROLES.length);
  expect(result.find((row) => row.role === "image")).toMatchObject({ ready: true, faces: ["Face image"] });
  expect(result.find((row) => row.role === "planner")).toMatchObject({ ready: false, reason: expect.stringContaining("Replicate") });
  expect(result.filter((row) => !row.ready).every((row) => Boolean(row.reason))).toBe(true);
});
