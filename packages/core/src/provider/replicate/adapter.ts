import { constrainVideoInput } from "../video-settings.js";
import { invalidInput, isRiffError } from "../../errors.js";
import { assertHttpsMediaInputs } from "../https-media.js";
import { outputGoneError, PROVIDER_BASE, providerRequest } from "../http.js";
import { replicateListedRates, replicatePageTiers } from "../listed-prices.js";
import { refuseLiveFetch } from "../live-mode.js";
import {
  parseCatalogModel,
  parseModelList,
  parsePrediction,
  parseReplicateModelId,
  parseSearchModels,
  pathFromAbsolute,
  type CatalogModel,
  type CostBasis,
  type Prediction,
} from "../models.js";
import { capabilitiesFromSchema, type OpenApiSchema } from "../schema.js";
import { costFromMetrics, readModelPage } from "./page.js";
import { REPLICATE_SCHEMA_SNAPSHOT } from "./snapshot.js";
import { streamUrl } from "../stream.js";
import type { ProviderClient, SubmitBody } from "../types.js";
import { expectProviderEvent, providerWebhook } from "../events.js";
import { gpuTimeCharge } from "../../usage/computed.js";
import { billedCost } from "../../usage/settle.js";

const MAX_LIST_PAGES = 20;
/** Pages of recent predictions a lost submit looks through for the one it made, newest first. */
const FIND_PAGES = 3;

/**
 * Replicate's official models Riff runs: each is posted to its model's own endpoint with no version, and billed for what it
 * makes. Each was checked against its public page (`official`). A model not listed here is asked about (`is_official`).
 */
const OFFICIAL_MODELS = new Set([
  "alibaba/qwen-image-3",
  "bria/remove-background",
  "bria/video-remove-background",
  "bytedance/seedance-2.0",
  "bytedance/seedance-2.0-fast",
  "bytedance/seedream-4.5",
  "bytedance/seedream-5-pro",
  "bytedance/video-upscaler",
  "elevenlabs/music",
  "elevenlabs/turbo-v2.5",
  "google/gemini-3-pro",
  "google/gemini-omni-1.2-flash",
  "google/nano-banana-2.1",
  "google/nano-banana-3",
  "google/nano-banana-pro",
  "google/veo-3.1",
  "kwaivgi/kling-o1",
  "kwaivgi/kling-v3-motion-control",
  "kwaivgi/kling-v3-omni-video",
  "kwaivgi/kling-v4-flash",
  "kwaivgi/kling-v4.0",
  "kwaivgi/kling-v4.5-preview",
  "minimax/speech-02-turbo",
  "mirelo/video-to-sfx-v1",
  "mirelo/video-to-sfx-v1.5",
  "openai/gpt-5.4",
  "openai/gpt-5.6-sol",
  "openai/gpt-image-2",
  "openai/gpt-image-2.6-sunburst",
  "openai/gpt-oss-120b",
  "stability-ai/stable-audio-2.5",
  "sync/lipsync-2",
  "topazlabs/video-upscale",
]);

/** Replicate calls the webhook once a prediction is done; the waiting call then reads the result itself. */
const WEBHOOK_EVENTS = ["completed"] as const;

type CacheEntry<T> = { at: number; value: T };

/** A failure that what was read before, or the recorded schema, must not hide: the key, a gone model, or a Stop. */
function mustSurface(error: unknown): boolean {
  return isRiffError(error) && (error.httpStatus === 404 || error.httpStatus === 410 || error.code === "provider_auth" || error.code === "cancelled");
}

