import { describe, expect, it } from "vitest";
import { canonicalJson } from "./hash.js";

describe("canonical json", () => {
  it("sorts object keys", () => {
    expect(canonicalJson({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
  });
});
