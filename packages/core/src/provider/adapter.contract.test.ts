import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { providerContract } from "../contracts/provider.contract.js";
import { isRiffError } from "../errors.js";
import { createFalAdapter } from "./fal/adapter.js";
import { createReplicateAdapter } from "./replicate/adapter.js";
import type { ProviderClient } from "./types.js";
import listFal from "./fixtures/fal/list.json";
import listRep from "./fixtures/replicate/list.json";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
}

function bytes(): Response {
  return new Response(new Uint8Array([1, 2, 3, 4]), { status: 200, headers: { "Content-Type": "video/mp4" } });
}

function replicateFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? "GET";
  if (url.includes("/models/acme/one/versions/")) {
    return Promise.resolve(json({ id: "v1", openapi_schema: listRep.results[0]?.latest_version?.openapi_schema ?? {} }));
  }
  if (url.endsWith("/models/acme/one")) return Promise.resolve(json(listRep.results[0]));
  if (url.includes("/search?")) return Promise.resolve(json({ models: listRep.results }));
  if (url.endsWith("/models")) return Promise.resolve(json(listRep));
  if (url.endsWith("/predictions") && method === "POST") {
    return Promise.resolve(json({ id: "abc", status: "starting", urls: { get: "https://api.replicate.com/v1/predictions/abc" } }));
  }
  if (url.endsWith("/predictions/abc/cancel") && method === "POST") return Promise.resolve(json({ id: "abc", status: "canceled" }));
  if (url.endsWith("/predictions/abc")) {
    return Promise.resolve(json({ id: "abc", status: "succeeded", output: "https://files.example/out.mp4", metrics: {} }));
  }
  if (url === "https://files.example/out.mp4") return Promise.resolve(bytes());
  return Promise.reject(new Error(url));
}

function falFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = String(input);
  const method = init?.method ?? "GET";
  if (url.startsWith("https://api.fal.ai/v1/models")) return Promise.resolve(json(listFal));
  if (url.startsWith("https://fal.ai/api/openapi/queue/openapi.json")) {
    return Promise.resolve(
      json({
        components: {
          schemas: {
            Input: { properties: { prompt: { type: "string" }, video_url: { type: "string", format: "uri" } }, required: ["prompt"] },
            Output: { properties: { video: { type: "object" } } },
          },
        },
      }),
    );
  }
  if (url.startsWith("https://queue.fal.run/") && method === "POST") {
    return Promise.resolve(
      json({
        status: "IN_QUEUE",
        request_id: "req_1",
        status_url: `${url}/requests/req_1/status`,
        cancel_url: `${url}/requests/req_1/cancel`,
        response_url: `${url}/requests/req_1`,
      }),
    );
  }
  if (url.includes("/requests/req_1/cancel") && method === "PUT") return Promise.resolve(json({ status: "CANCELLED" }));
  if (url.includes("/requests/req_1/status")) return Promise.resolve(json({ status: "COMPLETED" }));
  if (url.includes("/requests/req_1")) return Promise.resolve(json({ video: { url: "https://files.example/out.mp4" } }));
  if (url === "https://files.example/out.mp4") return Promise.resolve(bytes());
  return Promise.reject(new Error(url));
}

function recorded(kind: "replicate" | "fal", fetchFn: typeof fetch): ProviderClient {
  const cache = new Map();
  const shared = { key: "test-token", fetch: fetchFn, timeoutMs: 20_000, cache, cacheMs: 1_000, stamp: `rec:${kind}` };
  return kind === "fal" ? createFalAdapter(shared) : createReplicateAdapter(shared);
}

const runner = { describe, it, beforeEach, afterEach };

providerContract(runner, "replicate", async () => ({
  impl: recorded("replicate", replicateFetch),
}));

providerContract(runner, "fal", async () => ({
  impl: recorded("fal", falFetch),
}));

