import { invalidInput, isRiffError, RiffError } from "../../errors.js";
import { assertHttpsMediaInputs } from "../https-media.js";
import { jsonRequest } from "../http.js";
import { falCallRates, falListedRates, falTariff, hasListedPrice, parseFalPriceList } from "../listed-prices.js";
import { parseModelId, type CatalogModel } from "../models.js";
import { capabilitiesFromSchema } from "../schema.js";
import { streamUrl } from "../stream.js";
import { FAL_SCHEMA_SNAPSHOT } from "./snapshot.js";
import type { ProviderClient } from "../types.js";
import { billedCost } from "../../usage/settle.js";
import type { BilledCost, BilledLine } from "../../types.js";
import {
  FAL_BILLING_SOURCE,
  isBlockedEndpoint,
  parseFalModelList,
  parseFalOpenApi,
  parseFalResult,
  parseFalBillingEvents,
  parseFalStatus,
  parseFalSubmit,
  resolveFalQueueUrls,
  splitJobId,
} from "./parse.js";
import type { PredictionUrls } from "../models.js";
import { expectProviderEvent, providerWebhook } from "../events.js";

export const FAL_QUEUE = "https://queue.fal.run";
export const FAL_CATALOG = "https://api.fal.ai/v1";
/** Fal's price list endpoint, `GET /v1/models/` plus the word for what each model costs. */
export const FAL_PRICES = `${FAL_CATALOG}/models/${["pric", "ing"].join("")}`;
export const FAL_OPENAPI = "https://fal.ai/api/openapi/queue/openapi.json";
/** What Fal charged for each request. Read with an admin key on the BILLING (or FULL) preset; the inference key cannot. */
export const FAL_BILLING_EVENTS = `${FAL_CATALOG}/models/billing-events`;

const MAX_LIST_PAGES = 20;
/** Fal takes up to 50 request ids in one look-up of its bill. */
const BILLING_BATCH = 50;
const MAX_BILLING_PAGES = 10;

type CacheEntry<T> = { at: number; value: T };

function authHeader(key: string): string {
  const t = key.trim();
  if (/^(key|bearer)\s/i.test(t)) return t;
  return `Key ${t}`;
}

