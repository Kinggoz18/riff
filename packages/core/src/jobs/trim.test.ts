import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { assertTrimPayload, emptyTrimPayload, trimIdempotencyKey } from "./trim.js";

describe("trim payload", () => {
  it("rejects an empty name", () => {
    expect(() => assertTrimPayload(emptyTrimPayload())).toThrow();
    try {
      assertTrimPayload({ shotId: "sht_1", assetId: "ast_1", name: "  " });
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
      expect((e as { message: string }).message).toBe("The clip needs a name.");
    }
  });

  it("keys one trim job per range and name", () => {
    const row = assertTrimPayload({ shotId: "sht_1", assetId: "ast_1", name: "Rain", trimInMs: 0, trimOutMs: 400 });
    expect(row).toEqual({ shotId: "sht_1", assetId: "ast_1", name: "Rain", trimInMs: 0, trimOutMs: 400 });
    expect(trimIdempotencyKey(row)).toBe("trim:sht_1:0:400:Rain");
  });
});