describe("fal adapter extras", () => {
  it("drops routed text endpoints from the catalog", async () => {
    const client = recorded("fal", falFetch);
    const list = await client.listModels();
    expect(list.map((m) => m.id)).toEqual(["alibaba/wan-3.0/text-to-video", "fal-ai/sam-3/video"]);
  });

  it("maps queue statuses onto the shared prediction status", async () => {
    const client = recorded("fal", falFetch);
    const started = await client.submit({ version: "alibaba/wan-3.0/text-to-video", input: { prompt: "x" } });
    expect(started.id).toBe("alibaba/wan-3.0/text-to-video::req_1");
    expect(started.status).toBe("starting");
    const done = await client.getPrediction(started.id);
    expect(done.status).toBe("succeeded");
    expect(done.output).toEqual({ video: { url: "https://files.example/out.mp4" } });
  });

  it("bad key is provider_auth", async () => {
    const fetchFn: typeof fetch = async () => json({ detail: "no" }, 401);
    const client = recorded("fal", fetchFn);
    await expect(client.listModels()).rejects.toSatisfy((e) => isRiffError(e, "provider_auth"));
  });

  it("a schema read before is used when fal's listing is down, but a gone model is still said to be gone", async () => {
    let status = 200;
    const fetchFn: typeof fetch = async (input, init) => (String(input).startsWith("https://fal.ai/api/openapi/queue/openapi.json") && status !== 200 ? json(null, status) : falFetch(input, init));
    const client = createFalAdapter({ key: "test-token", fetch: fetchFn, timeoutMs: 20_000, cache: new Map(), cacheMs: 0, stamp: "stale" });
    const first = await client.getModel("fal-ai/some/model");
    status = 500;
    expect((await client.getModel("fal-ai/some/model")).schema).toEqual(first.schema);
    status = 404;
    await expect(client.getModel("fal-ai/some/model")).rejects.toMatchObject({ code: "not_found" });
  });

  it("a recorded schema stands in when fal's listing is down and nothing was read yet", async () => {
    const client = createFalAdapter({ key: "test-token", fetch: async () => json(null, 500), timeoutMs: 20_000, cache: new Map(), cacheMs: 0, stamp: "snap" });
    const model = await client.getModel("mirelo-ai/sfx-v1/video-to-audio");
    expect(model.schema).toBeTruthy();
    await expect(client.getModel("fal-ai/never/recorded")).rejects.toMatchObject({ code: "provider_unavailable" });
  });

  it("a model fal no longer lists says it is gone, not that it did not answer", async () => {
    const client = recorded("fal", async () => json(null, 404));
    const error = await client.getModel("fal-ai/retired/model").catch((e: unknown) => e);
    expect(error).toMatchObject({ code: "not_found", httpStatus: 404, retryable: false, message: "fal-ai/retired/model is no longer offered by fal." });
  });

  it("search and count reuse one catalog walk", async () => {
    let pages = 0;
    const client = recorded("fal", async (input, init) => {
      if (String(input).startsWith("https://api.fal.ai/v1/models")) pages += 1;
      return falFetch(input, init);
    });
    await client.searchModels("wan");
    await client.searchModels("sam");
    expect(await client.countModels()).toBeGreaterThan(0);
    expect(pages).toBe(1);
  });

  it("version and model share one schema fetch", async () => {
    let schemas = 0;
    const client = recorded("fal", async (input, init) => {
      if (String(input).includes("/openapi")) schemas += 1;
      return falFetch(input, init);
    });
    await client.getVersion("alibaba/wan-3.0/text-to-video", "v");
    await client.getModel("alibaba/wan-3.0/text-to-video");
    expect(schemas).toBe(1);
  });
});

describe("replicate adapter extras", () => {
  it("count reuses the listed catalog", async () => {
    let pages = 0;
    const client = recorded("replicate", async (input, init) => {
      if (String(input).endsWith("/models")) pages += 1;
      return replicateFetch(input, init);
    });
    const n = await client.countModels();
    const list = await client.listModels();
    expect(n).toBe(list.length);
    expect(pages).toBe(1);
  });
});

describe("ids with extra slashes", () => {
  it("accepts nested endpoint ids and keeps Replicate ids as owner/name", async () => {
    const { parseModelId, parseReplicateModelId } = await import("./models.js");
    expect(parseModelId("fal-ai/sam-3/video")).toEqual({ owner: "fal-ai", name: "sam-3/video" });
    expect(parseReplicateModelId("fal-ai/sam-3/video")).toBeNull();
    expect(parseReplicateModelId("acme/one")).toEqual({ owner: "acme", name: "one" });
  });
});


