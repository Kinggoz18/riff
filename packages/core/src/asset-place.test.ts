import { describe, expect, it } from "vitest";
import { jobPlace, jobSourceAsset } from "./asset-place.js";
import type { JobKind } from "./types.js";

const place = (kind: JobKind, payload: object) => { const at = jobPlace({ kind, payload }); return at && `${at.projectId} ${at.shotId ?? "-"} ${at.part}`; };
const shot = { projectId: "p", shotId: "s" };

describe("where a job's files belong", () => {
  it("is the shot, the cast or the joined film the job says it is for", () => {
    expect(place("video", { ...shot, quality: "preview" })).toBe("p s clip");
    expect(place("video", { ...shot, quality: "final" })).toBe("p s hd");
    expect(place("image", { ...shot, shotPicture: "first" })).toBe("p s start");
    expect(place("image", { ...shot, shotPicture: "end" })).toBe("p s end");
    expect(place("image", { castSheet: { projectId: "p", castId: "c" } })).toBe("p - cast");
    expect(place("edit", { op: "fix", take: { sourceJobId: "j", ...shot } })).toBe("p s clip");
    expect(place("edit", { op: "lipsync", planner: { ...shot, use: "lipsync", line: 0 } })).toBe("p s clip");
    expect(place("stitch", { projectId: "p", quality: "draft" })).toBe("p - film");
    expect(place("stitch", { projectId: "p", quality: "final" })).toBe("p - film-hd");
  });
  it("is no film for a take made in Create, which names only the project that was open, or for Riff's own work", () => {
    for (const [kind, payload] of [["video", { projectId: "p", shotId: null }], ["image", { projectId: "p" }], ["edit", { op: "fix", assetId: "a", take: { sourceJobId: "j", shotId: null, projectId: "p" } }], ["qa", shot], ["recast", { projectId: "p" }], ["plan", null]] as const) expect(place(kind, payload as object), kind).toBeNull();
  });
  it("another version of a file is made from the file it names", () => {
    expect(jobSourceAsset({ kind: "cutout", payload: { assetId: "a" } })).toBe("a");
    expect(jobSourceAsset({ kind: "video", payload: { assetId: "a" } })).toBeNull();
  });
});
