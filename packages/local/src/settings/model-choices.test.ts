import { describe, expect, it } from "vitest";
import { LOCAL, ONLINE, picksForTier, type Deployment } from "@riff/core";
import { SettingsStore } from "./settings-store.js";
import { modelsFor, modelsLine, ownPick, pickModel, standingModel } from "./model-choices.js";

/** Settings kept in memory, with a key saved for the providers named. */
function env(opts: { deployment?: Deployment; keys?: string[]; settings?: Record<string, unknown> } = {}) {
  const rows = new Map<string, unknown>(Object.entries({ modelRoles: picksForTier("medium"), ...opts.settings }));
  const settings = new SettingsStore({ get: (key: string) => rows.get(key), set: (key: string, value: unknown) => { rows.set(key, value); } } as never, opts.deployment ?? LOCAL);
  const keys = opts.keys ?? ["fal", "replicate"];
  return { settings, secrets: { last4: (kind: string) => (keys.includes(kind) ? "1234" : null) } } as unknown as Parameters<typeof pickModel>[0];
}

describe("the models an app may ask for by name", () => {
  it("are the ones the screens list: only where there is a key, and only what a service offers", () => {
    expect(modelsFor(env(), "videoPreview").map((row) => row.name)).toEqual(expect.arrayContaining(["Wan 3.0 · Fal", "Kling 4.5 · Fal", "Kling 4.5 · Replicate"]));
    expect(modelsFor(env({ keys: ["replicate"] }), "videoPreview").every((row) => row.value.startsWith("replicate:"))).toBe(true);
    const offered = env({ deployment: ONLINE, settings: { modelRoster: { roles: { videoPreview: ["fal:alibaba/wan-3.0/reference-to-video", "fal:kling/v4.5-preview/image-to-video"] } } } });
    // Where providers are not named, a model has its name alone, once.
    expect(modelsFor(offered, "videoPreview").map((row) => row.name).sort()).toEqual(["Kling 4.5", "Wan 3.0"]);
    expect(modelsLine(offered, "videoPreview")).toBe("Low: Wan 3.0. Medium: Wan 3.0. High: Kling 4.5.");
    expect(() => pickModel(offered, "videoPreview", { model: "Seedance 2.0 Fast" })).toThrow(/Seedance 2\.0 Fast/);
  });

  it("are found however the name is written, on the provider that work runs on now", () => {
    for (const model of ["Kling 4.5", "kling-4.5", "KLING 4.5 · Fal", "fal:kling/v4.5-preview/image-to-video"]) expect(pickModel(env(), "videoPreview", { model }), model).toEqual({ provider: "fal", id: "kling/v4.5-preview/image-to-video" });
    const onReplicate = env({ settings: { modelRoles: { ...picksForTier("medium"), videoPreview: "replicate:kwaivgi/kling-v4.0" } } });
    expect(pickModel(onReplicate, "videoPreview", { model: "Kling 4.5" })).toEqual({ provider: "replicate", id: "kwaivgi/kling-v4.5-preview" });
    expect(pickModel(onReplicate, "videoPreview", { model: "Kling 4.5 · Fal" })).toEqual({ provider: "fal", id: "kling/v4.5-preview/image-to-video" });
  });

  it("follow a quality level the way the Quality choice does, keeping the model in use where it is on that level", () => {
    const now = env();
    expect(standingModel(now, "videoPreview")).toBe("Wan 3.0 · Fal");
    expect(pickModel(now, "videoPreview", { quality: "medium" })).toEqual({ provider: "fal", id: "alibaba/wan-3.0/reference-to-video" });
    expect(pickModel(now, "videoPreview", { quality: "high" })).toEqual({ provider: "fal", id: "bytedance/seedance-2.0/fast/reference-to-video" });
    expect(pickModel(now, "videoPreview", {})).toBeNull();
    // A pick that is what the work runs on anyway is not kept, so the work follows a later change of it.
    expect(ownPick({ provider: "fal", id: "alibaba/wan-3.0/reference-to-video" }, "fal:alibaba/wan-3.0/reference-to-video")).toBeNull();
  });
});
