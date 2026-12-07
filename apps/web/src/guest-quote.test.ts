import { describe, expect, it } from "vitest";
import { GUEST, guestQuote } from "./guest-quote";

describe("a guest's price question", () => {
  it("is answered only where guests may look around, and only when it names no one's own work", () => {
    expect(guestQuote({}, "browse")).toBe(true);
    expect(guestQuote({ references: [], shotIds: [], castIds: [] }, "browse")).toBe(true);
    // The free app has no guests: every question needs the person.
    expect(guestQuote({}, "none")).toBe(false);
    for (const named of [{ projectId: "prj_1" }, { jobId: "job_1" }, { shotIds: ["sht_1"] }, { startImageAssetId: "ast_1" }, { lastImageAssetId: "ast_1" }, { sourceAssetId: "ast_1" }, { motionGuideAssetId: "ast_1" }, { references: [{ source: { type: "asset", id: "ast_1" } }] }, { castIds: ["cast_1"] }]) {
      expect(guestQuote(named, "browse"), JSON.stringify(named)).toBe(false);
    }
  });

  it("is asked as no one, who owns nothing", () => {
    expect(GUEST.id).not.toMatch(/^(acc|usr)_/);
  });
});