describe("fal subpath queue urls", () => {
  it("subpath submit uses returned canonical status/result/cancel URLs across restart", async () => {
    const endpoint = "alibaba/wan-3.0/reference-to-video";
    const requestId = "req_sub";
    const canonical = {
      get: `https://queue.fal.run/alibaba/wan-3.0/requests/${requestId}/status`,
      cancel: `https://queue.fal.run/alibaba/wan-3.0/requests/${requestId}/cancel`,
      result: `https://queue.fal.run/alibaba/wan-3.0/requests/${requestId}`,
    };
    const forbidden = `${endpoint}/requests/`;
    const seen: string[] = [];
    const fetchFn: typeof fetch = async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      seen.push(`${method} ${url}`);
      if (url.includes("/openapi")) {
        return json({
          components: { schemas: { Input: { properties: { prompt: { type: "string" } } }, Output: { type: "string" } } },
        });
      }
      if (url.startsWith("https://api.fal.ai")) return json({ models: [] });
      if (url === `https://queue.fal.run/${endpoint}` && method === "POST") {
        return json({
          status: "IN_QUEUE",
          request_id: requestId,
          status_url: canonical.get,
          cancel_url: canonical.cancel,
          response_url: canonical.result,
        });
      }
      if (url.includes(forbidden)) return json({ detail: "method not allowed" }, 405);
      if (url === canonical.get) return json({ status: "COMPLETED" });
      if (url === canonical.result) return json({ video: { url: "https://files.example/out.mp4" } });
      if (url === canonical.cancel && method === "PUT") return json({ status: "CANCELLED" });
      if (url === "https://files.example/out.mp4") return bytes();
      return Promise.reject(new Error(url));
    };
    const a = createFalAdapter({
      key: "test-token",
      fetch: fetchFn,
      timeoutMs: 20_000,
      cache: new Map(),
      cacheMs: 1_000,
      stamp: "fal-a",
    });
    const started = await a.submit({ version: endpoint, model: endpoint, input: { prompt: "x" } });
    expect(started.urls).toEqual(canonical);
    expect((await a.getPrediction(started.id)).status).toBe("succeeded");

    const b = createFalAdapter({
      key: "test-token",
      fetch: fetchFn,
      timeoutMs: 20_000,
      cache: new Map(),
      cacheMs: 1_000,
      stamp: "fal-b",
    });
    const again = await b.getPrediction(started.id, undefined, started.urls);
    expect(again.status).toBe("succeeded");
    expect(seen.some((row) => row.includes(forbidden))).toBe(false);
    expect(seen.filter((row) => row.includes("/requests/")).every((row) => row.includes("alibaba/wan-3.0/requests/"))).toBe(true);
  });
});

describe("visual adapter boundary", () => {
  it.each(["replicate", "fal"] as const)("%s submits a visual request on the ordinary endpoint", async (kind) => {
    let requests = 0;
    const client = recorded(kind, async (input, init) => {
      requests += 1;
      return kind === "fal" ? falFetch(input, init) : replicateFetch(input, init);
    });
    const pred = await client.submit({
      version: kind === "fal" ? "acme/one" : "v1",
      model: "acme/one",
      input: { prompt: "x" },
      route: "visual",
    });
    expect(pred.id).toBeTruthy();
    expect(requests).toBeGreaterThan(0);
  });
});

describe("submit request identity", () => {
  it("replicate sends Idempotency-Key", async () => {
    const seen: string[] = [];
    const client = recorded("replicate", async (input, init) => {
      if (String(input).endsWith("/predictions") && (init?.method ?? "GET") === "POST") {
        const headers = new Headers(init?.headers);
        seen.push(headers.get("Idempotency-Key") ?? "");
      }
      return replicateFetch(input, init);
    });
    await client.submit({ version: "v1", model: "acme/one", input: { prompt: "x" }, idempotencyKey: "paid:rsv_1" });
    expect(seen).toEqual(["paid:rsv_1"]);
  });

  it("fal sends Idempotency-Key", async () => {
    const seen: string[] = [];
    const client = recorded("fal", async (input, init) => {
      if (String(input).startsWith("https://queue.fal.run/") && (init?.method ?? "GET") === "POST") {
        const headers = new Headers(init?.headers);
        seen.push(headers.get("Idempotency-Key") ?? "");
      }
      return falFetch(input, init);
    });
    await client.submit({ version: "acme/one", model: "acme/one", input: { prompt: "x" }, idempotencyKey: "paid:rsv_1" });
    expect(seen).toEqual(["paid:rsv_1"]);
  });
});


