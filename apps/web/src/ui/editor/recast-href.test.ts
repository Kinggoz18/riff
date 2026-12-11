import { expect, it } from "vitest";
import { recastHref } from "./recast-href";

const clip = { id: "clip_1", assetId: "ast_1", title: "Run", durationMs: 42_000, trimInMs: 0, trimOutMs: null };

it("sends a whole clip as it is", () => {
  expect(recastHref(clip)).toBe("/recast?clip=ast_1&name=Run&dur=42&after=clip_1");
});

it("sends a trimmed clip's In and Out, so Recast gets the part the Editor shows", () => {
  const query = new URL(recastHref({ ...clip, trimInMs: 4_000, trimOutMs: 26_500 }), "http://x").searchParams;
  expect({ in: query.get("in"), out: query.get("out"), clip: query.get("clip") }).toEqual({ in: "4000", out: "26500", clip: "ast_1" });
  expect(new URL(recastHref({ ...clip, trimOutMs: 30_000 }), "http://x").searchParams.get("out")).toBe("30000");
});
