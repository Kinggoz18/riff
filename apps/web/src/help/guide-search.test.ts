import { describe, expect, it } from "vitest";
import { matchesGuideQuery } from "./guide-search";

describe("guide search", () => {
  it("finds sections by title and body", () => {
    const stills = matchesGuideQuery("still");
    expect(stills.some((row) => row.section.id === "still")).toBe(true);
    const caps = matchesGuideQuery("call caps");
    expect(caps.some((row) => row.section.id === "caps")).toBe(true);
    expect(matchesGuideQuery("no-such-topic-xyz")).toEqual([]);
  });
});
