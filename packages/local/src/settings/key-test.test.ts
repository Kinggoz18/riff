import { describe, expect, it } from "vitest";
import { FAL_SCHEMA_SNAPSHOT, MODEL_ROLES, REPLICATE_SCHEMA_SNAPSHOT, RiffError, listedPresetId, parseRolePick, picksForTier, providerPresets, uniquePresetPins, type ProviderClient } from "@riff/core";
import { loadConnectedLists, testProviderClient, testProviderKey } from "./key-test.js";
import { DEFAULT_ROLES } from "./settings-store.js";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

const schema = {
  components: {
    schemas: {
      Input: { properties: { prompt: { type: "string" } }, required: ["prompt"] },
      Output: { properties: { text: { type: "string" } } },
    },
  },
};

function unused(): never {
  throw new Error("catalog walk");
}

function pinClient(kind: "replicate" | "fal", getVersion: ProviderClient["getVersion"]): ProviderClient {
  return {
    kind,
    countModels: unused,
    listModels: unused,
    searchModels: unused,
    getModel: unused,
    getVersion,
    submit: unused,
    getPrediction: unused,
    cancelPrediction: unused,
    streamUrl: unused,
  };
}

describe("test-key", () => {
  it("empty key asks to paste one", async () => {
    const result = await testProviderKey("   ", fetch);
    expect(result).toEqual({ ok: false, message: "Paste a key to continue.", hint: "" });
  });

  it("fills role lists from pins without fetch in tests", async () => {
    const calls: string[] = [];
    const fetchFn: typeof fetch = async (input) => {
      calls.push(String(input));
      return json({ detail: "no" }, 401);
    };
    const result = await testProviderKey("saved-key-value-xxxx", fetchFn);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.modelCount).toBeGreaterThan(0);
    expect(result.lists.videoPreview.length).toBeGreaterThan(0);
    expect(calls).toEqual([]);
  });

  // The demo's first run: both keys are typed as fake-token. Onboarding's Done waits until every role has a listed model.
  it("gives a fresh demo setup a listed model for every role, at every quality", async () => {
    let saved = { ...DEFAULT_ROLES };
    const result = await loadConnectedLists({
      getKey: (kind) => (kind === "replicate" || kind === "fal" ? "fake-token" : null),
      getRoles: () => saved,
      setRoles: (roles) => { saved = roles; },
      fetchFn: async () => {
        throw new Error("live call");
      },
    });
    expect(result.deadPins).toEqual([]);
    const listed = (role: (typeof MODEL_ROLES)[number], pick: string | undefined) => {
      const parsed = parseRolePick(pick ?? "");
      return Boolean(parsed && result.lists[role].some((option) => option.id === parsed.id && option.provider === parsed.provider));
    };
    expect(MODEL_ROLES.filter((role) => !listed(role, result.roles[role]))).toEqual([]);
    for (const tier of ["low", "medium", "high"] as const) {
      expect({ tier, unlisted: MODEL_ROLES.filter((role) => !listed(role, picksForTier(tier)[role])) }).toEqual({ tier, unlisted: [] });
    }
  });

  it("loads both saved providers", async () => {
    const result = await loadConnectedLists({
      getKey: (kind) => (kind === "replicate" || kind === "fal" ? "fake-token" : null),
      getRoles: () => ({ ...DEFAULT_ROLES }),
      setRoles: () => undefined,
      fetchFn: async () => {
        throw new Error("live call");
      },
    });
    expect(result.connected).toEqual(["replicate", "fal"]);
    expect(result.modelCount).toBeGreaterThan(0);
    expect(result.lists.image.length).toBeGreaterThan(0);
  });

  it("loads unique pins and skips catalog walks", async () => {
    const seen: string[] = [];
    const vision = {
      components: {
        schemas: {
          Input: { properties: { prompt: { type: "string" }, image_urls: { type: "array", items: { type: "string" } } }, required: ["prompt"] },
          Output: { properties: { output: { type: "string" } } },
        },
      },
    };
    const client = pinClient("fal", async (id, version) => {
      seen.push(`${id}:${version}`);
      return { id: version, schema: id.endsWith("/vision") ? vision : schema };
    });
    const fal = await testProviderClient(client, "fal");
    expect(fal.ok).toBe(true);
    if (!fal.ok) return;
    const byId = new Map<string, string>();
    for (const pin of uniquePresetPins().filter((row) => row.provider === "fal")) byId.set(pin.id, `${pin.id}:${pin.version}`);
    expect(seen.sort()).toEqual([...byId.values()].sort());
    expect(fal.modelCount).toBe(byId.size);
    expect(fal.lists.planner.map((row) => row.id)).toEqual([
      "fal-ai/any-llm:openai/gpt-oss-120b",
      "fal-ai/any-llm:deepseek/deepseek-v3.1-terminus",
      "fal-ai/any-llm:anthropic/claude-sonnet-4.5",
    ]);
    expect(fal.lists.qaVision.map((row) => row.name)).toEqual(["Qwen3-VL 30B", "Gemini 2.5 Flash", "Gemini 2.5 Pro"]);
    expect(fal.lists.describe.map((row) => row.id)).toEqual(fal.lists.qaVision.map((row) => row.id));
  });

  it("busy catalog asks to test again", async () => {
    const client = pinClient("fal", async () => {
      throw new RiffError("provider_rate_limited", "The model is busy.", "Wait a moment, then reshoot.", { retryable: true });
    });
    const result = await testProviderClient(client, "fal");
    expect(result).toEqual({
      ok: false,
      message: "The model list is busy.",
      hint: "Wait a moment, then test again.",
    });
  });
});


