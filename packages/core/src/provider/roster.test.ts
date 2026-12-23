import { describe, expect, it } from "vitest";
import { assertCutoutPayload, cutoutPickIn } from "../jobs/cutout.js";
import { assertRosterAllows, joinRosters, parseModelRoster, rosterAllows, rosterCutout, rosterDefaults, rosterModels, rosterPicks } from "./roster.js";

const roster = parseModelRoster({
  roles: { image: ["fal:alibaba/qwen-image-3/text-to-image", " fal:google/nano-banana-2.1/edit ", "fal:alibaba/qwen-image-3/text-to-image", 7], speech: [] },
  cutout: { image: "fal:bria/rmbg-3", video: null },
})!;

describe("a service's model roster", () => {
  it("reads each role's models in order, default first, once each, and drops what is not a pick", () => {
    expect(rosterPicks(roster, "image")).toEqual(["fal:alibaba/qwen-image-3/text-to-image", "fal:google/nano-banana-2.1/edit"]);
    expect(rosterPicks(roster, "speech")).toBeNull();
    expect(rosterDefaults(roster)).toEqual({ image: "fal:alibaba/qwen-image-3/text-to-image" });
    expect(parseModelRoster(null)).toBeNull();
    expect(parseModelRoster({ roles: [] })).toBeNull();
  });

  it("gives a role's models as picks a route may move to, and nothing to keep to where it says nothing of the role", () => {
    expect(rosterModels(roster, "image")).toEqual([
      { provider: "fal", id: "alibaba/qwen-image-3/text-to-image", version: null },
      { provider: "fal", id: "google/nano-banana-2.1/edit", version: null },
    ]);
    expect(rosterModels(roster, "speech")).toBeNull();
    expect(rosterModels(null, "image")).toBeNull();
  });

  it("lets only its models run for a role it lists, and leaves every other role as Settings name it", () => {
    expect(rosterAllows(roster, "image", "fal:google/nano-banana-2.1/edit")).toBe(true);
    expect(rosterAllows(roster, "image", "replicate:bytedance/seedream-4.5")).toBe(false);
    expect(rosterAllows(roster, "image", "")).toBe(false);
    expect(rosterAllows(roster, "speech", "replicate:minimax/speech-02-turbo")).toBe(true);
    // The free app has no roster: everything listed may run.
    expect(rosterAllows(null, "image", "replicate:bytedance/seedream-4.5")).toBe(true);
    expect(() => assertRosterAllows(roster, "image", "replicate:bytedance/seedream-4.5")).toThrow("That image model isn't available here.");
    // The refusal names the role, never the model or who serves it.
    try {
      assertRosterAllows(roster, "image", "replicate:bytedance/seedream-4.5");
    } catch (e) {
      expect(String((e as Error).message)).not.toMatch(/seedream|replicate|fal/i);
    }
  });

  it("joins two providers' lists into one to pick from: each name once, the first's models and defaults as they were", () => {
    const other = parseModelRoster({ roles: { image: ["replicate:qwen/qwen-image-3", "replicate:bytedance/seedream-5-pro"], music: ["replicate:acme/music"] }, cutout: { image: "replicate:acme/cutout", video: null } })!;
    const nameOf = (pick: string) => pick.replace(/^.*?\/(?=qwen-image-3|seedream|nano)/, "").split("/")[0]!;
    const joined = joinRosters(roster, other, nameOf);
    expect(rosterPicks(joined, "image")).toEqual(["fal:alibaba/qwen-image-3/text-to-image", "fal:google/nano-banana-2.1/edit", "replicate:bytedance/seedream-5-pro"]);
    expect(rosterDefaults(joined)).toEqual(rosterDefaults(roster));
    // A role the main provider does not limit is not limited by the other, and background removal stays the main one's.
    expect(rosterPicks(joined, "music")).toBeNull();
    expect(joined.cutout).toEqual(roster.cutout);
  });

  it("chooses background removal: the roster's model, none where it offers none, else the provider's own", () => {
    expect(rosterCutout(roster, "image")).toEqual({ provider: "fal", id: "bria/rmbg-3" });
    expect(rosterCutout(roster, "video")).toBeNull();
    expect(rosterCutout(null, "image")).toBeUndefined();
    expect(cutoutPickIn(roster, "fal", "image")).toEqual({ provider: "fal", id: "bria/rmbg-3" });
    expect(cutoutPickIn(roster, "fal", "video")).toBeNull();
    expect(cutoutPickIn(null, "fal", "video")).toEqual({ provider: "fal", id: "fal-ai/birefnet/v2/video" });
    expect(cutoutPickIn(parseModelRoster({ roles: {} }), "replicate", "image")).toEqual({ provider: "replicate", id: "bria/remove-background" });
  });

  it("runs a queued cutout on the roster's model, never on one the payload names", () => {
    expect(assertCutoutPayload({ assetId: "a", provider: "fal", modelId: "evil/model" }, roster).modelId).toBe("bria/rmbg-3");
    expect(assertCutoutPayload({ assetId: "a", provider: "fal", modelId: "evil/model" }).modelId).toBe("fal-ai/birefnet/v2");
    // A roster model on another provider does not apply to this one.
    expect(assertCutoutPayload({ assetId: "a", provider: "replicate" }, roster).modelId).toBe("bria/remove-background");
    // Offered none: a clip queued before the model was turned off is refused when it runs.
    expect(() => assertCutoutPayload({ assetId: "a", provider: "fal", media: "video" }, roster)).toThrow("Removing the background from clips isn't available here.");
  });
});

describe("a model split by what a clip starts from", () => {
  it("is on the list by either endpoint, so a take made on the other can be made again", () => {
    const listed = parseModelRoster({ roles: { videoPreview: ["fal:kling/v4.5-preview/image-to-video"], videoFinal: ["fal:kling/v4.5-preview/text-to-video"] } });
    for (const role of ["videoPreview", "videoFinal"] as const) {
      expect(rosterAllows(listed, role, "fal:kling/v4.5-preview/image-to-video"), role).toBe(true);
      expect(rosterAllows(listed, role, "fal:kling/v4.5-preview/text-to-video"), role).toBe(true);
      expect(rosterAllows(listed, role, "fal:kling/v4.0/text-to-video"), role).toBe(false);
      // The other provider's copy is another model.
      expect(rosterAllows(listed, role, "replicate:kling/v4.5-preview/text-to-video"), role).toBe(false);
    }
  });
});
