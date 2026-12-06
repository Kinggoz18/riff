import { describe, expect, it } from "vitest";
import { isRiffError } from "../errors.js";
import { assertQaPayload, emptyQaPayload, qaIdempotencyKey, QA_RECAST_SCORE_SYSTEM, QA_SCORE_SYSTEM } from "./qa.js";

describe("qa payload", () => {
  it("rejects a missing clip", () => {
    expect(() => assertQaPayload(emptyQaPayload())).toThrow();
    try {
      assertQaPayload({ generationId: "gen_1", assetId: "", sourceJobId: "job_1" });
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
    }
  });

  it("keys one score per generation and take", () => {
    expect(QA_RECAST_SCORE_SYSTEM).toContain("body, wardrobe, materials and proportions");
    expect(QA_RECAST_SCORE_SYSTEM).not.toBe(QA_SCORE_SYSTEM);
    expect(qaIdempotencyKey("gen_1", 1)).toBe("qa:gen_1:1");
    expect(qaIdempotencyKey("gen_1", 2)).toBe("qa:gen_1:2");
    const row = assertQaPayload({
      generationId: "gen_1",
      assetId: "ast_1",
      sourceJobId: "job_1",
      take: 2,
      shotId: "sht_1",
    });
    expect(row).toEqual({
      generationId: "gen_1",
      assetId: "ast_1",
      sourceJobId: "job_1",
      take: 2,
      shotId: "sht_1",
    });
  });
});
