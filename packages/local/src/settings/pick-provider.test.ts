import { describe, expect, it } from "vitest";
import { BOTH_PROVIDERS_KEY, ONLINE, PROVIDER_TROUBLE_KEY, picksForTier, type SettingsBackend } from "@riff/core";
import { otherProviderFor, reachablePick, watchProviders } from "./pick-provider.js";
import { SettingsStore } from "./settings-store.js";

class MemoryBackend implements SettingsBackend {
  readonly values = new Map<string, unknown>();
  get(key: string): unknown { return this.values.get(key) ?? null; }
  set(key: string, value: unknown): void { this.values.set(key, value); }
}

const KLING = { fal: "fal:kling/v4.5-preview/image-to-video", replicate: "replicate:kwaivgi/kling-v4.5-preview" };
const ONLY = { fal: "fal:acme/fal-only", replicate: "replicate:acme/replicate-only" };
const pick = (value: string) => ({ provider: value.slice(0, value.indexOf(":")), id: value.slice(value.indexOf(":") + 1) });

/** A service on Fal whose Replicate list shares one model with it and has one of its own. */
function service(both = true) {
  const backend = new MemoryBackend();
  backend.set("activeProvider", "fal");
  backend.set("modelRoster", { roles: { videoPreview: [KLING.fal, ONLY.fal], image: ["fal:acme/image"] } });
  backend.set("modelRoster:replicate", { roles: { videoPreview: [KLING.replicate, ONLY.replicate], image: ["replicate:acme/image"] } });
  backend.set("modelRoles", { ...picksForTier("medium", "fal"), videoPreview: KLING.fal });
  backend.set("modelRoles:replicate", { ...picksForTier("medium", "replicate"), videoPreview: KLING.replicate });
  if (both) backend.set(BOTH_PROVIDERS_KEY, true);
  return { backend, settings: new SettingsStore(backend, ONLINE) };
}

describe("models of both providers in one list", () => {
  it("lists each name once, the main provider's first, and only where the service turned it on", () => {
    expect(service().settings.getOfferedRoster()?.roles.videoPreview).toEqual([KLING.fal, ONLY.fal, ONLY.replicate]);
    expect(service(false).settings.getOfferedRoster()?.roles.videoPreview).toEqual([KLING.fal, ONLY.fal]);
    // What may run on the main provider is still its own list.
    expect(service().settings.getModelRoster()?.roles.videoPreview).toEqual([KLING.fal, ONLY.fal]);
  });

  it("runs a pick on the provider that has it, and moves nothing else", () => {
    const { settings } = service();
    expect(otherProviderFor(settings, "videoPreview", pick(ONLY.replicate))).toBe("replicate");
    expect(otherProviderFor(settings, "videoPreview", pick(ONLY.fal))).toBeNull();
    expect(otherProviderFor(settings, "videoPreview", null)).toBeNull();
    // Not on that provider's list for this role: refused as any unlisted model is.
    expect(otherProviderFor(settings, "image", pick(ONLY.replicate))).toBeNull();
    expect(otherProviderFor(service(false).settings, "videoPreview", pick(ONLY.replicate))).toBeNull();
    const there = settings.onProvider("replicate");
    expect(there.getModelRoles().videoPreview).toBe(KLING.replicate);
    expect(there.activeChoices()?.provider).toBe("replicate");
  });

  it("does the same with the providers the other way round", () => {
    const { backend, settings } = service();
    backend.set("activeProvider", "replicate");
    expect(settings.getOfferedRoster()?.roles.videoPreview).toEqual([KLING.replicate, ONLY.replicate, ONLY.fal]);
    expect(otherProviderFor(settings, "videoPreview", pick(ONLY.fal))).toBe("fal");
    expect(otherProviderFor(settings, "videoPreview", pick(ONLY.replicate))).toBeNull();
    expect(settings.onProvider("fal").getModelRoles().videoPreview).toBe(KLING.fal);
  });
});

describe("a provider that stops answering", () => {
  const down = (backend: MemoryBackend, provider: "fal" | "replicate", until = Date.now() + 60_000) => backend.set(PROVIDER_TROUBLE_KEY, { ...(backend.get(PROVIDER_TROUBLE_KEY) as object ?? {}), [provider]: until });

  it("new work and picks go to the same model on the other one, and come back when its rest is over", () => {
    const { backend, settings } = service();
    expect(settings.getWorkingProvider()).toBe("fal");
    down(backend, "fal");
    expect(settings.getWorkingProvider()).toBe("replicate");
    expect(reachablePick(settings, "videoPreview", pick(KLING.fal))).toEqual(pick(KLING.replicate));
    // A model only that provider has cannot move: it is asked for as it was.
    expect(reachablePick(settings, "videoPreview", pick(ONLY.fal))).toEqual(pick(ONLY.fal));
    down(backend, "fal", Date.now() - 1);
    expect(settings.getWorkingProvider()).toBe("fal");
    expect(reachablePick(settings, "videoPreview", pick(KLING.fal))).toEqual(pick(KLING.fal));
  });

  it("moves nothing when neither answers, which is Riff's own connection, or where only one provider is offered", () => {
    const two = service(); down(two.backend, "fal"); down(two.backend, "replicate");
    expect(two.settings.getWorkingProvider()).toBe("fal");
    const one = service(false); down(one.backend, "fal");
    expect(one.settings.getWorkingProvider()).toBe("fal");
  });

  it("is told by the jobs themselves: three in a row with no answer, and one answer starts the count again", () => {
    const { backend, settings } = service();
    let now = Date.now();
    const hear = watchProviders(settings, () => now);
    hear("fal", false); hear("fal", false); hear("fal", true); hear("fal", false); hear("fal", false);
    expect(backend.get(PROVIDER_TROUBLE_KEY)).toBeNull();
    hear("fal", false);
    expect(settings.isDown("fal", now)).toBe(true);
    expect(settings.isDown("fal", now + 10 * 60_000 + 1)).toBe(false);
    // Three spread over a long time are three separate accidents.
    const slow = service(); const spread = watchProviders(slow.settings, () => now);
    for (let i = 0; i < 4; i++) { spread("replicate", false); now += 4 * 60_000; }
    expect(slow.settings.isDown("replicate", now)).toBe(false);
  });
});