function rec(v: unknown): Record<string, unknown> | null {
  return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * Whether a prediction's listed input is the input this submit sent. Replicate echoes the input as it was sent; a long
 * `data:` value may come back cut short and ending in "...", so such a value matches on what is left of it.
 */
export function sameInput(sent: unknown, listed: unknown): boolean {
  if (typeof sent === "string" && typeof listed === "string") {
    if (sent === listed) return true;
    return listed.endsWith("...") && listed.length > 8 && sent.startsWith(listed.slice(0, -3));
  }
  if (Array.isArray(sent)) return Array.isArray(listed) && sent.length === listed.length && sent.every((item, i) => sameInput(item, listed[i]));
  const a = rec(sent);
  if (a) {
    const b = rec(listed);
    return Boolean(b) && Object.entries(a).every(([key, value]) => value === undefined || sameInput(value, b![key]));
  }
  return sent === listed;
}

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
  const cached = <T>(slot: string, load: () => Promise<T>, recorded?: () => T | null): Promise<T> => {
    const hit = opts.cache.get(slot) as CacheEntry<T> | undefined;
    if (hit && Date.now() - hit.at < opts.cacheMs) return Promise.resolve(hit.value);
    return load().then((value) => {
      opts.cache.set(slot, { at: Date.now(), value });
      return value;
    }, (error: unknown) => {
      // Replicate's API goes down now and then. What was read before is still true, then the copy recorded with the
      // pins (scripts/replicate-model-pages.mjs) stands in, unless the key or the model itself is what failed.
      if (mustSurface(error)) throw error;
      if (hit) return hit.value;
      const stand = recorded?.();
      if (stand) return stand;
      throw error;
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
    return { ...model, ...(OFFICIAL_MODELS.has(modelId) ? { official: true } : {}), provider: "replicate" };
  };
  /** A pinned model as recorded with its pin, for when Replicate's API cannot be read. */
  const recordedModel = (modelId: string): CatalogModel | null => {
    const schema = REPLICATE_SCHEMA_SNAPSHOT[modelId];
    if (!schema) return null;
    return {
      id: modelId,
      name: modelId,
      description: "",
      ...(OFFICIAL_MODELS.has(modelId) ? { official: true } : {}),
      versionId: null,
      schema,
      caps: capabilitiesFromSchema(schema, modelId),
      rates: replicateListedRates(modelId),
      provider: "replicate",
    };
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

  // How each prediction is billed, kept in the shared cache so a client built again for the same call agrees.
  const basisSlot = (predictionId: string) => `rep:basis:${predictionId}`;
  const rememberBasis = (predictionId: string, model: string, basis: CostBasis) => opts.cache.set(basisSlot(predictionId), { at: Date.now(), value: { model, basis } });
  /** Official models bill per output; any other model bills the GPU seconds it runs. */
  const basisOf = async (pred: Prediction, raw: unknown, signal?: AbortSignal): Promise<{ model: string | null; basis: CostBasis }> => {
    const saved = opts.cache.get(basisSlot(pred.id))?.value as { model: string; basis: CostBasis } | undefined;
    if (saved) return saved;
    const row = rec(raw) ?? {};
    const model = typeof row.model === "string" && parseReplicateModelId(row.model) ? row.model : null;
    // An official model's run names no version of its own.
    const basis: CostBasis = row.version === "hidden" || (model !== null && (await isOfficial(model, signal))) ? "output" : "gpu-time";
    if (model) rememberBasis(pred.id, model, basis);
    return { model, basis };
  };
  /** A model's listed rates: as loaded for this run, over the recorded page prices. */
  const ratesOf = (model: string): Record<string, string> => {
    const loaded = opts.cache.get(`rep:model:${id}:${model}`)?.value as CatalogModel | undefined;
    return { ...replicateListedRates(model), ...(loaded?.rates ?? {}) };
  };
  /** The prediction with how it is billed and, for a GPU-time run that ran, what its seconds cost. */
  const withCost = async (raw: unknown, signal?: AbortSignal): Promise<Prediction | null> => {
    const pred = parsePrediction(raw);
    if (!pred) return null;
    const { model, basis } = await basisOf(pred, raw, signal);
    const ran = pred.status === "succeeded" || pred.status === "canceled";
    const charge = basis === "gpu-time" && ran && model ? gpuTimeCharge(ratesOf(model), pred.metrics?.predictTimeSec) : null;
    // A run its page tiers price from what it reported needs nothing measured; any other run made per output does.
    const reported = pred.metrics ? { ...pred.metrics.labels, ...pred.metrics.counts } : null;
    const metered = basis === "output" && pred.status === "succeeded" && model ? costFromMetrics(replicatePageTiers(model), reported) !== null : undefined;
    return { ...pred, basis, ...(metered !== undefined ? { metered } : {}), ...(charge ? { billed: billedCost(charge.evidence.source, charge.evidence.lines) } : {}) };
  };
  const sendInput = (body: SubmitBody) => constrainVideoInput(body.model ?? "", body.input);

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
      cached(
        `rep:model:${id}:${modelId}`,
        async () => ({ ...(await fromPageWhereMissing(await apiModel(modelId, signal), signal)), provider: "replicate" as const }),
        () => recordedModel(modelId),
      ),
    getVersion: (modelId, version, signal) =>
      cached(
        `rep:ver:${id}:${modelId}:${version}`,
        async () => {
          const parsed = parseReplicateModelId(modelId);
          if (!parsed) throw invalidInput("That model id is not valid.", "Pick a model from the list.");
          if (version === modelId) {
            const model = await client.getModel(modelId, signal);
            return { id: model.versionId ?? modelId, schema: model.schema ?? {} };
          }
          const body = await req("GET", `/models/${parsed.owner}/${parsed.name}/versions/${version}`, signal);
          const row = rec(body);
          const vid = typeof row?.id === "string" ? row.id : version;
          const schema = (rec(row?.openapi_schema) ?? {}) as OpenApiSchema;
          return { id: vid, schema };
        },
        // The pinned version's schema was recorded with the pin, so the pin still runs while the API is down.
        () => (REPLICATE_SCHEMA_SNAPSHOT[modelId] ? { id: version, schema: REPLICATE_SCHEMA_SNAPSHOT[modelId]! } : null),
      ),
    submit: async (body, signal) => {
      const input = sendInput(body);
      // Only a schema already loaded is used, so the check adds no request. If none is saved the provider decides.
      const saved = body.model ? (opts.cache.get(`rep:ver:${id}:${body.model}:${body.version || body.model}`) ?? opts.cache.get(`rep:model:${id}:${body.model}`))?.value as { schema?: OpenApiSchema } | undefined : undefined;
      assertHttpsMediaInputs(input, saved?.schema);
      const official = body.model ? await isOfficial(body.model, signal) : false;
      const parsed = official && body.model ? parseReplicateModelId(body.model) : null;
      // Replicate does not honour this header (two creates with one key made two predictions); it is sent anyway, and a
      // submit whose answer was lost looks for its prediction (`findSubmitted`) before it is ever sent again.
      const extraHeaders = body.idempotencyKey ? { "Idempotency-Key": body.idempotencyKey } : undefined;
      // Where a webhook is registered, Replicate calls it when the prediction is done, and the waiting call looks at once.
      const hook = providerWebhook("replicate");
      const events = hook ? { webhook: hook, webhook_events_filter: [...WEBHOOK_EVENTS] } : {};
      // A model that is not official runs on the version it was pinned to (`version`), never on whatever is latest.
      const raw = await providerRequest({
        method: "POST",
        path: parsed ? `/models/${parsed.owner}/${parsed.name}/predictions` : "/predictions",
        key: opts.key,
        timeoutMs,
        fetch: fetchFn,
        signal,
        body: official ? { input, ...events } : { version: body.version, input, ...events },
        extraHeaders,
      });
      const pred = parsePrediction(raw);
      if (!pred) throw invalidInput("The model did not start.", "Reshoot.");
      const basis: CostBasis = official ? "output" : "gpu-time";
      if (body.model) rememberBasis(pred.id, body.model, basis);
      if (hook) expectProviderEvent(pred.id, pred.id);
      return { ...pred, basis };
    },
    findSubmitted: async (body, { since, skip }, signal) => {
      const input = sendInput(body);
      const from = Date.parse(since);
      const official = body.model ? await isOfficial(body.model, signal) : false;
      let path: string | null = `/predictions?created_after=${encodeURIComponent(since)}`;
      // The time filter only narrows the list: where it is refused, the plain list (newest first) is read instead.
      const page0 = (first: string) => req("GET", first, signal).catch((error: unknown) => {
        if (isRiffError(error) && (error.code === "provider_rejected" || error.httpStatus === 400 || error.httpStatus === 422)) return req("GET", "/predictions", signal);
        throw error;
      });
      for (let page = 0; page < FIND_PAGES && path; page++) {
        const listed = rec(await (page === 0 ? page0(path) : req("GET", path, signal)));
        const results = Array.isArray(listed?.results) ? listed.results : [];
        let older = false;
        for (const item of results) {
          const row = rec(item);
          if (!row) continue;
          const created = Date.parse(String(row.created_at ?? ""));
          if (Number.isFinite(created) && Number.isFinite(from) && created < from) { older = true; continue; }
          const sameModel = official ? row.model === body.model : row.version === body.version || (row.model === body.model && (!body.version || body.version === body.model));
          if (!sameModel || (typeof row.id === "string" && skip?.has(row.id)) || !sameInput(input, row.input)) continue;
          const pred = await withCost(row, signal);
          if (!pred) continue;
          if (body.model) rememberBasis(pred.id, body.model, pred.basis ?? (official ? "output" : "gpu-time"));
          if (providerWebhook("replicate")) expectProviderEvent(pred.id, pred.id);
          return pred;
        }
        // Newest first: once the list reaches predictions older than this submit, the rest are older still.
        if (older) break;
        const next = typeof listed?.next === "string" && listed.next ? pathFromAbsolute(listed.next, PROVIDER_BASE) : null;
        path = next;
      }
      return null;
    },
    getPrediction: async (predictionId, signal) => {
      const pred = await withCost(await req("GET", `/predictions/${predictionId}`, signal), signal);
      if (!pred) throw invalidInput("The generation was not found.", "Reshoot.");
      return pred;
    },
    cancelPrediction: async (predictionId, signal) => {
      await req("POST", `/predictions/${predictionId}/cancel`, signal);
    },
    streamUrl: async (url, signal) => {
      // Replicate deletes a run's files an hour after it ends: a link that answers 404 or 410 is a result that is gone.
      refuseLiveFetch(fetchFn, url);
      let status = 0;
      const watched: typeof fetch = async (input, init) => {
        const res = await fetchFn(input, init);
        status = res.status;
        return res;
      };
      try {
        return await streamUrl({ url, fetch: watched, timeoutMs: 180_000, signal });
      } catch (error) {
        if (status === 404 || status === 410) throw outputGoneError();
        throw error;
      }
    },
  };
  return client;
}