it("keeps connection wording specific to the key test", async () => {
  const { modelNetworkError } = await import("@riff/core");
  const client = pinClient("replicate", async () => { throw modelNetworkError({ cause: { code: "ENOTFOUND" } }); });
  expect(await testProviderClient(client, "replicate")).toEqual({ ok: false, message: "The key could not be checked.", hint: "Check your connection and test again." });
});


it("reports failed pin checks across every tier instead of only Medium", async () => {
  const failed = uniquePresetPins().find(pin => pin.provider === "replicate" && pin.tier === "low" && pin.role === "planner")!;
  const client = pinClient("replicate", async (id, version) => {
    if (id === failed.id) throw new RiffError("provider_unavailable", "Could not check model.", "Test again.");
    return { id: version, schema };
  });
  const result = await testProviderClient(client, "replicate");
  expect(result.ok).toBe(true);
  if (!result.ok) return;
  expect(result.deadPins).toContainEqual({ role: "planner", id: failed.id, provider: "replicate" });
  expect(new Set(result.deadPins.map(pin => `${pin.role}:${pin.provider}:${pin.id}`)).size).toBe(result.deadPins.length);
  expect(providerPresets().some(pin => pin.id === failed.id && pin.tier === "low")).toBe(true);
});


it("checks current model schemas instead of archived preset versions", async () => {
  const seen: string[] = [];
  const client = pinClient("replicate", async (id, version) => {
    seen.push(`${id}:${version}`);
    return { id: "current-version", schema };
  });
  const result = await testProviderClient(client, "replicate");
  expect(result.ok).toBe(true);
  const current = [...new Set(uniquePresetPins().filter(pin => pin.provider === "replicate").map(pin => pin.id))];
  expect(seen.sort()).toEqual(current.map(id => `${id}:${id}`).sort());
});

describe("every preset is offered in its role's list", () => {
  // Each pin answers with its recorded schema, as the provider would; Settings, Models lists a preset only when that schema
  // passes its role's check, so a preset missing here is one a person would have to type.
  const recorded = { replicate: REPLICATE_SCHEMA_SNAPSHOT, fal: FAL_SCHEMA_SNAPSHOT } as const;
  it.each(["replicate", "fal"] as const)("%s", async (kind) => {
    const client = pinClient(kind, async (id) => {
      const schema = (recorded[kind] as Record<string, unknown>)[id];
      if (!schema) throw new RiffError("provider_unavailable", "No recorded schema.", "");
      return { id: `${id}@recorded`, schema } as never;
    });
    const result = await testProviderClient(client, kind);
    if (!result.ok) throw new Error(result.message);
    const rows = providerPresets().filter((row) => row.provider === kind && (recorded[kind] as Record<string, unknown>)[row.id]);
    expect(rows.length).toBeGreaterThan(0);
    const missing = rows.filter((row) => !result.lists[row.role].some((option) => option.id === listedPresetId(row))).map((row) => `${row.role} ${row.id}`);
    expect(missing, "presets missing from their role's list").toEqual([]);
    expect(result.deadPins.filter((pin) => (recorded[kind] as Record<string, unknown>)[pin.id])).toEqual([]);
    if (kind === "replicate") expect(result.lists.music.map((option) => option.id)).toContain("stability-ai/stable-audio-2.5");
  });
});
