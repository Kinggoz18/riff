import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { queueEditStart, takeEditStart } from "./edit-start";

const store = new Map<string, string>();
beforeEach(() => {
  store.clear();
  vi.stubGlobal("sessionStorage", { getItem: (key: string) => store.get(key) ?? null, setItem: (key: string, value: string) => store.set(key, value), removeItem: (key: string) => store.delete(key) });
});
afterEach(() => vi.unstubAllGlobals());

const items = [{ assetId: "asset_a", name: "Beach", kind: "video" as const }, { assetId: "asset_b", name: "Sunset", kind: "image" as const }, { assetId: "asset_c", name: "Pier", kind: "video" as const }];

describe("clips and photos Home sends to a new edit", () => {
  it("reach that project's Editor once, in the order they were brought", () => {
    queueEditStart("project_new", items);
    expect(takeEditStart("project_new")).toEqual(items);
    expect(takeEditStart("project_new")).toBeNull();
  });

  it("wait for their own project, and are dropped once old", () => {
    queueEditStart("project_new", items);
    expect(takeEditStart("project_other")).toBeNull();
    expect(takeEditStart("project_new")).toEqual(items);
    queueEditStart("project_new", items);
    expect(takeEditStart("project_other", Date.now() + 61_000)).toBeNull();
    // An old start is cleared, so it never lands later by surprise.
    expect(store.size).toBe(0);
  });

  it("keeps only well-formed items", () => {
    store.set("riff.editor.start", JSON.stringify({ projectId: "p", at: Date.now(), items: [{ assetId: "", kind: "video" }, { assetId: "asset_x", kind: "audio" }, { assetId: "asset_y", kind: "image", name: "  " }] }));
    expect(takeEditStart("p")).toEqual([{ assetId: "asset_y", name: "Photo", kind: "image" }]);
  });
});