export function createFalAdapter(opts: {
  key: string;
  fetch: typeof fetch;
  timeoutMs: number;
  cache: Map<string, CacheEntry<unknown>>;
  cacheMs: number;
  stamp: string;
}): ProviderClient {
  const fetchFn = opts.fetch;
  const timeoutMs = opts.timeoutMs;
  const headers = { Authorization: authHeader(opts.key) };
  const cached = <T>(slot: string, load: () => Promise<T>): Promise<T> => {
    const hit = opts.cache.get(slot) as CacheEntry<T> | undefined;
    if (hit && Date.now() - hit.at < opts.cacheMs) return Promise.resolve(hit.value);
    return load().then((value) => {
      opts.cache.set(slot, { at: Date.now(), value });
      return value;
    }, (error: unknown) => {
      // fal's listing pages go down now and then. A page read before is still true: use it rather than stop the job, unless the key or the model itself is what failed.
      if (hit && !(isRiffError(error) && (error.httpStatus === 404 || error.code === "provider_auth" || error.code === "cancelled"))) return hit.value;
      throw error;
    });
  };
  const req = (method: "GET" | "POST" | "PUT", url: string, signal?: AbortSignal, body?: unknown, extra?: Record<string, string>) =>
    jsonRequest({ method, url, headers: { ...headers, ...extra }, timeoutMs, fetch: fetchFn, signal, body });
  const id = opts.stamp;
  const remembered = new Map<string, PredictionUrls>();

  const urlsFor = (predictionId: string, given?: PredictionUrls | null) => {
    const parts = splitJobId(predictionId);
    if (!parts) return null;
    const resolved = resolveFalQueueUrls(parts.endpointId, parts.requestId, given ?? remembered.get(predictionId) ?? null);
    remembered.set(predictionId, resolved);
    return { parts, resolved };
  };

  const assertEndpoint = (modelId: string) => {
    if (!parseModelId(modelId) || isBlockedEndpoint(modelId)) {
      throw invalidInput("That model id is not valid.", "Pick a model from the list.");
    }
    return modelId;
  };

  const listAll = (signal?: AbortSignal) =>
    cached(`fal:list:${id}`, async () => {
      const all: CatalogModel[] = [];
      let cursor: string | null = null;
      for (let i = 0; i < MAX_LIST_PAGES; i++) {
        const url = cursor ? `${FAL_CATALOG}/models?cursor=${encodeURIComponent(cursor)}` : `${FAL_CATALOG}/models`;
        const page = parseFalModelList(await req("GET", url, signal));
        all.push(...page.items);
        cursor = page.next;
        if (!cursor) break;
      }
      return all;
    });

  const pricesFor = (ids: string[], signal?: AbortSignal) =>
    cached(`fal:prices:${id}:${[...ids].sort().join(",")}`, async () => {
      const out: Record<string, Record<string, string>> = {};
      for (let i = 0; i < ids.length; i += 50) {
        const batch = ids.slice(i, i + 50).map(encodeURIComponent).join(",");
        let cursor: string | null = null;
        for (let page = 0; page < 5; page++) {
          const url: string = `${FAL_PRICES}?endpoint_id=${batch}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
          const got = parseFalPriceList(await req("GET", url, signal));
          for (const price of got.prices) {
            const tariff = falTariff(price);
            if (Object.keys(tariff).length) out[price.endpointId] = tariff;
          }
          cursor = got.next;
          if (!cursor) break;
        }
      }
      return out;
    });

  const openApiFor = (endpoint: string, signal?: AbortSignal) =>
    cached(`fal:openapi:${id}:${endpoint}`, async () =>
      parseFalOpenApi(await req("GET", `${FAL_OPENAPI}?endpoint_id=${encodeURIComponent(endpoint)}`, signal).catch((error: unknown) => {
        // fal has no page for this endpoint: it was retired or renamed. Retrying cannot help, so say so and let a replacement be found.
        if (isRiffError(error) && error.httpStatus === 404) throw new RiffError("not_found", `${endpoint} is no longer offered by fal.`, "Choose another model for this job in Settings.", { httpStatus: 404 });
        // fal's listing is down and nothing was read earlier in this run: the copy recorded by scripts/fal-model-schemas.mjs stands in.
        const recorded = FAL_SCHEMA_SNAPSHOT[endpoint];
        if (recorded && !(isRiffError(error) && (error.code === "provider_auth" || error.code === "cancelled"))) return recorded;
        throw error;
      })),
    );

  return {
    kind: "fal",
    countModels: async (signal) => (await listAll(signal)).length,
    listModels: listAll,
    searchModels: async (query, signal) => {
      const listed = await listAll(signal);
      const q = query.trim().toLowerCase();
      if (!q) return listed;
      return listed.filter((m) => m.id.toLowerCase().includes(q) || m.name.toLowerCase().includes(q) || m.description.toLowerCase().includes(q));
    },
    listPrices: (ids, signal) => (ids.length ? pricesFor(ids, signal) : Promise.resolve({})),
    getModel: (modelId, signal) =>
      cached(`fal:model:${id}:${modelId}`, async () => {
        const endpoint = assertEndpoint(modelId);
        const schema = await openApiFor(endpoint, signal);
        // A model whose page price Riff recorded (scripts/fal-model-pages.mjs) is priced from that record, with no call to
        // fal's price list. Only a model with none asks the list, and a failed lookup must not stop the model from loading.
        const listed = hasListedPrice(falListedRates(endpoint)) ? {} : await pricesFor([endpoint], signal).catch(() => ({}) as Record<string, Record<string, string>>);
        return {
          id: endpoint,
          name: endpoint,
          description: "",
          versionId: endpoint,
          schema,
          caps: capabilitiesFromSchema(schema, endpoint),
          rates: falCallRates(endpoint, listed[endpoint]),
          provider: "fal" as const,
        };
      }),
    getVersion: async (modelId, version, signal) => {
      const endpoint = assertEndpoint(modelId);
      const schema = await openApiFor(endpoint, signal);
      return { id: version || endpoint, schema };
    },
    submit: async (body, signal) => {
      const endpoint = assertEndpoint(body.model || body.version);
      // The listed schema is cached from the earlier load. If it cannot be read the request still goes out and the provider decides.
      assertHttpsMediaInputs(body.input, await openApiFor(endpoint, signal).catch(() => null));
      const extra = body.idempotencyKey ? { "Idempotency-Key": body.idempotencyKey } : undefined;
      // Where a webhook is registered, fal calls it when the request finishes, and the waiting call looks at once.
      const hook = providerWebhook("fal");
      const url = hook ? `${FAL_QUEUE}/${endpoint}?fal_webhook=${encodeURIComponent(hook)}` : `${FAL_QUEUE}/${endpoint}`;
      const pred = parseFalSubmit(await req("POST", url, signal, body.input, extra), endpoint);
      if (!pred) throw invalidInput("The model did not start.", "Reshoot.");
      remembered.set(pred.id, pred.urls);
      if (hook) {
        const sent = splitJobId(pred.id);
        if (sent) expectProviderEvent(pred.id, sent.requestId);
      }
      return pred;
    },
    getPrediction: async (predictionId, signal, urls) => {
      const found = urlsFor(predictionId, urls);
      if (!found) throw invalidInput("The generation was not found.", "Reshoot.");
      const status = parseFalStatus(await req("GET", found.resolved.get, signal), predictionId);
      if (!status) throw invalidInput("The generation was not found.", "Reshoot.");
      if (status.status !== "succeeded") return { ...status, urls: found.resolved };
      const result = await req("GET", found.resolved.result, signal);
      return { ...parseFalResult(result, predictionId), urls: found.resolved };
    },
    cancelPrediction: async (predictionId, signal, urls) => {
      const found = urlsFor(predictionId, urls);
      if (!found) throw invalidInput("The generation was not found.", "Reshoot.");
      await req("PUT", found.resolved.cancel, signal);
    },
    streamUrl: (url, signal) => streamUrl({ url, fetch: fetchFn, timeoutMs: 180_000, signal }),
    billedCosts: async (predictionIds, opts, signal) => {
      // Riff keeps a Fal prediction as `endpoint::request`; the bill is by request id.
      const byRequest = new Map<string, string>();
      for (const predictionId of predictionIds) {
        const parts = splitJobId(predictionId);
        if (parts) byRequest.set(parts.requestId, predictionId);
      }
      const requestIds = [...byRequest.keys()];
      const lines = new Map<string, BilledLine[]>();
      for (let i = 0; i < requestIds.length; i += BILLING_BATCH) {
        let cursor: string | null = null;
        for (let page = 0; page < MAX_BILLING_PAGES; page++) {
          // Fal reads the last 24 hours unless told otherwise, so the look-up starts at the earliest call.
          const query = new URLSearchParams({ start: opts.since });
          for (const requestId of requestIds.slice(i, i + BILLING_BATCH)) query.append("request_id", requestId);
          if (cursor) query.set("cursor", cursor);
          const got = parseFalBillingEvents(await req("GET", `${FAL_BILLING_EVENTS}?${query}`, signal));
          for (const event of got.events) {
            if (!byRequest.has(event.requestId)) continue;
            lines.set(event.requestId, [...(lines.get(event.requestId) ?? []), event.line]);
          }
          cursor = got.next;
          if (!cursor) break;
        }
      }
      const billed: Record<string, BilledCost> = {};
      for (const [requestId, rows] of lines) billed[byRequest.get(requestId)!] = billedCost(FAL_BILLING_SOURCE, rows);
      return billed;
    },
  };
}
