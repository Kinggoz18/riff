import { describe, expect, it } from "vitest";
import { hasShortcutModifier, isPlainKey } from "./hotkeys";

describe("isPlainKey", () => {
  it("matches a bare letter", () => {
    expect(isPlainKey({ key: "r" }, "r")).toBe(true);
    expect(isPlainKey({ key: "R" }, "r")).toBe(true);
  });

  it("ignores reload and other modifiers", () => {
    expect(isPlainKey({ key: "r", metaKey: true }, "r")).toBe(false);
    expect(isPlainKey({ key: "r", ctrlKey: true }, "r")).toBe(false);
    expect(isPlainKey({ key: "r", altKey: true }, "r")).toBe(false);
    expect(hasShortcutModifier({ metaKey: true })).toBe(true);
  });

  it("ignores a held repeat", () => {
    expect(isPlainKey({ key: "r", repeat: true }, "r")).toBe(false);
  });
});
