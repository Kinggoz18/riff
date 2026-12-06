import { describe, expect, it } from "vitest";
import { createFakeProvider } from "./fake/adapter.js";
import { providerPresets } from "./presets.js";
import { MODEL_ROLES } from "./roles.js";
import { resolveVideoModel, type VideoNeed } from "./video-route.js";

const EDIT_ROLES = ["videoEdit", "sfx", "speech", "lipSync"] as const;
const need: VideoNeed = { visual: { identity: [] }, quality: "draft", resolution: "480p", durationSec: 4 } as unknown as VideoNeed;

describe("generative edit roles", () => {
  it("are model roles with a pin on both providers at every quality", () => {
    for (const role of EDIT_ROLES) {
      expect(MODEL_ROLES).toContain(role);
      for (const provider of ["replicate", "fal"] as const) for (const tier of ["low", "medium", "high"] as const) {
        expect(providerPresets().some(p => p.role === role && p.provider === provider && p.tier === tier), `${role} ${provider} ${tier}`).toBe(true);
      }
    }
  });
  it("add no pin to a video role, so Recast and Create fallback never see them", () => {
    const editIds = new Set(providerPresets().filter(p => (EDIT_ROLES as readonly string[]).includes(p.role)).map(p => p.id));
    const videoPins = providerPresets().filter(p => p.role === "videoPreview" || p.role === "videoFinal");
    expect(videoPins.length).toBeGreaterThan(0);
    for (const pin of videoPins) expect(editIds.has(pin.id), pin.id).toBe(false);
  });
  it("resolveVideoModel never returns one, even when every video pin is rejected or blocked", async () => {
    const editIds = new Set(providerPresets().filter(p => (EDIT_ROLES as readonly string[]).includes(p.role)).map(p => p.id));
    for (const kind of ["replicate", "fal"] as const) {
      const client = createFakeProvider({ kind });
      for (const pin of providerPresets().filter(p => p.provider === kind && (p.role === "videoPreview" || p.role === "videoFinal"))) {
        const model = await client.getModel(pin.id);
        for (const rejectedIds of [undefined, [pin.id]]) {
          const out = await resolveVideoModel({ client, pick: { provider: kind, id: pin.id, version: null }, model, need, rejectedIds }).catch(() => null);
          if (out) expect(editIds.has(out.pick.id), `${pin.id} -> ${out.pick.id}`).toBe(false);
        }
      }
    }
  });
});
