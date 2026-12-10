import type { ByteStream } from "../storage.js";
import type { BilledCost, IsoTime } from "../types.js";
import type { CatalogModel, Prediction, ProviderKind } from "./models.js";
import type { OpenApiSchema } from "./schema.js";

export type SubmitBody = { version: string; input: Record<string, unknown>; model?: string; route?: "standard" | "visual"; idempotencyKey?: string; outputShape?: { durationSec: number } };

export type ProviderClient = {
  kind: ProviderKind;
  countModels(signal?: AbortSignal): Promise<number>;
  listModels(signal?: AbortSignal): Promise<CatalogModel[]>;
  searchModels(query: string, signal?: AbortSignal): Promise<CatalogModel[]>;
  getModel(id: string, signal?: AbortSignal): Promise<CatalogModel>;
  /** Listed prices as tariffs, by endpoint id. Only providers with a price list endpoint implement it. */
  listPrices?(ids: string[], signal?: AbortSignal): Promise<Record<string, Record<string, string>>>;
  getVersion(id: string, version: string, signal?: AbortSignal): Promise<{ id: string; schema: OpenApiSchema }>;
  submit(body: SubmitBody, signal?: AbortSignal): Promise<Prediction>;
  /**
   * The prediction a submit like this one already made, created no earlier than `since`, or null when there is none.
   * Predictions in `skip` (ones other calls already hold) are passed over. Only a provider that does not honour
   * `Idempotency-Key` implements it (Replicate): a submit whose answer was lost looks here before it is sent again, so one
   * call is never run, and billed, twice.
   */
  findSubmitted?(body: SubmitBody, opts: { since: IsoTime; skip?: ReadonlySet<string> }, signal?: AbortSignal): Promise<Prediction | null>;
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
