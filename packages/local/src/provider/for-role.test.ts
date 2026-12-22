import { describe, expect, it } from "vitest";
import { capabilitiesFromSchema, capableModel, invalidInput, isRiffError, MODEL_ROLES, type CatalogModel, type ModelRole, type ProviderClient, type RolePick } from "@riff/core";
import { schemaForRole } from "@riff/core/testing";
import { capablePick, clientForRole } from "./for-role.js";

const empty = Object.fromEntries(MODEL_ROLES.map((r) => [r, ""])) as Record<ModelRole, string>;

describe("clientForRole", () => {
  it("uses the role's provider key and never the other one", () => {
    const { pick, client } = clientForRole({
      roles: { ...empty, videoPreview: "fal:alibaba/wan-3.0/text-to-video" },
      role: "videoPreview",
      getKey: (kind) => (kind === "fal" ? "fal-secret" : "rep-secret"),
    });
    expect(pick.provider).toBe("fal");
    expect(pick.id).toBe("alibaba/wan-3.0/text-to-video");
    expect(client.kind).toBe("fal");
  });

  it("stops when the chosen provider has no key", () => {
    try {
      clientForRole({
        roles: { ...empty, videoPreview: "fal:alibaba/wan-3.0/text-to-video" },
        role: "videoPreview",
        getKey: (kind) => (kind === "replicate" ? "rep-secret" : null),
      });
      throw new Error("expected throw");
    } catch (e) {
      expect(isRiffError(e, "invalid_input")).toBe(true);
      if (isRiffError(e)) expect(e.message).toMatch(/Fal key/);
    }
  });
});

describe("a retired model is replaced by one that does the same job, by its schema", () => {
  // What each schema takes and returns, as the catalog reads it: a clip in and a sound out makes effects; words in and a
  // sound out is speech; a clip and a sound in and a clip out is lip sync.
  const does: Partial<Record<ModelRole, Record<string, boolean>>> = {
    sfx: { videoIn: true, videoOut: false, imageOut: false, textOut: false, audioIn: false },
    speech: { videoIn: false, imageIn: false, imagesIn: false, audioIn: false, videoOut: false, imageOut: false, textOut: false },
    lipSync: { videoIn: true, audioIn: true, videoOut: true },
  };
  const model = (id: string, role: ModelRole): CatalogModel => ({ id, name: id, description: "", schema: schemaForRole(role), caps: { ...capabilitiesFromSchema(schemaForRole(role), id), ...does[role] }, rates: {}, versionId: null }) as unknown as CatalogModel;
  // A catalog of models with names that say nothing: only their schemas tell what each does.
  const catalog = [model("vendor/alpha", "speech"), model("vendor/beta", "lipSync"), model("vendor/gamma", "sfx"), model("vendor/delta", "sfx")];
  const client = (listed: readonly string[]): ProviderClient => ({
    getModel: async (id: string) => { if (!listed.includes(id)) throw invalidInput("That model is not listed.", "Pick another model in Settings."); return catalog.find((row) => row.id === id) ?? model(id, "sfx"); },
    searchModels: async () => catalog,
  }) as unknown as ProviderClient;
  const pick = { provider: "fal", id: "old/effects-v1", version: null } as RolePick;

  it("chooses by what the schema takes and returns, never by name", () => {
    expect(capableModel(catalog, "sfx", "old/effects-v1")?.id).toBe("vendor/gamma");
    expect(capableModel(catalog, "sfx", "vendor/gamma")?.id).toBe("vendor/delta");
    expect(capableModel(catalog, "lipSync", "x")?.id).toBe("vendor/beta");
    expect(capableModel(catalog, "upscale", "x")).toBeNull();
  });
  it("keeps the Settings pick while its provider lists it, and replaces it the day it is gone", async () => {
    expect(await capablePick({ pick, role: "sfx", getKey: () => "k", client: client(["old/effects-v1"]) })).toEqual({ pick, replaced: null });
    expect(await capablePick({ pick, role: "sfx", getKey: () => "k", client: client([]) })).toEqual({ pick: { provider: "fal", id: "vendor/gamma", version: null }, replaced: "old/effects-v1" });
  });
  it("a retired pick goes to the app's default for that role while it is listed", async () => {
    const gone = { provider: "fal", id: "fal-ai/luma-dream-machine/ray-2/modify", version: null } as RolePick;
    const result = await capablePick({ pick: gone, role: "videoEdit", getKey: () => "k", client: client(["luma/agent/ray/v3.2/video-to-video"]) });
    expect(result).toEqual({ pick: { provider: "fal", id: "luma/agent/ray/v3.2/video-to-video", version: null }, replaced: gone.id });
  });
  it("where a service lists the models, only another on its list takes over", async () => {
    const offered = (...ids: string[]) => ids.map((id) => ({ provider: "fal", id, version: null }) as RolePick);
    const listed = client(["vendor/delta"]);
    expect(await capablePick({ pick, role: "sfx", getKey: () => "k", client: listed, offered: offered(pick.id, "vendor/delta") })).toEqual({ pick: { provider: "fal", id: "vendor/delta", version: null }, replaced: pick.id });
    // Nothing else on its list: the step stays on the model that is gone, and says so when it runs.
    expect(await capablePick({ pick, role: "sfx", getKey: () => "k", client: listed, offered: offered(pick.id) })).toEqual({ pick, replaced: null });
  });
  it("with nothing in the catalog that does the job, the pick stands and the step says so when it runs", async () => {
    const none = { getModel: async () => { throw invalidInput("That model is not listed.", "Pick another model in Settings."); }, searchModels: async () => [model("vendor/alpha", "speech")] } as unknown as ProviderClient;
    expect(await capablePick({ pick, role: "sfx", getKey: () => "k", client: none })).toEqual({ pick, replaced: null });
  });
});
