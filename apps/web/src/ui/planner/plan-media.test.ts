import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queuePlanMedia, takePlanMedia, type PlanPicture } from "./plan-media";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
});
afterEach(() => vi.unstubAllGlobals());

const face: PlanPicture = { use: { source: { type: "asset", id: "asset_face" }, role: "identity", strength: 0.8 }, name: "Maya", thumb: "/api/media/asset_face?poster=1", assetId: "asset_face" };
const shop: PlanPicture = { use: { source: { type: "reference", id: "ref_shop" }, role: "scene", strength: 1 }, name: "The shop", thumb: null, assetId: null };

describe("pictures Home sends with a plan's idea", () => {
  it("go to Planner with that idea, once, with the film's shape", () => {
    queuePlanMedia("A short story.", { pictures: [face, shop], aspect: "9:16" });
    expect(takePlanMedia("A short story.")).toEqual({ pictures: [face, shop], aspect: "9:16" });
    expect(takePlanMedia("A short story.")).toBeNull();
  });

  it("never reach another idea, and are dropped once old", () => {
    queuePlanMedia("A short story.", { pictures: [face], aspect: null });
    expect(takePlanMedia("Another idea.")).toBeNull();
    // Read once: a later Planner with the right idea finds nothing left over.
    expect(takePlanMedia("A short story.")).toBeNull();
    const now = Date.now();
    queuePlanMedia("A short story.", { pictures: [face], aspect: null });
    expect(takePlanMedia("A short story.", now + 61_000)).toBeNull();
  });

  it("a start with nothing brought clears what an earlier one left", () => {
    queuePlanMedia("A short story.", { pictures: [face], aspect: null });
    queuePlanMedia("A short story.", { pictures: [], aspect: null });
    expect(takePlanMedia("A short story.")).toBeNull();
  });

  it("keeps only well-formed pictures and media links from storage", () => {
    store.set("riff.planner.media", JSON.stringify({ idea: "X", at: Date.now(), aspect: "5:1", pictures: [{ use: { nope: true } }, { ...face, thumb: "https://elsewhere.example/a.png" }] }));
    expect(takePlanMedia("X")).toEqual({ pictures: [{ ...face, thumb: null }], aspect: null });
  });
});
