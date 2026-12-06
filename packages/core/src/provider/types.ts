import type { ByteStream } from "../storage.js";
import type { BilledCost, IsoTime } from "../types.js";
import type { CatalogModel, Prediction, ProviderKind } from "./models.js";
import type { OpenApiSchema } from "./schema.js";

export type ProviderClient = {
  kind: ProviderKind;
  countModels(signal?: AbortSignal): Promise<number>;
  listModels(signal?: AbortSignal): Promise<CatalogModel[]>;
  searchModels(query: string, signal?: AbortSignal): Promise<CatalogModel[]>;
  getModel(id: string, signal?: AbortSignal): Promise<CatalogModel>;
  /** Listed prices as tariffs, by endpoint id. Only providers with a price list endpoint implement it. */
  listPrices?(ids: string[], signal?: AbortSignal): Promise<Record<string, Record<string, string>>>;
  getVersion(id: string, version: string, signal?: AbortSignal): Promise<{ id: string; schema: OpenApiSchema }>;
  submit(body: { version: string; input: Record<string, unknown>; model?: string; route?: "standard" | "visual"; idempotencyKey?: string; outputShape?: { durationSec: number } }, signal?: AbortSignal): Promise<Prediction>;
  getPrediction(predictionId: string, signal?: AbortSignal, urls?: Prediction["urls"] | null): Promise<Prediction>;
  cancelPrediction(predictionId: string, signal?: AbortSignal, urls?: Prediction["urls"] | null): Promise<void>;
  streamUrl(url: string, signal?: AbortSignal): Promise<{ contentType: string; body: ByteStream }>;
  /**
   * What the provider billed for finished predictions, by prediction id. Only a provider that reports what it charged after
   * the call implements it, and a client built with a key that may read the bill calls it (Fal: an admin key on the BILLING
   * preset, apart from the inference key). A prediction with no bill yet is left out. `since` is no later than the earliest
   * of the calls.
   */
  billedCosts?(predictionIds: string[], opts: { since: IsoTime }, signal?: AbortSignal): Promise<Record<string, BilledCost>>;
};
