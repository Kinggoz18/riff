import { constrainVideoInput } from "../video-settings.js";
import { invalidInput } from "../../errors.js";
import { assertHttpsMediaInputs } from "../https-media.js";
import { PROVIDER_BASE, providerRequest } from "../http.js";
import {
  parseCatalogModel,
  parseModelList,
  parsePrediction,
  parseReplicateModelId,
  parseSearchModels,
  pathFromAbsolute,
  type CatalogModel,
} from "../models.js";
import { capabilitiesFromSchema, type OpenApiSchema } from "../schema.js";
import { readModelPage } from "./page.js";
import { streamUrl } from "../stream.js";
import type { ProviderClient } from "../types.js";

const MAX_LIST_PAGES = 20;

const OFFICIAL_MODELS = new Set([
  "kwaivgi/kling-v3-omni-video",
  "kwaivgi/kling-v4.0",
  "kwaivgi/kling-v3-motion-control",
  "google/veo-3.1",
  "bytedance/seedance-2.0",
  "bytedance/seedance-2.0-fast",
]);

type CacheEntry<T> = { at: number; value: T };

export function createReplicateAdapter(opts: {
  key: string;
  fetch: typeof fetch;
  timeoutMs: number;
  cache: Map<string, CacheEntry<unknown>>;
  cacheMs: number;
  stamp: string;
}): ProviderClient {
  const fetchFn = opts.fetch;
  const timeoutMs = opts.timeoutMs;
  const cached = <T>(slot: string, load: () => Promise<T>): Promise<T> => {
    const hit = opts.cache.get(slot) as CacheEntry<T> | undefined;
    if (hit && Date.now() - hit.at < opts.cacheMs) return Promise.resolve(hit.value);
    return load().then((value) => {
      opts.cache.set(slot, { at: Date.now(), value });
      return value;
    });
  };
  const req = (method: "GET" | "POST", path: string, signal?: AbortSignal, body?: unknown) =>
    providerRequest({ method, path, key: opts.key, timeoutMs, fetch: fetchFn, signal, body });
  const listPage = async (path: string, signal?: AbortSignal) => parseModelList(await req("GET", path, signal));
  /** The API's own answer for one model. A submit's official check uses this: it must add no read of a page. */
  const apiModel = async (modelId: string, signal?: AbortSignal): Promise<CatalogModel> => {
    const parsed = parseReplicateModelId(modelId);
    if (!parsed) throw invalidInput("That model id is not valid.", "Pick a model from the list.");
    const body = await req("GET", `/models/${parsed.owner}/${parsed.name}`, signal);
    const model = parseCatalogModel(body);
    if (!model) throw invalidInput("That model is not listed.", "Pick another model in Settings.");
    return { ...model, provider: "replicate" };
  };
  const officialLookups = new Map<string, Promise<boolean>>();
  const isOfficial = (modelId: string, signal?: AbortSignal): Promise<boolean> => {
    if (OFFICIAL_MODELS.has(modelId)) return Promise.resolve(true);
    const saved = opts.cache.get(`rep:official:${opts.stamp}:${modelId}`);
    if (typeof saved?.value === "boolean") return Promise.resolve(saved.value);
    const pending = officialLookups.get(modelId);
    if (pending) return pending;
    const lookup = apiModel(modelId, signal).then(model => { const value = model.official === true; opts.cache.set(`rep:official:${opts.stamp}:${modelId}`, { at: Date.now(), value }); return value; }).catch(() => { officialLookups.delete(modelId); return false; });
    officialLookups.set(modelId, lookup);
    return lookup;
  };
  const id = opts.stamp;
  const listAll = (signal?: AbortSignal) =>
    cached(`rep:list:${id}`, async () => {
      const all: CatalogModel[] = [];
      let path: string | null = "/models";
      for (let i = 0; i < MAX_LIST_PAGES && path; i++) {
        const page = await listPage(path, signal);
        all.push(...page.items.map((m) => ({ ...m, provider: "replicate" as const })));
        path = page.next ? pathFromAbsolute(page.next, PROVIDER_BASE) : null;
      }
      return all;
    });

  /**
   * The API gives no cost and, for some models, no schema; the public model page has both. Read it only for a model that
   * lacks one, and keep whatever the API did give. A page that cannot be read leaves the model as it was.
   */
  const fromPageWhereMissing = async (model: CatalogModel, signal?: AbortSignal): Promise<CatalogModel> => {
    const needSchema = !model.schema;
    const needRates = Object.keys(model.rates).length === 0;
    if (!needSchema && !needRates) return model;
    const page = await readModelPage(model.id, { fetch: fetchFn, timeoutMs, signal });
    if (!page) return model;
    const schema = needSchema && page.schema ? page.schema : model.schema;
    return {
      ...model,
      schema,
      caps: needSchema && page.schema ? capabilitiesFromSchema(page.schema, model.id) : model.caps,
      rates: needRates ? page.rates : model.rates,
      versionId: model.versionId ?? page.versionId,
    };
  };
  const client: ProviderClient = {
    kind: "replicate",
    countModels: async (signal) => (await listAll(signal)).length,
    listModels: listAll,
    searchModels: (query, signal) =>
      cached(`rep:search:${id}:${query}`, async () => {
        const body = await req("GET", `/search?query=${encodeURIComponent(query)}`, signal);
        return parseSearchModels(body).map((m) => ({ ...m, provider: "replicate" as const }));
      }),
    getModel: (modelId, signal) =>
      cached(`rep:model:${id}:${modelId}`, async () => ({ ...(await fromPageWhereMissing(await apiModel(modelId, signal), signal)), provider: "replicate" as const })),
    getVersion: (modelId, version, signal) =>
      cached(`rep:ver:${id}:${modelId}:${version}`, async () => {
        const parsed = parseReplicateModelId(modelId);
        if (!parsed) throw invalidInput("That model id is not valid.", "Pick a model from the list.");
        if (version === modelId) {
          const model = await client.getModel(modelId, signal);
          return { id: model.versionId ?? modelId, schema: model.schema ?? {} };
        }
        const body = await req("GET", `/models/${parsed.owner}/${parsed.name}/versions/${version}`, signal);
        const rec = body && typeof body === "object" ? (body as { id?: unknown; openapi_schema?: unknown }) : null;
        const vid = typeof rec?.id === "string" ? rec.id : version;
        const schema = (rec?.openapi_schema && typeof rec.openapi_schema === "object" ? rec.openapi_schema : {}) as OpenApiSchema;
        return { id: vid, schema };
      }),
    submit: async (body, signal) => {
      const input = constrainVideoInput(body.model ?? "", body.input);
      // Only a schema already loaded is used, so the check adds no request. If none is saved the provider decides.
      const saved = body.model ? (opts.cache.get(`rep:ver:${id}:${body.model}:${body.version || body.model}`) ?? opts.cache.get(`rep:model:${id}:${body.model}`))?.value as { schema?: OpenApiSchema } | undefined : undefined;
      assertHttpsMediaInputs(input, saved?.schema);
      const official = body.model ? await isOfficial(body.model, signal) : false;
      const parsed = official && body.model ? parseReplicateModelId(body.model) : null;
      const extraHeaders = body.idempotencyKey ? { "Idempotency-Key": body.idempotencyKey } : undefined;
      const pred = parsePrediction(
        await providerRequest({
          method: "POST",
          path: parsed ? `/models/${parsed.owner}/${parsed.name}/predictions` : "/predictions",
          key: opts.key,
          timeoutMs,
          fetch: fetchFn,
          signal,
          body: official ? { input } : { version: body.version, input },
          extraHeaders,
        }),
      );
      if (!pred) throw invalidInput("The model did not start.", "Reshoot.");
      return pred;
    },
    getPrediction: async (predictionId, signal) => {
      const pred = parsePrediction(await req("GET", `/predictions/${predictionId}`, signal));
      if (!pred) throw invalidInput("The generation was not found.", "Reshoot.");
      return pred;
    },
    cancelPrediction: async (predictionId, signal) => {
      await req("POST", `/predictions/${predictionId}/cancel`, signal);
    },
    streamUrl: (url, signal) => streamUrl({ url, fetch: fetchFn, timeoutMs: 180_000, signal }),
  };
  return client;
}
