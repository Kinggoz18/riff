import { capabilitiesFromSchema, providerPresets, type BenchModel } from "@riff/core";
import { schemaForPin } from "@riff/core/testing";

/** The video models Riff's presets pin, with the prompt limit each one's stored schema lists. Read offline: no request is made. */
export function benchModels(only?: readonly string[]): BenchModel[] {
  const seen = new Map<string, BenchModel>();
  for (const pin of providerPresets()) {
    if (pin.role !== "videoPreview" && pin.role !== "videoFinal") continue;
    if (seen.has(pin.id) || (only?.length && !only.includes(pin.id))) continue;
    seen.set(pin.id, { id: pin.id, promptMax: capabilitiesFromSchema(schemaForPin(pin), pin.id).promptMax });
  }
  return [...seen.values()];
}