describe("Replicate prediction endpoints", () => {
  it.each(["kwaivgi/kling-v3-omni-video", "kwaivgi/kling-v3-motion-control", "google/veo-3.1", "bytedance/seedance-2.0", "bytedance/seedance-2.0-fast"])("submits %s without a version or a catalog read", async (model) => {
    const calls: Array<{ url: string; method: string; body: unknown; key: string | null }> = [];
    const client = recorded("replicate", async (url, init) => {
      calls.push({ url: String(url), method: init?.method ?? "GET", body: JSON.parse(String(init?.body)), key: new Headers(init?.headers).get("Idempotency-Key") });
      return json({ id: "official-1", status: "starting" });
    });
    await client.submit({ model, version: "stale-hash", input: { prompt: "hello" }, idempotencyKey: "paid:official" });
    expect(calls).toEqual([{ url: `https://api.replicate.com/v1/models/${model}/predictions`, method: "POST", body: { input: { prompt: "hello", ...(model === "google/veo-3.1" ? { duration: 4, resolution: "720p", aspect_ratio: "16:9" } : {}) } }, key: "paid:official" }]);
  });

  it.each([true, false])("uses catalog official=%s for other models", async (official) => {
    const posts: Array<{ url: string; body: unknown }> = [];
    const client = recorded("replicate", async (url, init) => {
      if (init?.method === "POST") {
        posts.push({ url: String(url), body: JSON.parse(String(init.body)) });
        return json({ id: "p1", status: "starting" });
      }
      return json({ owner: "acme", name: "one", is_official: official });
    });
    await client.submit({ model: "acme/one", version: "community-version", input: { prompt: "hello" } });
    expect(posts).toEqual([{ url: `https://api.replicate.com/v1/${official ? "models/acme/one/predictions" : "predictions"}`, body: official ? { input: { prompt: "hello" } } : { version: "community-version", input: { prompt: "hello" } } }]);
  });
});

it.each([false, true])("caches the official=%s lookup across concurrent and later submits", async official => {
  const shared = new Map(); let reads = 0;
  const fetchFn: typeof fetch = async (_url, init) => {
    if (init?.method === "POST") return json({ id: "p1", status: "starting" });
    reads++;
    return json({ owner: "acme", name: "one", is_official: official });
  };
  const make = () => createReplicateAdapter({ key: "test-token", fetch: fetchFn, timeoutMs: 1000, cache: shared, cacheMs: 0, stamp: "official-cache" });
  const client = make();
  const body = { model: "acme/one", version: "community-hash", input: { prompt: "Hello" } };
  await Promise.all([client.submit(body), client.submit(body)]);
  await client.submit(body);
  await make().submit(body);
  expect(reads).toBe(1);
});

it("falls back to the version path when the official lookup fails and does not cache that failure", async () => {
  const posts: Array<{ url: string; body: unknown }> = [];
  let reads = 0;
  const client = recorded("replicate", async (url, init) => {
    if (init?.method === "POST") {
      posts.push({ url: String(url), body: JSON.parse(String(init.body)) });
      return json({ id: "p1", status: "starting" });
    }
    reads += 1;
    throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ENOTFOUND" } });
  });
  const body = { model: "acme/one", version: "community-version", input: { prompt: "hello" } };
  await client.submit(body);
  await client.submit(body);
  expect(reads).toBe(2);
  expect(posts).toEqual([
    { url: "https://api.replicate.com/v1/predictions", body: { version: "community-version", input: { prompt: "hello" } } },
    { url: "https://api.replicate.com/v1/predictions", body: { version: "community-version", input: { prompt: "hello" } } },
  ]);
});


it("sends a retained Veo reference for eight seconds and rejects unsupported settings locally", async () => {
  const posts: unknown[] = [];
  const client = recorded("replicate", async (_url, init) => {
    posts.push(JSON.parse(String(init?.body)));
    return json({ id: "veo", status: "starting" });
  });
  await client.submit({ model: "google/veo-3.1", version: "unused", input: { prompt: "Walk", reference_images: ["https://files.example/face.png"], duration: 4, aspect_ratio: "9:16", resolution: "720p" } });
  expect(posts).toEqual([{ input: { prompt: "Walk", reference_images: ["https://files.example/face.png"], duration: 8, aspect_ratio: "16:9", resolution: "720p" } }]);
  await expect(client.submit({ model: "google/veo-3.1", version: "unused", input: { prompt: "Walk", duration: 5, resolution: "720p" } })).rejects.toThrow("Veo accepts 4, 6 or 8 seconds.");
  await expect(client.submit({ model: "google/veo-3.1", version: "unused", input: { prompt: "Walk", duration: 4, resolution: "480p" } })).rejects.toThrow("Veo accepts 720p or 1080p.");
  expect(posts).toHaveLength(1);
});
