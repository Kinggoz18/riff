import { describe, expect, it } from "vitest";
import { falListedRates, falTariff, replicateListedRates } from "../provider/listed-prices.js";
import { presetFor, uniquePresetPins } from "../provider/presets.js";
import { estimate, lineCost, listedRateFromRaw } from "./estimate.js";

/** A model that costs money is never priced at nothing: it has a price above 0, or none at all, which the app says. */
const SOUND_ROLES = new Set(["speech", "sfx", "lipSync", "music"]);
const ratesOf = (provider: string, id: string) => (provider === "replicate" ? replicateListedRates(id) : falListedRates(id));
// Replicate's ElevenLabs Music publishes no price Riff can read, so the free app says it has none; every other pin has one.
const UNPRICED = new Set(["replicate elevenlabs/music"]);

describe("sound models are never priced as free", () => {
  const pins = uniquePresetPins().filter((pin) => SOUND_ROLES.has(pin.role));

  it.each(pins.map((pin) => [`${pin.provider} ${pin.role} ${pin.id}`, pin] as const))("%s", (name, pin) => {
    const rate = listedRateFromRaw(pin.id, ratesOf(pin.provider, pin.id));
    if (UNPRICED.has(`${pin.provider} ${pin.id}`)) { expect(rate.microUsd).toBeNull(); return; }
    expect(rate.microUsd, `${name} has a listed price`).not.toBeNull();
    // A short line of 58 characters, or a 6-second clip: the smallest everyday call still costs something.
    const units = rate.unit === "character" ? 58 : rate.unit === "second" ? 6 : 1;
    expect(lineCost(rate, units)!).toBeGreaterThan(0);
  });

  it("covers speech on both providers", () => {
    expect(pins.filter((pin) => pin.role === "speech").map((pin) => pin.provider).sort()).toEqual(["fal", "replicate"]);
  });
});

describe("voices billed by the character", () => {
  it("MiniMax's price per million input tokens is a price per character, so a 58-character line costs $0.00348", () => {
    const rate = listedRateFromRaw("minimax/speech-02-turbo", replicateListedRates("minimax/speech-02-turbo"));
    expect(rate).toMatchObject({ unit: "character", microUsd: 60 });
    expect(lineCost(rate, 58)).toBe(3480);
  });

  it("the default voice on each provider prices a real 58-character line above 0, as the sheet shows it", () => {
    const line = "Somewhere inside the glass, a storm remembers how to wake.";
    expect(line).toHaveLength(58);
    const shown = (provider: "replicate" | "fal") => {
      const pin = presetFor("speech", provider)!;
      const rates = { [pin.id]: listedRateFromRaw(pin.id, ratesOf(provider, pin.id)) };
      return { id: pin.id, oneTake: estimate({ kind: "edit", model: pin.id, durationSec: 0, perRun: true, characters: line.length }, rates).oneTake };
    };
    // Replicate's default is MiniMax at $60 a million input tokens, one to a character: $0.00348.
    expect(shown("replicate")).toEqual({ id: "minimax/speech-02-turbo", oneTake: 3480 });
    // fal's default is ElevenLabs at $0.05 for 1,000 characters: $0.0029.
    expect(shown("fal")).toEqual({ id: "fal-ai/elevenlabs/tts/turbo-v2.5", oneTake: 2900 });
  });

  it("ElevenLabs on fal is $0.05 for 1,000 characters", () => {
    expect(lineCost(listedRateFromRaw("fal-ai/elevenlabs/tts/turbo-v2.5", falListedRates("fal-ai/elevenlabs/tts/turbo-v2.5")), 1000)).toBe(50_000);
  });

  it("reads fal's price list for a number of characters", () => {
    for (const unit of ["1000 characters", "1k characters", "1,000 characters"]) expect(falTariff({ endpointId: "x", unitPrice: 0.05, unit, currency: "USD" })).toEqual({ usd_per_character: "0.00005" });
    expect(falTariff({ endpointId: "x", unitPrice: 0.0001, unit: "character", currency: "USD" })).toEqual({ usd_per_character: "0.0001" });
  });

  it("the Editor's voiceover estimate follows its words", () => {
    const rates = { "minimax/speech-02-turbo": listedRateFromRaw("minimax/speech-02-turbo", { usd_per_million_input_tokens: "60" }) };
    const at = (characters?: number) => estimate({ kind: "edit", model: "minimax/speech-02-turbo", durationSec: 0, perRun: true, ...(characters ? { characters } : {}) }, rates).oneTake;
    expect(at(58)).toBe(3480);
    expect(at(1000)).toBe(60_000);
    expect(at()).toBe(60);
  });
});
