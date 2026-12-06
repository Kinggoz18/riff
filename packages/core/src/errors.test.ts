import { expect, it, vi } from "vitest";
import { isRiffError, toRiffError } from "./errors.js";

it("recognizes errors from another module copy without accepting untrusted lookalikes", async () => {
  vi.resetModules();
  const { RiffError } = await import("./errors.js");
  const conflict = new RiffError("conflict", "The edit changed.", "Reload the sequence.");
  expect(isRiffError(conflict, "conflict")).toBe(true);
  expect(toRiffError(conflict)).toBe(conflict);
  expect(isRiffError({ name: "RiffError", code: "conflict", message: "untrusted" })).toBe(false);
  expect(isRiffError(Object.assign(new Error("untrusted"), { code: "conflict" }))).toBe(false);
});
