import { afterEach, describe, expect, it, vi } from "vitest";
import { providerPresets } from "../presets.js";
import { fakeCatalog } from "./catalog.js";

afterEach(() => { vi.unstubAllEnvs(); });

/** The pinned models of a provider that the demo lists no price for. */
const unpriced = (kind: "replicate" | "fal") => {
  const listed = new Map(fakeCatalog(kind).map((model) => [model.id, Object.keys(model.rates).length > 0]));
  return providerPresets().filter((pin) => pin.provider === kind && !listed.get(pin.id)).map((pin) => pin.role);
};

describe("prices in the demo", () => {
  for (const kind of ["replicate", "fal"] as const) {
    it(`a plan has one on ${kind}, and a model without one stays without, where people bring their own keys`, () => {
      const roles = unpriced(kind);
      expect(roles).not.toContain("planner");
      expect(roles.length).toBeGreaterThan(0);
    });

    it(`every model has one on ${kind} where people pay from a balance, since a call with no price is refused there`, () => {
      vi.stubEnv("RIFF_DEPLOYMENT", "online");
      expect([...new Set(unpriced(kind))]).toEqual([]);
    });
  }
});
