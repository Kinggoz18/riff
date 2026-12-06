import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { assertTagPayload, emptyTagPayload, tagIdempotencyKey } from "./tag.js";

describe("tag payload", () => {
  it("rejects a missing asset", () => {
    expect(() => assertTagPayload(emptyTagPayload())).toThrow();
    try {
      assertTagPayload({ assetId: "" });
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
    }
  });

  it("keys one tag job per asset", () => {
    expect(tagIdempotencyKey("ast_1")).toBe("tag:ast_1");
    const row = assertTagPayload({
      assetId: "ast_1",
      generationId: "gen_1",
      mediaKind: "video",
    });
    expect(row).toEqual({ assetId: "ast_1", generationId: "gen_1", mediaKind: "video" });
  });

  it("keeps a batched image payload and one key for the same set", () => {
    const row = assertTagPayload({ assetId: "ast_1", assetIds: ["ast_2", "ast_1", "ast_2"], generationId: null, mediaKind: "image" });
    expect(row.assetIds).toEqual(["ast_1", "ast_2"]);
    expect(tagIdempotencyKey("ast_1", ["ast_1", "ast_2"])).toBe(tagIdempotencyKey("ast_2", ["ast_2", "ast_1"]));
    expect(tagIdempotencyKey("ast_1", ["ast_1"])).toBe("tag:ast_1");
  });

  it("ignores extra ids on a clip", () => {
    const row = assertTagPayload({ assetId: "ast_1", assetIds: ["ast_2"], mediaKind: "video" });
    expect(row).toEqual({ assetId: "ast_1", generationId: null, mediaKind: "video" });
  });
});
